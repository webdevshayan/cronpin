import { describe, expect, it } from "vitest";
import { evaluateMonitor, getMostRecentDue, nextRuns, validateCron } from "@/lib/schedule";

/**
 * Cron + grace math, all in UTC with fixed timestamps.
 * (Evaluation is timezone-fixed to UTC, so DST transitions shift nothing —
 * the DST cases below pin that down with fixed dates around the US changes.)
 */

function monitorInput(overrides: Partial<Parameters<typeof evaluateMonitor>[0]> = {}) {
  return {
    scheduleCron: "*/5 * * * *",
    graceSeconds: 300,
    status: "up" as const,
    lastPingAt: null,
    ...overrides,
  };
}

describe("getMostRecentDue", () => {
  it("returns the most recent due time strictly before now", () => {
    expect(getMostRecentDue("*/5 * * * *", new Date("2026-01-15T10:07:00Z")).toISOString()).toBe(
      "2026-01-15T10:05:00.000Z",
    );
  });

  it("handles @hourly", () => {
    expect(getMostRecentDue("@hourly", new Date("2026-01-15T11:30:00Z")).toISOString()).toBe(
      "2026-01-15T11:00:00.000Z",
    );
  });

  it("handles daily schedules", () => {
    expect(getMostRecentDue("0 9 * * *", new Date("2026-01-15T09:07:00Z")).toISOString()).toBe(
      "2026-01-15T09:00:00.000Z",
    );
  });

  it("exact cron boundary: due strictly before now", () => {
    // At exactly 10:05 the window that opened at 10:05 is not yet "previous".
    expect(getMostRecentDue("*/5 * * * *", new Date("2026-01-15T10:05:00Z")).toISOString()).toBe(
      "2026-01-15T10:00:00.000Z",
    );
  });
});

describe("evaluateMonitor — cron + grace", () => {
  it("ping just in time = up", () => {
    // due 10:05, grace ends 10:10; ping at 10:04:59 landed before the window closed.
    const verdict = evaluateMonitor(
      monitorInput({ lastPingAt: new Date("2026-01-15T10:04:59Z") }),
      new Date("2026-01-15T10:07:00Z"),
    );
    expect(verdict.missed).toBe(false);
  });

  it("ping after grace = down", () => {
    // Grace 60s with a every-5-minutes schedule: due 10:05, grace ends 10:06:00;
    // checked at 10:06:01 with last ping 10:04:59 -> missed.
    const verdict = evaluateMonitor(
      monitorInput({ graceSeconds: 60, lastPingAt: new Date("2026-01-15T10:04:59Z") }),
      new Date("2026-01-15T10:06:01Z"),
    );
    expect(verdict.missed).toBe(true);
    expect(verdict.due?.toISOString()).toBe("2026-01-15T10:05:00.000Z");
  });

  it("ping after grace = down (daily schedule with a 300s grace)", () => {
    // due 09:00, grace ends 09:05; checked 09:06 with last ping 08:30 -> missed.
    const verdict = evaluateMonitor(
      monitorInput({ scheduleCron: "0 9 * * *", graceSeconds: 300, lastPingAt: new Date("2026-01-15T08:30:00Z") }),
      new Date("2026-01-15T09:06:00Z"),
    );
    expect(verdict.missed).toBe(true);
  });

  it("a ping arriving after the due time still counts for the window", () => {
    // Ping at 10:05:30 is inside the 10:05 window; grace long past, still up.
    const verdict = evaluateMonitor(
      monitorInput({ lastPingAt: new Date("2026-01-15T10:05:30Z") }),
      new Date("2026-01-15T10:14:00Z"),
    );
    expect(verdict.missed).toBe(false);
  });

  it("a monitor that has never pinged is missed once the window passes (dead man's switch)", () => {
    const verdict = evaluateMonitor(
      monitorInput({ graceSeconds: 60, lastPingAt: null }),
      new Date("2026-01-15T10:06:01Z"),
    );
    expect(verdict.missed).toBe(true);
  });

  it("within the grace window it is not yet missed even without a ping", () => {
    const verdict = evaluateMonitor(
      monitorInput({ lastPingAt: null }),
      new Date("2026-01-15T10:09:59Z"),
    );
    expect(verdict.missed).toBe(false);
  });

  it("zero grace: missed the instant the window passes", () => {
    const verdict = evaluateMonitor(
      monitorInput({ graceSeconds: 0, lastPingAt: null }),
      new Date("2026-01-15T10:05:00.001Z"),
    );
    expect(verdict.missed).toBe(true);
  });

  it("@hourly: last hour's window missed", () => {
    const verdict = evaluateMonitor(
      monitorInput({ scheduleCron: "@hourly", lastPingAt: new Date("2026-01-15T10:30:00Z") }),
      new Date("2026-01-15T11:30:00Z"),
    );
    // due 11:00, last ping 10:30 predates it.
    expect(verdict.missed).toBe(true);
  });

  it("*/5 * * * *: fresh ping, no miss", () => {
    const verdict = evaluateMonitor(
      monitorInput({ scheduleCron: "*/5 * * * *", lastPingAt: new Date("2026-01-15T11:56:00Z") }),
      new Date("2026-01-15T12:07:00Z"),
    );
    expect(verdict.missed).toBe(false);
  });
});

