import crypto from "node:crypto";
import { and, count, desc, eq, gte, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { alerts, monitors, pings } from "@/db/schema";
import type { Monitor } from "@/db/schema";
import { expectedRuns } from "@/lib/schedule";

/**
 * Monitor helpers: identity generation, ownership-scoped queries, uptime math.
 */

export function newPingToken(): string {
  return crypto.randomBytes(16).toString("hex"); // 32 hex chars
}

export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const suffix = crypto.randomBytes(3).toString("hex");
  return `${base || "monitor"}-${suffix}`;
}

export async function getOwnedMonitor(db: ReturnType<typeof getDb>, id: number, userId: number): Promise<Monitor | null> {
  const rows = await db
    .select()
    .from(monitors)
    .where(and(eq(monitors.id, id), eq(monitors.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

export interface MonitorUptime {
  expected: number;
  received: number;
  pct: number | null;
}

/**
 * 30-day uptime: received pings vs scheduled runs in the window, capped at
 * 100%. Bounded cron iteration; returns null when the schedule is invalid or
 * the monitor is brand new (no expected runs yet).
 */
export function uptimeFor(
  scheduleCron: string,
  received: number,
  now: Date,
  windowDays = 30,
): MonitorUptime {
  const from = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
  const expected = expectedRuns(scheduleCron, from, now);
  if (expected === 0) return { expected, received, pct: null };
  const pct = Math.min(100, (received / expected) * 100);
  return { expected, received, pct: Math.round(pct * 10) / 10 };
}

export async function countPingsSince(monitorId: number, since: Date): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ n: count() })
    .from(pings)
    .where(and(eq(pings.monitorId, monitorId), gte(pings.receivedAt, since)));
  return row?.n ?? 0;
}

export async function openAlertCount(monitorId: number): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ n: count() })
    .from(alerts)
    .where(and(eq(alerts.monitorId, monitorId), isNull(alerts.resolvedAt)));
  return row?.n ?? 0;
}

export async function alertCountSince(monitorId: number, since: Date): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ n: count() })
    .from(alerts)
    .where(and(eq(alerts.monitorId, monitorId), gte(alerts.sentAt, since)));
  return row?.n ?? 0;
}

export async function recentPings(monitorId: number, limit = 20) {
  const db = getDb();
  return db
    .select()
    .from(pings)
    .where(eq(pings.monitorId, monitorId))
    .orderBy(desc(pings.receivedAt))
    .limit(limit);
}

export async function monitorAlerts(monitorId: number, limit = 50) {
  const db = getDb();
  return db
    .select()
    .from(alerts)
    .where(eq(alerts.monitorId, monitorId))
    .orderBy(desc(alerts.sentAt))
    .limit(limit);
}

/** Ping URL for a monitor, using the request origin when available. */
export function pingUrlFor(monitor: Monitor, origin?: string | null): string {
  const base = origin ?? process.env.APP_URL ?? "http://localhost:3000";
  return `${base.replace(/\/+$/, "")}/ping/${monitor.pingToken}`;
}

export function maskToken(token: string): string {
  if (token.length <= 8) return "••••••••";
  return `${token.slice(0, 4)}${"•".repeat(24)}${token.slice(-4)}`;
}
