import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { sessionFromRequest } from "@/lib/auth";
import { newPingToken } from "@/lib/monitors";

export const dynamic = "force-dynamic";

/**
 * POST /api/monitors/[id]/regenerate — mint a fresh ping token.
 * The old token stops working immediately (it is simply replaced).
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = sessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ error: "authentication required" }, { status: 401 });
  }
  const raw = (await ctx.params).id;
  const id = Number.parseInt(raw, 10);
  if (!Number.isFinite(id) || id <= 0) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const db = getDb();
  const [updated] = await db
    .update(monitors)
    .set({ pingToken: newPingToken() })
    .where(and(eq(monitors.id, id), eq(monitors.userId, session.uid)))
    .returning();
  if (!updated) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({ monitor: updated });
}