describe("evaluateMonitor — pauses and bad schedules", () => {
  it("paused monitors are never evaluated", () => {
    const verdict = evaluateMonitor(
      monitorInput({ status: "paused", lastPingAt: new Date("2020-01-01T00:00:00Z") }),
      new Date("2026-01-15T10:10:01Z"),
    );
    expect(verdict.missed).toBe(false);
    expect(verdict.skippedReason).toBe("paused");
    expect(verdict.due).toBeNull();
  });

  it("invalid cron expressions are skipped, never thrown", () => {
    expect(validateCron("not a cron")).toBeTruthy();
    const verdict = evaluateMonitor(
      monitorInput({ scheduleCron: "not a cron" }),
      new Date("2026-01-15T10:10:01Z"),
    );
    expect(verdict.skippedReason).toBe("invalid_cron");
    expect(verdict.missed).toBe(false);
  });
});

describe("nextRuns", () => {
  it("produces the next consecutive runs", () => {
    const runs = nextRuns("0 9 * * *", 3, new Date("2026-01-15T09:07:00Z"));
    expect(runs.map((r) => r.toISOString())).toEqual([
      "2026-01-16T09:00:00.000Z",
      "2026-01-17T09:00:00.000Z",
      "2026-01-18T09:00:00.000Z",
    ]);
  });
});

describe("DST boundaries (fixed UTC timestamps)", () => {
  // Evaluation is pinned to UTC, so DST transitions must not shift cron windows.
  // US DST 2026: starts Mar 8, ends Nov 1.
  it("daily 09:00 stays 09:00Z across the spring-forward transition", () => {
    expect(getMostRecentDue("0 9 * * *", new Date("2026-03-08T09:07:00Z")).toISOString()).toBe(
      "2026-03-08T09:00:00.000Z",
    );
    expect(getMostRecentDue("0 9 * * *", new Date("2026-03-09T09:07:00Z")).toISOString()).toBe(
      "2026-03-09T09:00:00.000Z",
    );
  });

  it("daily 09:00 stays 09:00Z across the fall-back transition", () => {
    expect(getMostRecentDue("0 9 * * *", new Date("2026-11-01T09:07:00Z")).toISOString()).toBe(
      "2026-11-01T09:00:00.000Z",
    );
    expect(getMostRecentDue("0 9 * * *", new Date("2026-11-02T09:07:00Z")).toISOString()).toBe(
      "2026-11-02T09:00:00.000Z",
    );
  });
});
