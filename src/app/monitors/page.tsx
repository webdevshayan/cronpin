import Link from "next/link";
import { and, count, eq, gte } from "drizzle-orm";
import { getDb } from "@/db";
import { alerts, monitors } from "@/db/schema";
import { requireUser } from "@/lib/session-page";
import { countPingsSince, openAlertCount, uptimeFor } from "@/lib/monitors";
import { relTime } from "@/lib/format";
import StatusPill from "@/components/StatusPill";

export const dynamic = "force-dynamic";

export default async function MonitorsPage() {
  const { uid } = await requireUser();
  const db = getDb();
  const now = new Date();

  const rows = await db
    .select()
    .from(monitors)
    .where(eq(monitors.userId, uid))
    .orderBy(monitors.id);

  const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const since30d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [alerts24hRow] = await db
    .select({ n: count() })
    .from(alerts)
    .innerJoin(monitors, eq(alerts.monitorId, monitors.id))
    .where(and(eq(monitors.userId, uid), gte(alerts.sentAt, since24h)));

  const rowDetails = await Promise.all(
    rows.map(async (m) => {
      const received = await countPingsSince(m.id, since30d);
      const open = await openAlertCount(m.id);
      return { monitor: m, uptime: uptimeFor(m.scheduleCron, received, now), openAlerts: open };
    }),
  );

  const upNow = rows.filter((m) => m.status === "up").length;
  const downNow = rows.filter((m) => m.status === "down").length;

  return (
    <>
      <p className="mono-label">MONITORS · {rows.length} TOTAL</p>
      <h1 className="display" style={{ fontSize: "clamp(2.6rem, 7vw, 4.4rem)" }}>
        Heartbeats
      </h1>
      <p className="tagline">
        Every row is a dead man&apos;s switch. If the expected ping never arrives, the pill turns
        rose and the alert channels fire.
      </p>

      <div className="stat-rail">
        <div className="stat">
          <b>{rows.length}</b>
          <span>Monitors</span>
        </div>
        <div className="stat">
          <b>{upNow}</b>
          <span>Up now</span>
        </div>
        <div className="stat">
          <b style={downNow > 0 ? { color: "var(--rose)" } : undefined}>{downNow}</b>
          <span>Down now</span>
        </div>
        <div className="stat">
          <b>{alerts24hRow?.n ?? 0}</b>
          <span>Alerts · 24h</span>
        </div>
      </div>

      <div className="card">
        <div className="card-headrow">
          <span className="section-label">ALL MONITORS</span>
          <Link className="mini-btn" href="/monitors/new">
            + New monitor
          </Link>
        </div>

        {rows.length === 0 ? (
          <p className="tagline" style={{ marginBottom: 0 }}>
            No monitors yet. Create one, wire the ping URL into your cron job, and stop wondering
            whether the backup actually ran.
          </p>
        ) : (
          <div>
            {rowDetails.map(({ monitor: m, uptime, openAlerts }) => (
              <Link key={m.id} href={`/monitors/${m.id}`} className="monitor-row">
                <span className="monitor-name">
                  <StatusPill status={m.status} /> {m.name}
                  <span className="slug">/{m.slug}</span>
                </span>
                <span className="monitor-meta">{m.scheduleCron}</span>
                <span className="monitor-meta">LAST PING · {relTime(m.lastPingAt, now).toUpperCase()}</span>
                <span className="monitor-meta">
                  {uptime.pct === null ? "—" : `${uptime.pct}%`} <span style={{ opacity: 0.7 }}>30D</span>
                </span>
                <span className="monitor-meta">
                  {openAlerts > 0 ? <span style={{ color: "var(--rose)" }}>{openAlerts} OPEN</span> : "OK"}
                </span>
              </Link>
            ))}
          </div>
        )}
        <p className="footnote">
          UPTIME = PINGS RECEIVED / SCHEDULED RUNS OVER 30D · OPEN = UNRESOLVED ALERTS
        </p>
      </div>
    </>
  );
}
