import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { countPingsSince, uptimeFor } from "@/lib/monitors";
import { fmtUtc, relTime } from "@/lib/format";
import StatusPill from "@/components/StatusPill";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "CronPin — status",
  robots: { index: false, follow: false },
};

/**
 * PUBLIC status page — keyed by slug, no auth. Only shows what the monitor
 * owner chose to publish: name, current status, uptime, last ping. No other
 * monitor, user or token data is reachable from here.
 */
export default async function StatusPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const db = getDb();
  const [monitor] = await db.select().from(monitors).where(eq(monitors.slug, slug)).limit(1);

  // Disabled status pages and unknown slugs look identical — nothing to enumerate.
  if (!monitor || !monitor.statusPageEnabled) notFound();

  const now = new Date();
  const received = await countPingsSince(monitor.id, new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000));
  const uptime = uptimeFor(monitor.scheduleCron, received, now);

  return (
    <>
      <p className="mono-label">PUBLIC STATUS · {monitor.scheduleCron.toUpperCase()} (UTC)</p>
      <h1 className="display" style={{ fontSize: "clamp(2.4rem, 7vw, 4rem)" }}>
        {monitor.name}
      </h1>

      <div className="card">
        <div className="poster-main" style={{ display: "flex", alignItems: "baseline", gap: 24, flexWrap: "wrap" }}>
          <StatusPill status={monitor.status} />
          <span className="uptime-big" style={{ color: monitor.status === "down" ? "var(--rose)" : "var(--ok)" }}>
            {monitor.status === "up" ? "HEALTHY" : monitor.status === "down" ? "MISSED" : "PAUSED"}
          </span>
        </div>
        <div className="kv-grid" style={{ marginTop: 20 }}>
          <div>
            <span className="mono-label">UPTIME · 30D</span>
            <b>{uptime.pct === null ? "—" : `${uptime.pct}%`}</b>
          </div>
          <div>
            <span className="mono-label">LAST PING</span>
            <b style={{ fontWeight: 700 }}>{relTime(monitor.lastPingAt, now).toUpperCase()}</b>
          </div>
          <div>
            <span className="mono-label">LAST PING (UTC)</span>
            <b style={{ fontWeight: 700 }}>{fmtUtc(monitor.lastPingAt)}</b>
          </div>
          <div>
            <span className="mono-label">SCHEDULE</span>
            <b style={{ fontWeight: 700 }}>{monitor.scheduleCron}</b>
          </div>
        </div>
        <p className="footnote">
          THIS PAGE SHOWS CURRENT STATUS ONLY. WHEN THE SCHEDULED PING MISSES ITS GRACE WINDOW
          ({monitor.graceSeconds}S), THE STATUS READS MISSED UNTIL THE NEXT PING.
        </p>
      </div>
    </>
  );
}
