import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { hashPassword, secretMatches, sessionCookieOptions, SESSION_COOKIE, signSession } from "@/lib/auth";
import { signupSchema } from "@/lib/validation";

export const dynamic = "force-dynamic";

/**
 * POST /api/auth/signup { email, password, admin_password }
 *
 * Signup is gated by ADMIN_PASSWORD (invite-code style). When the env var is
 * unset, signup is disabled honestly with 503 — no fake accounts, no crash.
 */
export async function POST(request: Request) {
  const adminPassword = process.env.ADMIN_PASSWORD;
  if (!adminPassword || adminPassword.trim().length === 0) {
    return NextResponse.json(
      { error: "signup disabled: ADMIN_PASSWORD not configured" },
      { status: 503 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "invalid input" }, { status: 400 });
  }

  // Constant-time invite-code check.
  if (!secretMatches(parsed.data.admin_password ?? "", adminPassword)) {
    return NextResponse.json({ error: "invalid admin password" }, { status: 403 });
  }

  const { email, password } = parsed.data;
  const db = getDb();
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
  if (existing.length > 0) {
    return NextResponse.json({ error: "email already registered" }, { status: 409 });
  }

  const passwordHash = await hashPassword(password);
  const [user] = await db.insert(users).values({ email, passwordHash }).returning();

  const res = NextResponse.json({ ok: true, userId: user.id }, { status: 201 });
  res.cookies.set(SESSION_COOKIE, signSession(user.id), sessionCookieOptions());
  return res;
}
