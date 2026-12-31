import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { alerts, monitors, pings } from "@/db/schema";
import { resetDb, createTestUser, createTestMonitor } from "./helpers";
import { runWatchdog, type WatchdogOptions } from "@/lib/watchdog";
import { recordPing } from "@/lib/ping";
import type { DispatchOutcome } from "@/lib/dispatch";
import type { Monitor } from "@/db/schema";

/**
 * Full watchdog loop against a real temp SQLite DB with mock dispatchers.
 * Fixed clock: due window 12:05, grace 60s -> alertable from 12:06:01.
 */

const NOW = new Date("2026-06-15T12:07:00Z");
const BASE = "http://localhost:3000";

interface RecordedCall {
  monitor: Monitor;
  reasonCode: string;
  due: Date;
  lastPingAt: Date | null;
  dashboardUrl: string;
  message: string;
}

function optionsWith(calls: RecordedCall[], outcomes: DispatchOutcome[]): WatchdogOptions {
  return {
    now: NOW,
    baseUrl: BASE,
    dispatch: async (monitor, payload) => {
      calls.push({
        monitor,
        reasonCode: payload.reasonCode,
        due: payload.due,
        lastPingAt: payload.lastPingAt,
        dashboardUrl: payload.dashboardUrl,
        message: payload.message,
      });
      return outcomes;
    },
  };
}

async function getAlerts(monitorId: number) {
  const db = getDb();
  return db.select().from(alerts).where(eq(alerts.monitorId, monitorId));
}

beforeEach(async () => {
  await resetDb();
});

