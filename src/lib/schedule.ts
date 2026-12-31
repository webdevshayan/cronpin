import { CronExpressionParser, type CronExpression } from "cron-parser";
import type { Monitor } from "@/db/schema";

/**
 * Cron schedule math. All evaluation happens in UTC — a cron like
 * `0 9 * * *` fires at 09:00Z regardless of DST, which keeps the
 * grace-window math exact and testable (see tests/schedule.test.ts).
 */

export function parseCron(expression: string, now: Date = new Date()): CronExpression {
  return CronExpressionParser.parse(expression.trim(), {
    currentDate: now,
    tz: "UTC",
  });
}

/** Validate a cron expression; returns an error message when invalid. */
export function validateCron(expression: string): string | null {
  try {
    parseCron(expression);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : "invalid cron expression";
  }
}

/**
 * The most recent scheduled time strictly before `now` (UTC).
 * e.g. a every-5-minutes schedule with now 10:07:00 gives 10:05:00.
 */
export function getMostRecentDue(expression: string, now: Date): Date {
  return parseCron(expression, now).prev().toDate();
}

export function nextRuns(expression: string, count: number, now: Date = new Date()): Date[] {
  const expr = parseCron(expression, now);
  const out: Date[] = [];
  for (let i = 0; i < count; i++) {
    out.push(expr.next().toDate());
  }
  return out;
}

/** Count scheduled runs inside [from, to] — bounded iteration for uptime math. */
export function expectedRuns(expression: string, from: Date, to: Date, maxIterations = 50_000): number {
  let count = 0;
  try {
    const expr = parseCron(expression, from);
    while (count < maxIterations) {
      const next = expr.next();
      if (next.getTime() > to.getTime()) break;
      count++;
    }
  } catch {
    return 0;
  }
  return count;
}

export interface ScheduleEvalInput {
  scheduleCron: string;
  graceSeconds: number;
  status: Monitor["status"];
  lastPingAt: Date | null;
}

export interface ScheduleEval {
  /** Most recent due time, or null when the monitor is paused / invalid cron. */
  due: Date | null;
  /** True when now > due + grace AND last ping predates the window. */
  missed: boolean;
  /** Set when evaluation was skipped (paused, invalid cron). */
  skippedReason?: "paused" | "invalid_cron";
}

/**
 * Dead-man-switch evaluation for one monitor.
 *
 * `due` is the most recent scheduled time strictly before `now`. A monitor is
 * missed when `now > due + grace_seconds` AND `last_ping_at < due` (a monitor
 * that has never pinged counts as missed — that is the dead-man-switch
 * contract; fire the first ping after creating).
 *
 * Note: with this rolling-window formula the grace window should be smaller
 * than the gap between consecutive runs — otherwise the window rolls over to
 * the next scheduled time before it can ever be flagged as missed.
 */
export function evaluateMonitor(monitor: ScheduleEvalInput, now: Date): ScheduleEval {
  if (monitor.status === "paused") {
    return { due: null, missed: false, skippedReason: "paused" };
  }
  let due: Date;
  try {
    due = getMostRecentDue(monitor.scheduleCron, now);
  } catch {
    return { due: null, missed: false, skippedReason: "invalid_cron" };
  }
  const dueMs = due.getTime();
  const graceEndMs = dueMs + monitor.graceSeconds * 1000;
  if (now.getTime() <= graceEndMs) {
    return { due, missed: false };
  }
  const lastPingMs = monitor.lastPingAt ? monitor.lastPingAt.getTime() : 0;
  return { due, missed: lastPingMs < dueMs };
}
