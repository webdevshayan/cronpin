import { NextResponse } from "next/server";
import { secretMatches } from "@/lib/auth";
import { runWatchdog } from "@/lib/watchdog";

export const dynamic = "force-dynamic";

/**
 * GET /api/cron/check — missed-ping sweep, called every minute by Vercel Cron
 * (or any external pinger). Authorization: `Authorization: Bearer CRON_SECRET`
 * or `?secret=CRON_SECRET` (so cron-job.org-style pingers can use a query param).
 *
 * Honest degradation: CRON_SECRET unset -> 503 "not configured"; wrong secret -> 401.
 */
export async function GET(request: Request) {
  const expected = process.env.CRON_SECRET;
  if (!expected || expected.trim().length === 0) {
    return NextResponse.json(
      { error: "cron check disabled: CRON_SECRET not configured" },
      { status: 503 },
    );
  }

  const authHeader = request.headers.get("authorization") ?? "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const querySecret = new URL(request.url).searchParams.get("secret");
  const provided = bearer ?? querySecret;

  if (!provided || !secretMatches(provided, expected)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const summary = await runWatchdog();
  return NextResponse.json({ ok: true, ...summary });
}
