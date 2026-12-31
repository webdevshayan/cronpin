import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { sessionFromRequest } from "@/lib/auth";
import { newPingToken, slugify } from "@/lib/monitors";
import { createMonitorSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/** GET /api/monitors — the caller's monitors only (IDOR-safe by construction). */
export async function GET(request: Request) {
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "authentication required" }, { status: 401 });
  }
  const db = getDb();
  const rows = await db
    .select()
    .from(monitors)
    .where(eq(monitors.userId, session.uid))
    .orderBy(desc(monitors.createdAt));
  return NextResponse.json({ monitors: rows });
}

/** POST /api/monitors — create a monitor for the session user. */
export async function POST(request: Request) {
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "authentication required" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const parsed = createMonitorSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid input" }, { status: 400 });
  }
  const data = parsed.data;

  const db = getDb();
  const [monitor] = await db
    .insert(monitors)
    .values({
      userId: session.uid,
      name: data.name,
      slug: slugify(data.name),
      scheduleCron: data.schedule_cron,
      graceSeconds: data.grace_seconds,
      status: "up",
      pingToken: newPingToken(),
      alertChannels: {
        telegram: data.alert_channels.telegram ?? false,
        slack: data.alert_channels.slack ?? false,
        email: data.alert_channels.email ?? false,
        discord_webhook_url: data.alert_channels.discord_webhook_url,
      },
      slackWebhookUrl: data.slack_webhook_url ?? null,
      statusPageEnabled: data.status_page_enabled,
    })
    .returning();

  return NextResponse.json({ monitor }, { status: 201 });
}
