import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SESSION_COOKIE, signSession } from "@/lib/auth";
import { newPingToken, slugify } from "@/lib/monitors";
import { hashPassword } from "@/lib/auth";
import { getDb } from "@/db";
import { alerts, monitors, pings, users } from "@/db/schema";
import type { AlertChannels, Monitor, User } from "@/db/schema";

/**
 * Test bootstrap. Runs once per test FILE (vitest isolates module registries
 * per file): each file gets its own throwaway SQLite database and a fixed
 * SESSION_SECRET so session tokens are deterministic.
 */

const tmpDir = mkdtempSync(path.join(tmpdir(), "cronpin-test-"));
process.env.DATABASE_URL = `file:${path.join(tmpDir, "test.db")}`;
process.env.SESSION_SECRET = "cronpin-test-session-secret";
process.env.APP_URL = "http://localhost:3000";

const DDL: string[] = [
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  )`,
  `CREATE TABLE IF NOT EXISTS monitors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    schedule_cron TEXT NOT NULL,
    grace_seconds INTEGER NOT NULL DEFAULT 300,
    status TEXT NOT NULL DEFAULT 'up',
    ping_token TEXT NOT NULL UNIQUE,
    last_ping_at INTEGER,
    alert_channels TEXT NOT NULL DEFAULT '{}',
    slack_webhook_url TEXT,
    status_page_enabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  )`,
  `CREATE INDEX IF NOT EXISTS monitors_user_idx ON monitors(user_id)`,
  `CREATE TABLE IF NOT EXISTS pings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    received_at INTEGER NOT NULL,
    ip TEXT,
    user_agent TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS pings_monitor_idx ON pings(monitor_id, received_at)`,
  `CREATE TABLE IF NOT EXISTS alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    monitor_id INTEGER NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
    sent_at INTEGER NOT NULL,
    channel TEXT NOT NULL DEFAULT 'none',
    reason TEXT NOT NULL,
    resolved_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS alerts_monitor_idx ON alerts(monitor_id, sent_at)`,
];

let ready: Promise<void> | null = null;

async function initDb(): Promise<void> {
  const { getDbClient } = await import("@/db");
  const client = getDbClient();
  for (const stmt of DDL) {
    await client.execute(stmt);
  }
}

export function ensureDb(): Promise<void> {
  if (!ready) ready = initDb();
  return ready;
}

/** Wipe all rows (children first) between tests. */
export async function resetDb(): Promise<void> {
  await ensureDb();
  const db = getDb();
  await db.delete(alerts);
  await db.delete(pings);
  await db.delete(monitors);
  await db.delete(users);
}

// ---------------------------------------------------------------------------
// Seed helpers

export async function createTestUser(email: string, password = "correct horse battery staple"): Promise<User> {
  await ensureDb();
  const db = getDb();
  const [user] = await db
    .insert(users)
    .values({ email, passwordHash: await hashPassword(password) })
    .returning();
  return user;
}

export interface MonitorOverrides {
  name?: string;
  slug?: string;
  scheduleCron?: string;
  graceSeconds?: number;
  status?: "up" | "down" | "paused";
  pingToken?: string;
  lastPingAt?: Date | null;
  alertChannels?: AlertChannels;
  slackWebhookUrl?: string | null;
  statusPageEnabled?: boolean;
}

export async function createTestMonitor(userId: number, overrides: MonitorOverrides = {}): Promise<Monitor> {
  await ensureDb();
  const db = getDb();
  const [monitor] = await db
    .insert(monitors)
    .values({
      userId,
      name: overrides.name ?? "Test monitor",
      slug: overrides.slug ?? slugify("Test monitor"),
      scheduleCron: overrides.scheduleCron ?? "*/5 * * * *",
      graceSeconds: overrides.graceSeconds ?? 300,
      status: overrides.status ?? "up",
      pingToken: overrides.pingToken ?? newPingToken(),
      lastPingAt: overrides.lastPingAt ?? null,
      alertChannels: overrides.alertChannels ?? {},
      slackWebhookUrl: overrides.slackWebhookUrl ?? null,
      statusPageEnabled: overrides.statusPageEnabled ?? false,
    })
    .returning();
  return monitor;
}

// ---------------------------------------------------------------------------
// Request helpers (route handlers read the session off the cookie header)

export function sessionCookie(uid: number): string {
  return `${SESSION_COOKIE}=${signSession(uid)}`;
}

export function jsonRequest(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  urlPath: string,
  opts: { body?: unknown; cookie?: string } = {},
): Request {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  return new Request(`http://localhost:3000${urlPath}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
}

export function routeCtx<T extends Record<string, string>>(params: T): { params: Promise<T> } {
  return { params: Promise.resolve(params) };
}

export async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}
