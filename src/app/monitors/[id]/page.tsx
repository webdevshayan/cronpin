import Link from "next/link";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { getDb } from "@/db";
import { requireUser } from "@/lib/session-page";
import {
  getOwnedMonitor,
  monitorAlerts,
  countPingsSince,
  pingUrlFor,
  recentPings,
  uptimeFor,
} from "@/lib/monitors";
import { fmtUtc, relTime } from "@/lib/format";
import { nextRuns } from "@/lib/schedule";
import { enabledChannels } from "@/lib/dispatch";
import StatusPill from "@/components/StatusPill";
import CopyButton from "@/components/CopyButton";
import MonitorActions from "@/components/MonitorActions";

export const dynamic = "force-dynamic";

export default async function MonitorDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { uid } = await requireUser();
  const { id: rawId } = await params;
  const id = Number.parseInt(rawId, 10);
  if (!Number.isFinite(id) || id <= 0) notFound();

  const db = getDb();
  const monitor = await getOwnedMonitor(db, id, uid);
  if (!monitor) notFound();

  const now = new Date();
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const [pings30d, pings, alertRows] = await Promise.all([
    countPingsSince(monitor.id, since30d),
    recentPings(monitor.id, 20),
    monitorAlerts(monitor.id, 30),
  ]);
  const uptime = uptimeFor(monitor.scheduleCron, pings30d, now);

  const hdrs = await headers();
  const host = hdrs.get("host");
  const proto = hdrs.get("x-forwarded-proto") ?? "http";
  const origin = host ? `${proto}://${host}` : null;
  const pingUrl = pingUrlFor(monitor, origin);
  const next = nextRuns(monitor.scheduleCron, 3, now);

  const channels = enabledChannels(monitor);
  const graceEnd = next[0] ? new Date(next[0].getTime() + monitor.graceSeconds * 1000) : null;

  return (
    <>
      <p className="mono-label">
        MONITOR #{monitor.id} · SLUG {monitor.slug.toUpperCase()}
      </p>
      <h1 className="display" style={{ fontSize: "clamp(2.4rem, 6vw, 3.8rem)" }}>
        {monitor.name}
      </h1>
      <div className="flex items-center gap-3 flex-wrap" style={{ marginBottom: 30 }}>
        <StatusPill status={monitor.status} />
        <span className="monitor-meta">SCHEDULE {monitor.scheduleCron}</span>
        <span className="monitor-meta">GRACE {monitor.graceSeconds}s</span>
        {monitor.statusPageEnabled && (
          <Link className="text-link" href={`/status/${monitor.slug}`}>
            /status/{monitor.slug}
          </Link>
        )}
      </div>

      <div className="stat-rail">
        <div className="stat">
          <b>{uptime.pct === null ? "—" : `${uptime.pct}%`}</b>
          <span>Uptime · 30d</span>
        </div>
        <div className="stat">
          <b>{pings30d}</b>
          <span>Pings · 30d</span>
        </div>
        <div className="stat">
          <b style={monitor.status === "down" ? { color: "var(--rose)" } : undefined}>
            {alertRows.filter((a) => a.resolvedAt === null).length}
          </b>
          <span>Open alerts</span>
        </div>
        <div className="stat">
          <b style={{ fontSize: "1.15rem" }}>{fmtUtc(next[0])}</b>
          <span>Next run (UTC)</span>
        </div>
      </div>

      <div className="card">
        <span className="section-label">PING URL</span>
        <p className="section-note" style={{ marginTop: 0 }}>
          Curl this at the end of your job. The token is the credential — treat it like a secret.
        </p>
        <div className="code-box">
          <code>{pingUrl.slice(0, pingUrl.indexOf("/ping/") + 6) + monitor.pingToken}</code>
          <span style={{ flex: 1 }} />
          <CopyButton text={pingUrl} label="Copy URL" />
        </div>
        <div className="code-box" style={{ marginTop: 10 }}>
          <code style={{ color: "var(--muted)" }}>
            {pingUrl.slice(0, pingUrl.indexOf("/ping/") + 6) + "•".repeat(28)}
          </code>
        </div>
        <p className="footnote">
          curl -fsS --max-time 10 {pingUrl.slice(0, pingUrl.indexOf("/ping/") + 6) + "<token>"}
        </p>
        <p className="callout">
          REGENERATING THE TOKEN KILLS THE OLD URL IMMEDIATELY — UPDATE THE JOB IN THE SAME BREATH.
        </p>
      </div>

      <div className="card">
        <div className="card-headrow">
          <span className="section-label">EXPECTED WINDOWS (UTC)</span>
          <span className="monitor-meta">
            ALERT WINDOW CLOSES {graceEnd ? fmtUtc(graceEnd) : "—"}
          </span>
        </div>
        <ul className="preview-list">
          {next.map((n, i) => (
            <li key={n.toISOString()}>
              <span className="mono-label">+{i + 1}</span>
              <span>{fmtUtc(n)}</span>
            </li>
          ))}
        </ul>
        <p className="footnote">
          WATCHDOG RUNS EVERY MINUTE: IF A PING IS MISSING {monitor.graceSeconds}S PAST THE WINDOW,
          THE MONITOR GOES DOWN.
        </p>
      </div>

      <div className="card">
        <span className="section-label">ALERT CHANNELS</span>
        {channels.length === 0 ? (
          <p className="section-note" style={{ margin: 0 }}>
            None enabled — misses will be recorded here but nothing will ring. Edit the monitor to
            enable Telegram, Slack, Discord or email.
          </p>
        ) : (
          <p className="footnote" style={{ margin: 0 }}>
            {channels.map((c) => c.toUpperCase()).join(" · ")}
          </p>
        )}
        <MonitorActions monitorId={monitor.id} status={monitor.status} />
      </div>

      <div className="card">
        <span className="section-label">RECENT PINGS</span>
        {pings.length === 0 ? (
          <p className="section-note" style={{ margin: 0 }}>
            No pings yet. Fire one: curl {pingUrl.slice(0, pingUrl.indexOf("/ping/") + 6) + "<token>"}
          </p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Received</th>
                <th>IP</th>
                <th>User agent</th>
              </tr>
            </thead>
            <tbody>
              {pings.map((p) => (
                <tr key={p.id}>
                  <td>{fmtUtc(p.receivedAt)}</td>
                  <td>{p.ip ?? "—"}</td>
                  <td style={{ color: "var(--muted)" }}>{p.userAgent ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="card">
        <span className="section-label">ALERTS HISTORY</span>
        {alertRows.length === 0 ? (
          <p className="section-note" style={{ margin: 0 }}>
            No alerts — long may it last.
          </p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Sent</th>
                <th>Channels</th>
                <th>Detail</th>
                <th>Resolved</th>
              </tr>
            </thead>
            <tbody>
              {alertRows.map((a) => (
                <tr key={a.id}>
                  <td>{fmtUtc(a.sentAt)}</td>
                  <td>{a.channel}</td>
                  <td style={{ color: "var(--muted)" }}>{a.reason}</td>
                  <td>{a.resolvedAt ? fmtUtc(a.resolvedAt) : <span className="pill down">OPEN</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="footnote">
          LAST PING · {relTime(monitor.lastPingAt, now).toUpperCase()} · CREATED{" "}
          {fmtUtc(monitor.createdAt)}
        </p>
      </div>
    </>
  );
}
