import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import { pingRateLimiter } from "@/lib/ratelimit";
import { recordPing } from "@/lib/ping";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS: Record<string, string> = {
  "content-type": "text/plain; charset=utf-8",
  "cache-control": "no-store, no-cache, must-revalidate",
  "x-robots-tag": "noindex, nofollow",
};

/**
 * GET /ping/[token] — the heartbeat. No auth required (that's the product):
 * the 32-hex token in the URL IS the credential.
 *
 * Unknown tokens get a bare 404 with no enumeration hints; hammered tokens
 * get a 429 from the token bucket (100/min/token).
 */
export async function GET(request: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;

  const limit = pingRateLimiter.check(token);
  if (!limit.ok) {
    return new Response("rate limited", {
      status: 429,
      headers: { ...NO_STORE_HEADERS, "retry-after": String(Math.ceil(limit.retryAfterMs / 1000)) },
    });
  }

  const db = getDb();
  const [monitor] = await db.select().from(monitors).where(eq(monitors.pingToken, token)).limit(1);
  if (!monitor) {
    // Same response shape for "wrong token" — nothing to enumerate.
    return new Response("not found", { status: 404, headers: NO_STORE_HEADERS });
  }

  const forwarded = request.headers.get("x-forwarded-for");
  const ip = forwarded ? forwarded.split(",")[0]?.trim() : null;
  const userAgent = request.headers.get("user-agent") ?? "";

  await recordPing(db, monitor, { ip, userAgent });

  return new Response("ok", { status: 200, headers: NO_STORE_HEADERS });
}
