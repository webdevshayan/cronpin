import { and, eq, isNull } from "drizzle-orm";
import type { Monitor } from "@/db/schema";
import { alerts, monitors, pings } from "@/db/schema";
import type { Db } from "@/db";

/**
 * Ping ingestion shared by the HTTP route and tests.
 * A ping: records the hit, marks the monitor up, resolves any open alert.
 */

export interface PingResult {
  receivedAt: Date;
  resolvedAlerts: number;
}

export async function recordPing(
  db: Db,
  monitor: Monitor,
  opts: { ip?: string | null; userAgent?: string | null; now?: Date } = {},
): Promise<PingResult> {
  const now = opts.now ?? new Date();
  const ip = (opts.ip ?? "").slice(0, 64) || null;
  const userAgent = (opts.userAgent ?? "").slice(0, 200) || null;

  await db.insert(pings).values({
    monitorId: monitor.id,
    receivedAt: now,
    ip,
    userAgent,
  });

  // A monitor that pings is alive. (Even a paused monitor: pings arriving is
  // direct evidence of life — the pause only stops the watchdog, not pings.)
  await db
    .update(monitors)
    .set({ lastPingAt: now, status: "up" })
    .where(eq(monitors.id, monitor.id));

  // Next ping resolves: close any open alerts from the down-episode.
  const resolved = await db
    .update(alerts)
    .set({ resolvedAt: now })
    .where(and(eq(alerts.monitorId, monitor.id), isNull(alerts.resolvedAt)))
    .returning({ id: alerts.id });

  return { receivedAt: now, resolvedAlerts: resolved.length };
}
