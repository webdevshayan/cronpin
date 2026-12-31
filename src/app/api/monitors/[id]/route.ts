import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { sessionFromRequest } from "@/lib/auth";
import { getOwnedMonitor } from "@/lib/monitors";
import { updateMonitorSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function parseId(raw: string): number | null {
  const id = Number.parseInt(raw, 10);
  return Number.isFinite(id) && id > 0 ? id : null;
}

/** GET /api/monitors/[id] — 404 unless the monitor belongs to the session user. */
export async function GET(request: Request, ctx: Ctx) {
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "authentication required" }, { status: 401 });
  }
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });

  const monitor = await getOwnedMonitor(getDb(), id, session.uid);
  if (!monitor) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ monitor });
}

/** PATCH /api/monitors/[id] — partial update (pause/resume uses status). */
export async function PATCH(request: Request, ctx: Ctx) {
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "authentication required" }, { status: 401 });
  }
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const parsed = updateMonitorSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid input" }, { status: 400 });
  }
  const data = parsed.data;

  const db = getDb();
  const owned = await getOwnedMonitor(db, id, session.uid);
  if (!owned) return NextResponse.json({ error: "not found" }, { status: 404 });

  const patch: Partial<typeof monitors.$inferInsert> = {};
  if (data.name !== undefined) patch.name = data.name;
  if (data.schedule_cron !== undefined) patch.scheduleCron = data.schedule_cron;
  if (data.grace_seconds !== undefined) patch.graceSeconds = data.grace_seconds;
  if (data.status_page_enabled !== undefined) patch.statusPageEnabled = data.status_page_enabled;
  if (data.slack_webhook_url !== undefined) patch.slackWebhookUrl = data.slack_webhook_url ?? null;
  if (data.alert_channels !== undefined) {
    patch.alertChannels = {
      telegram: data.alert_channels.telegram ?? false,
      slack: data.alert_channels.slack ?? false,
      email: data.alert_channels.email ?? false,
      discord_webhook_url: data.alert_channels.discord_webhook_url,
    };
  }
  if (data.status !== undefined) patch.status = data.status;

  const [updated] = await db
    .update(monitors)
    .set(patch)
    .where(and(eq(monitors.id, id), eq(monitors.userId, session.uid)))
    .returning();
  if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ monitor: updated });
}

/** DELETE /api/monitors/[id] — pings and alerts cascade. */
export async function DELETE(request: Request, ctx: Ctx) {
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "authentication required" }, { status: 401 });
  }
  const id = parseId((await ctx.params).id);
  if (!id) return NextResponse.json({ error: "not found" }, { status: 404 });

  const db = getDb();
  const [deleted] = await db
    .delete(monitors)
    .where(and(eq(monitors.id, id), eq(monitors.userId, session.uid)))
    .returning({ id: monitors.id });
  if (!deleted) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
