import type { AlertChannels, Monitor } from "@/db/schema";

/**
 * Alert dispatchers — Telegram, Slack, Discord, Email (Resend).
 *
 * Every dispatcher degrades HONESTLY: a channel whose env/webhook is missing
 * is reported as "skipped" with the reason, a channel that errors is reported
 * as "failed" with the detail. Dispatch never throws.
 */

export type DispatchStatus = "sent" | "skipped" | "failed";

export interface DispatchOutcome {
  channel: string;
  status: DispatchStatus;
  detail?: string;
}

export interface AlertPayload {
  /** Machine-readable reason, e.g. "missed_ping". */
  reasonCode: string;
  /** Human message shared across channels. */
  message: string;
  due: Date;
  lastPingAt: Date | null;
  dashboardUrl: string;
}

const FETCH_TIMEOUT_MS = 10_000;

async function post(url: string, body: unknown, headers?: Record<string, string>): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(headers ?? {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    let snippet = "";
    try {
      snippet = (await res.text()).slice(0, 200);
    } catch {
      snippet = "";
    }
    throw new Error(`HTTP ${res.status}${snippet ? `: ${snippet}` : ""}`);
  }
}

function outcome(channel: string, status: DispatchStatus, detail?: string): DispatchOutcome {
  return detail ? { channel, status, detail } : { channel, status };
}

async function attempt(
  channel: string,
  fn: () => Promise<void>,
): Promise<DispatchOutcome> {
  try {
    await fn();
    return outcome(channel, "sent");
  } catch (err) {
    const detail = err instanceof Error ? err.message.slice(0, 200) : "unknown error";
    return outcome(channel, "failed", detail);
  }
}

function buildMessage(monitor: Monitor, payload: AlertPayload): string {
  const lines = [
    `CronPin: "${monitor.name}" missed its scheduled ping.`,
    ``,
    `Schedule: ${monitor.scheduleCron} (UTC) — window ended ${payload.due.toISOString().slice(0, 16)}Z + ${monitor.graceSeconds}s grace`,
    `Last ping: ${payload.lastPingAt ? payload.lastPingAt.toISOString().replace("T", " ").slice(0, 19) + "Z" : "never"}`,
    `Dashboard: ${payload.dashboardUrl}`,
  ];
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Channels

export function telegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID);
}

export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.ALERT_EMAIL_FROM && process.env.ALERT_EMAIL_TO);
}

export function enabledChannels(
  monitor: Pick<Monitor, "alertChannels" | "slackWebhookUrl">,
): string[] {
  const ch: AlertChannels = monitor.alertChannels ?? {};
  const out: string[] = [];
  if (ch.telegram) out.push("telegram");
  if (ch.slack) out.push("slack");
  if (ch.discord_webhook_url) out.push("discord");
  if (ch.email) out.push("email");
  return out;
}

/** Telegram — bot token + chat id come from env (account-level, not per monitor). */
export async function sendTelegram(monitor: Monitor, payload: AlertPayload): Promise<DispatchOutcome> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!(monitor.alertChannels?.telegram ?? false)) {
    return outcome("telegram", "skipped", "channel not enabled for this monitor");
  }
  if (!token || !chatId) {
    return outcome("telegram", "skipped", "not configured: TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID unset");
  }
  return attempt("telegram", () =>
    post(`https://api.telegram.org/bot${token}/sendMessage`, {
      chat_id: chatId,
      text: payload.message,
    }),
  );
}

/** Slack — incoming webhook stored per monitor. */
export async function sendSlack(monitor: Monitor, payload: AlertPayload): Promise<DispatchOutcome> {
  if (!(monitor.alertChannels?.slack ?? false)) {
    return outcome("slack", "skipped", "channel not enabled for this monitor");
  }
  const url = monitor.slackWebhookUrl;
  if (!url) {
    return outcome("slack", "skipped", "not configured: no slack webhook URL saved on this monitor");
  }
  return attempt("slack", () => post(url, { text: payload.message }));
}

/** Discord — per-monitor webhook URL from alert_channels.discord_webhook_url. */
export async function sendDiscord(monitor: Monitor, payload: AlertPayload): Promise<DispatchOutcome> {
  const url = monitor.alertChannels?.discord_webhook_url;
  if (!url) {
    // The webhook URL is the channel's on/off switch — absent means disabled.
    return outcome("discord", "skipped", "channel not enabled for this monitor (no discord webhook URL saved)");
  }
  return attempt("discord", () => post(url, { content: payload.message }));
}

/** Email — Resend with account-level env config (RESEND_API_KEY, from, to). */
export async function sendEmail(monitor: Monitor, payload: AlertPayload): Promise<DispatchOutcome> {
  if (!(monitor.alertChannels?.email ?? false)) {
    return outcome("email", "skipped", "channel not enabled for this monitor");
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.ALERT_EMAIL_FROM;
  const to = process.env.ALERT_EMAIL_TO;
  if (!apiKey || !from || !to) {
    return outcome("email", "skipped", "not configured: RESEND_API_KEY/ALERT_EMAIL_FROM/ALERT_EMAIL_TO unset");
  }
  return attempt("email", () =>
    post(
      "https://api.resend.com/emails",
      {
        from,
        to: [to],
        subject: `CronPin: "${monitor.name}" missed its ping`,
        text: payload.message,
      },
      { authorization: `Bearer ${apiKey}` },
    ),
  );
}

/**
 * Fan out to every enabled channel. Never throws — individual failures come
 * back as { status: "failed" } outcomes and are recorded on the alert row.
 */
export async function dispatchAlert(monitor: Monitor, payload: AlertPayload): Promise<DispatchOutcome[]> {
  const message = payload.message || buildMessage(monitor, payload);
  const full: AlertPayload = { ...payload, message };
  const results = await Promise.all([
    sendTelegram(monitor, full),
    sendSlack(monitor, full),
    sendDiscord(monitor, full),
    sendEmail(monitor, full),
  ]);
  // Keep only channels that were actually attempted (not disabled/absent).
  return results.filter((r) => r.status !== "skipped" || !r.detail?.startsWith("channel not enabled"));
}

export function formatOutcomes(outcomes: DispatchOutcome[]): string {
  if (outcomes.length === 0) return "no channels enabled";
  return outcomes
    .map((o) => `${o.channel}=${o.status}${o.detail ? ` (${o.detail})` : ""}`)
    .join(", ");
}
