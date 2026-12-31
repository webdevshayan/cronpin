import { and, eq, isNull } from "drizzle-orm";
import type { Monitor } from "@/db/schema";
import { getDb, type Db } from "@/db";
import { alerts, monitors } from "@/db/schema";
import { dispatchAlert, formatOutcomes, type DispatchOutcome } from "@/lib/dispatch";
import { evaluateMonitor } from "@/lib/schedule";

/**
 * The watchdog: walks every non-paused monitor, finds missed ping windows and
 * escalates. One alert per down-episode — a monitor that stays down does NOT
 * accumulate duplicate alerts; the next ping resolves the open alert.
 */

export type DispatchFn = (
  monitor: Monitor,
  payload: {
    reasonCode: string;
    message: string;
    due: Date;
    lastPingAt: Date | null;
    dashboardUrl: string;
  },
) => Promise<DispatchOutcome[]>;

export function defaultDispatch(): DispatchFn {
  return dispatchAlert;
}

export function dashboardBaseUrl(): string {
  return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/+$/, "");
}

export interface WatchdogSummary {
  checked: number;
  flagged: number;
  alertsCreated: number;
  skipped: { monitor: string; reason: string }[];
}

export interface WatchdogOptions {
  now?: Date;
  dispatch?: DispatchFn;
  db?: Db;
  /** Base URL for dashboard links in alert messages (default APP_URL env). */
  baseUrl?: string;
}

export async function runWatchdog(options: WatchdogOptions = {}): Promise<WatchdogSummary> {
  const now = options.now ?? new Date();
  const dispatch = options.dispatch ?? defaultDispatch();
  const db = options.db ?? getDb();
  const base = options.baseUrl ?? dashboardBaseUrl();

  const all = await db.select().from(monitors);
  const active = all.filter((m) => m.status !== "paused");

  const summary: WatchdogSummary = { checked: active.length, flagged: 0, alertsCreated: 0, skipped: [] };

  for (const monitor of active) {
    const evaluation = evaluateMonitor(
      {
        scheduleCron: monitor.scheduleCron,
        graceSeconds: monitor.graceSeconds,
        status: monitor.status,
        lastPingAt: monitor.lastPingAt,
      },
      now,
    );

    if (evaluation.skippedReason) {
      summary.skipped.push({ monitor: monitor.name, reason: evaluation.skippedReason });
      continue;
    }
    if (!evaluation.missed || !evaluation.due) continue;

    summary.flagged++;

    // Flip to down before alerting.
    await db.update(monitors).set({ status: "down" }).where(eq(monitors.id, monitor.id));

    // One alert per down-episode: skip if an unresolved alert already exists.
    const open = await db
      .select()
      .from(alerts)
      .where(and(eq(alerts.monitorId, monitor.id), isNull(alerts.resolvedAt)))
      .limit(1);
    if (open.length > 0) continue;

    const lastPing = monitor.lastPingAt;
    const windowEnd = new Date(evaluation.due.getTime() + monitor.graceSeconds * 1000);
    const reason =
      `missed_ping: expected by ${windowEnd.toISOString()} ` +
      `(schedule ${monitor.scheduleCron} UTC, grace ${monitor.graceSeconds}s), ` +
      `last ping ${lastPing ? lastPing.toISOString() : "never"}`;

    const [alert] = await db
      .insert(alerts)
      .values({ monitorId: monitor.id, sentAt: now, channel: "none", reason })
      .returning();

    summary.alertsCreated++;

    // Dispatch to enabled channels. Failures are recorded, never thrown.
    let outcomes: DispatchOutcome[];
    try {
      outcomes = await dispatch(monitor, {
        reasonCode: "missed_ping",
        message: buildAlertMessage(monitor, evaluation.due, lastPing, `${base}/monitors/${monitor.id}`),
        due: evaluation.due,
        lastPingAt: lastPing,
        dashboardUrl: `${base}/monitors/${monitor.id}`,
      });
    } catch (err) {
      // Belt and braces: a dispatch implementation that throws must not take
      // down the whole watchdog run.
      outcomes = [
        {
          channel: "dispatch",
          status: "failed",
          detail: err instanceof Error ? err.message.slice(0, 200) : "unknown error",
        },
      ];
    }

    const attempted = outcomes.length > 0 ? outcomes.map((o) => o.channel).join("+") : "none";
    const fullReason = `${reason} | dispatch: ${formatOutcomes(outcomes)}`;
    await db
      .update(alerts)
      .set({ channel: attempted, reason: fullReason })
      .where(eq(alerts.id, alert.id));
  }

  return summary;
}

export function buildAlertMessage(
  monitor: Monitor,
  due: Date,
  lastPingAt: Date | null,
  dashboardUrl: string,
): string {
  const windowEnd = new Date(due.getTime() + monitor.graceSeconds * 1000);
  const lines = [
    `CronPin alert: "${monitor.name}" missed its scheduled ping.`,
    ``,
    `Schedule: ${monitor.scheduleCron} (UTC), expected by ${windowEnd.toISOString().slice(0, 16).replace("T", " ")}Z`,
    `Last ping: ${lastPingAt ? lastPingAt.toISOString().replace("T", " ").slice(0, 19) + "Z" : "never"}`,
    `Dashboard: ${dashboardUrl}`,
  ];
  return lines.join("\n");
}
