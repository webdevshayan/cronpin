"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { CronExpressionParser } from "cron-parser";

/**
 * Monitor create/edit form. The cron preview runs client-side via cron-parser
 * (same library as the server evaluation), so what you see is what the
 * watchdog computes — UTC, no surprises.
 */

const CRON_SAMPLES = ["*/5 * * * *", "@hourly", "0 9 * * *", "0 3 * * 1", "30 4 1 * *"];

export interface MonitorFormValues {
  name: string;
  schedule_cron: string;
  grace_seconds: number;
  slack_webhook_url?: string;
  telegram?: boolean;
  slack?: boolean;
  email?: boolean;
  discord_webhook_url?: string;
  status_page_enabled?: boolean;
}

export default function MonitorForm({
  mode,
  monitorId,
  initial,
}: {
  mode: "create" | "edit";
  monitorId?: number;
  initial?: MonitorFormValues;
}) {
  const router = useRouter();
  const [name, setName] = useState(initial?.name ?? "");
  const [cron, setCron] = useState(initial?.schedule_cron ?? "*/5 * * * *");
  const [grace, setGrace] = useState(String(initial?.grace_seconds ?? 300));
  const [slackToggle, setSlackToggle] = useState(initial?.slack ?? false);
  const [slackUrl, setSlackUrl] = useState(initial?.slack_webhook_url ?? "");
  const [telegram, setTelegram] = useState(initial?.telegram ?? false);
  const [email, setEmail] = useState(initial?.email ?? false);
  const [discordUrl, setDiscordUrl] = useState(initial?.discord_webhook_url ?? "");
  const [statusPage, setStatusPage] = useState(initial?.status_page_enabled ?? false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const preview = useMemo(() => {
    try {
      const expr = CronExpressionParser.parse(cron.trim(), {
        currentDate: new Date(),
        tz: "UTC",
      });
      const runs: string[] = [];
      for (let i = 0; i < 5; i++) {
        runs.push(
          expr
            .next()
            .toDate()
            .toISOString()
            .slice(0, 16)
            .replace("T", " ") + "Z",
        );
      }
      return { runs, error: null as string | null };
    } catch (err) {
      return {
        runs: [] as string[],
        error: err instanceof Error ? err.message : "invalid cron expression",
      };
    }
  }, [cron]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOk(null);
    try {
      const payload = {
        name,
        schedule_cron: cron.trim(),
        grace_seconds: Number(grace) || 0,
        alert_channels: {
          telegram,
          slack: slackToggle,
          email,
          discord_webhook_url: discordUrl.trim() || undefined,
        },
        slack_webhook_url: slackUrl.trim() || undefined,
        status_page_enabled: statusPage,
      };
      const res = await fetch(mode === "create" ? "/api/monitors" : `/api/monitors/${monitorId}`, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string; monitor?: { id: number } };
      if (!res.ok) {
        setError(data.error ?? `request failed (${res.status})`);
        return;
      }
      if (mode === "create" && data.monitor) {
        router.push(`/monitors/${data.monitor.id}`);
        return;
      }
      setOk("saved");
      router.refresh();
    } catch {
      setError("network error — try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit}>
      <label className="field">
        <span className="mono-label">NAME</span>
        <input
          type="text"
          required
          maxLength={80}
          placeholder="Nightly DB backup"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>

      <label className="field">
        <span className="mono-label">SCHEDULE (CRON, UTC)</span>
        <input
          type="text"
          required
          placeholder="*/5 * * * *"
          value={cron}
          onChange={(e) => setCron(e.target.value)}
        />
        <span className="footnote">
          STANDARD 5-FIELD CRON OR @HOURLY/@DAILY/@WEEKLY · EVALUATED IN UTC
        </span>
      </label>

      <div className="flex flex-wrap gap-2 mb-4">
        {CRON_SAMPLES.map((s) => (
          <button key={s} type="button" className="mini-btn" onClick={() => setCron(s)}>
            {s}
          </button>
        ))}
      </div>

      <div className="card" style={{ padding: "16px 20px" }}>
        <span className="mono-label">NEXT 5 RUNS (UTC, LIVE PREVIEW)</span>
        {preview.error ? (
          <p className="form-error">{preview.error}</p>
        ) : (
          <ul className="preview-list">
            {preview.runs.map((r, i) => (
              <li key={`${r}-${i}`}>
                <span>+{i + 1}</span>
                <span>{r}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <label className="field">
        <span className="mono-label">GRACE WINDOW (SECONDS)</span>
        <input
          type="number"
          min={0}
          max={86400}
          value={grace}
          onChange={(e) => setGrace(e.target.value)}
        />
        <span className="footnote">
          HOW LATE A PING MAY ARRIVE AFTER A SCHEDULED RUN BEFORE IT COUNTS AS MISSED
        </span>
      </label>

      <div className="card" style={{ padding: "16px 20px" }}>
        <span className="section-label" style={{ marginBottom: 8, borderBottom: "none" }}>
          ALERT CHANNELS
        </span>
        <label className="check-row">
          <input type="checkbox" checked={telegram} onChange={(e) => setTelegram(e.target.checked)} />
          TELEGRAM (bot token + chat id from env)
        </label>
        <label className="check-row">
          <input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} />
          EMAIL (Resend account config from env)
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={slackToggle}
            onChange={(e) => setSlackToggle(e.target.checked)}
          />
          SLACK (incoming webhook, saved below)
        </label>
        {slackToggle && (
          <label className="field mt-3">
            <span className="mono-label">SLACK INCOMING WEBHOOK URL</span>
            <input
              type="url"
              placeholder="https://hooks.slack.com/services/…"
              value={slackUrl}
              onChange={(e) => setSlackUrl(e.target.value)}
            />
          </label>
        )}
        <label className="field mt-3">
          <span className="mono-label">DISCORD WEBHOOK URL (OPTIONAL)</span>
          <input
            type="url"
            placeholder="https://discord.com/api/webhooks/…"
            value={discordUrl}
            onChange={(e) => setDiscordUrl(e.target.value)}
          />
          <span className="footnote">A FILLED URL ENABLES THE DISCORD CHANNEL</span>
        </label>
      </div>

      <label className="check-row">
        <input
          type="checkbox"
          checked={statusPage}
          onChange={(e) => setStatusPage(e.target.checked)}
        />
        PUBLIC STATUS PAGE (/status/&lt;slug&gt; — shows name, status, uptime, last ping only)
      </label>

      {error && <p className="form-error">{error}</p>}
      {ok && <p className="form-ok">{ok}</p>}

      <div className="mt-5">
        <button className="btn" type="submit" disabled={busy || Boolean(preview.error)}>
          {busy ? "…" : mode === "create" ? "Create monitor" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