describe("watchdog — full loop with mock dispatchers", () => {
  it("due + no ping -> down + one alert + dispatcher called with the right payload", async () => {
    const user = await createTestUser("watch-a@test.dev");
    const monitor = await createTestMonitor(user.id, {
      name: "Nightly backup",
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"), // predates the 12:05 window
    });

    const calls: RecordedCall[] = [];
    const summary = await runWatchdog(optionsWith(calls, [{ channel: "telegram", status: "sent" }]));

    expect(summary.checked).toBe(1);
    expect(summary.flagged).toBe(1);
    expect(summary.alertsCreated).toBe(1);

    const [updated] = await getDb().select().from(monitors).where(eq(monitors.id, monitor.id));
    expect(updated.status).toBe("down");

    const rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].resolvedAt).toBeNull();
    expect(rows[0].channel).toBe("telegram");
    expect(rows[0].reason).toContain("missed_ping");

    expect(calls).toHaveLength(1);
    expect(calls[0].monitor.id).toBe(monitor.id);
    expect(calls[0].reasonCode).toBe("missed_ping");
    expect(calls[0].due.toISOString()).toBe("2026-06-15T12:05:00.000Z");
    expect(calls[0].dashboardUrl).toBe(`${BASE}/monitors/${monitor.id}`);
    expect(calls[0].message).toContain("Nightly backup");
    expect(calls[0].message).toContain("*/5 * * * *");
    expect(calls[0].message).toContain(`${BASE}/monitors/${monitor.id}`);
  });

  it("repeat miss while the alert is still open -> NO duplicate alert, no re-dispatch", async () => {
    const user = await createTestUser("watch-b@test.dev");
    const monitor = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
    });

    const calls: RecordedCall[] = [];
    await runWatchdog(optionsWith(calls, [{ channel: "slack", status: "sent" }]));
    await runWatchdog(optionsWith(calls, [{ channel: "slack", status: "sent" }]));
    await runWatchdog(optionsWith(calls, [{ channel: "slack", status: "sent" }]));

    const rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(calls).toHaveLength(1);
  });

  it("ping arrives -> up + open alert resolved", async () => {
    const user = await createTestUser("watch-c@test.dev");
    const monitor = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
    });

    const calls: RecordedCall[] = [];
    await runWatchdog(optionsWith(calls, [{ channel: "email", status: "sent" }]));
    let rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].resolvedAt).toBeNull();

    const result = await recordPing(getDb(), monitor, {
      ip: "203.0.113.9",
      userAgent: "cron-curl/8.0",
      now: new Date("2026-06-15T12:08:00Z"),
    });
    expect(result.resolvedAlerts).toBe(1);

    const [updated] = await getDb().select().from(monitors).where(eq(monitors.id, monitor.id));
    expect(updated.status).toBe("up");
    expect(updated.lastPingAt?.toISOString()).toBe("2026-06-15T12:08:00.000Z");

    rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].resolvedAt?.toISOString()).toBe("2026-06-15T12:08:00.000Z");

    // Ping recorded with truncated metadata.
    const pingRows = await getDb().select().from(pings);
    expect(pingRows).toHaveLength(1);
    expect(pingRows[0].ip).toBe("203.0.113.9");
    expect(pingRows[0].userAgent).toBe("cron-curl/8.0");
  });

  it("a fresh ping after recovery opens a new alert episode, not a merged one", async () => {
    const user = await createTestUser("watch-d@test.dev");
    const monitor = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
    });

    const calls: RecordedCall[] = [];
    await runWatchdog(optionsWith(calls, [{ channel: "telegram", status: "sent" }]));
    // recovered
    await recordPing(getDb(), monitor, { now: new Date("2026-06-15T12:08:00Z") });
    // missed again in a later window (last ping 12:08 < 13:05 due at 13:07)
    await getDb()
      .update(monitors)
      .set({ lastPingAt: new Date("2026-06-15T13:00:00Z") })
      .where(eq(monitors.id, monitor.id));
    await runWatchdog({
      ...optionsWith(calls, [{ channel: "telegram", status: "sent" }]),
      now: new Date("2026-06-15T13:07:00Z"),
    });

    const rows = (await getAlerts(monitor.id)).sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime());
    expect(rows).toHaveLength(2);
    expect(rows[0].resolvedAt).not.toBeNull();
    expect(rows[1].resolvedAt).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("paused monitors are never evaluated", async () => {
    const user = await createTestUser("watch-e@test.dev");
    const paused = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      status: "paused",
      lastPingAt: new Date("2020-01-01T00:00:00Z"),
    });

    const calls: RecordedCall[] = [];
    const summary = await runWatchdog(optionsWith(calls, [{ channel: "telegram", status: "sent" }]));
    expect(summary.checked).toBe(0); // paused monitors are not part of the sweep
    expect(summary.flagged).toBe(0);
    expect(summary.alertsCreated).toBe(0);
    expect(calls).toHaveLength(0);

    const [still] = await getDb().select().from(monitors).where(eq(monitors.id, paused.id));
    expect(still.status).toBe("paused");
    expect(await getAlerts(paused.id)).toHaveLength(0);
  });

  it("channel failure is recorded on the alert row, watchdog continues", async () => {
    const user = await createTestUser("watch-f@test.dev");
    const monitor = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
    });

    const summary = await runWatchdog(
      optionsWith([], [{ channel: "telegram", status: "failed", detail: "boom 500" }]),
    );
    expect(summary.alertsCreated).toBe(1);

    const rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toContain("telegram=failed");
    expect(rows[0].reason).toContain("boom 500");
  });

  it("a dispatch implementation that throws must not take down the run", async () => {
    const user = await createTestUser("watch-g@test.dev");
    const monitor = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
    });

    const summary = await runWatchdog({
      now: NOW,
      baseUrl: BASE,
      dispatch: async () => {
        throw new Error("dispatch exploded");
      },
    });
    expect(summary.alertsCreated).toBe(1);
    const rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toContain("dispatch exploded");
  });

  it("no enabled channels -> alert still created, honestly marked 'none'", async () => {
    const user = await createTestUser("watch-h@test.dev");
    const monitor = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
      alertChannels: {},
    });

    // Real dispatcher (no channels enabled -> no network calls, empty outcomes).
    const summary = await runWatchdog({ now: NOW, baseUrl: BASE });
    expect(summary.alertsCreated).toBe(1);
    const rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].channel).toBe("none");
    expect(rows[0].reason).toContain("no channels enabled");
  });

  it("enabled channel with missing env -> skipped with reason recorded (honest degradation)", async () => {
    const user = await createTestUser("watch-i@test.dev");
    const monitor = await createTestMonitor(user.id, {
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
      alertChannels: { telegram: true },
    });

    // TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are unset in the test env.
    const summary = await runWatchdog({ now: NOW, baseUrl: BASE });
    expect(summary.alertsCreated).toBe(1);
    const rows = await getAlerts(monitor.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].channel).toBe("telegram");
    expect(rows[0].reason).toContain("telegram=skipped");
    expect(rows[0].reason).toContain("TELEGRAM_BOT_TOKEN");
  });

  it("invalid cron is skipped without breaking the rest of the sweep", async () => {
    const user = await createTestUser("watch-j@test.dev");
    await createTestMonitor(user.id, {
      name: "broken",
      scheduleCron: "totally not a cron",
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
    });
    const ok = await createTestMonitor(user.id, {
      name: "healthy",
      scheduleCron: "*/5 * * * *",
      graceSeconds: 60,
      lastPingAt: new Date("2026-06-15T11:56:00Z"),
    });

    const calls: RecordedCall[] = [];
    const summary = await runWatchdog(optionsWith(calls, [{ channel: "telegram", status: "sent" }]));
    expect(summary.checked).toBe(2);
    expect(summary.skipped.map((s) => s.reason)).toContain("invalid_cron");
    expect(summary.alertsCreated).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].monitor.id).toBe(ok.id);
  });
});
