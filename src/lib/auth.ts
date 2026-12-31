import crypto from "node:crypto";
import { promisify } from "node:util";

/**
 * Auth primitives: scrypt password hashing + HMAC-signed session cookies.
 *
 * Session format: base64url(JSON payload) "." base64url(HMAC-SHA256(payload, SESSION_SECRET)).
 * The cookie is HttpOnly, SameSite=Lax, 30-day TTL. No database-backed session
 * table — the signed cookie is the whole session (documented in the README).
 */

export const SESSION_COOKIE = "cronpin_session";
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
) => Promise<Buffer>;

// ---------------------------------------------------------------------------
// SESSION_SECRET handling

let ephemeralSecret: Buffer | null = null;
let warnedEphemeral = false;

function getSessionSecret(): Buffer {
  const env = process.env.SESSION_SECRET;
  if (env && env.trim().length > 0) {
    return Buffer.from(env.trim(), "utf8");
  }
  // No secret configured: fall back to an ephemeral per-boot secret so the
  // app still works (dev convenience), but say so honestly.
  if (!ephemeralSecret) ephemeralSecret = crypto.randomBytes(32);
  if (!warnedEphemeral) {
    warnedEphemeral = true;
    console.warn(
      "[cronpin] SESSION_SECRET is not set — using an ephemeral per-boot secret. " +
        "Sessions are invalidated on every restart/redeploy. Set SESSION_SECRET in production.",
    );
  }
  return ephemeralSecret;
}

// ---------------------------------------------------------------------------
// Password hashing (node:crypto scrypt — no external deps)

const SCRYPT_KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString("hex")}$${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[1], "hex");
  const expected = Buffer.from(parts[2], "hex");
  if (salt.length === 0 || expected.length !== SCRYPT_KEYLEN) return false;
  const derived = await scrypt(password, salt, SCRYPT_KEYLEN);
  return crypto.timingSafeEqual(derived, expected);
}

function constantTimeEqual(a: string, b: string): boolean {
  const ab = crypto.createHash("sha256").update(a).digest();
  const bb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ab, bb);
}

/** Constant-time compare for shared secrets (ADMIN_PASSWORD, CRON_SECRET). */
export function secretMatches(provided: string | null | undefined, expected: string | null | undefined): boolean {
  if (!provided || !expected) return false;
  return constantTimeEqual(provided, expected);
}

// ---------------------------------------------------------------------------
// Session tokens

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

export function signSession(userId: number, now = Date.now()): string {
  const payload = b64url(
    JSON.stringify({ uid: userId, iat: now, exp: now + SESSION_TTL_MS }),
  );
  const sig = b64url(
    crypto.createHmac("sha256", getSessionSecret()).update(payload).digest(),
  );
  return `${payload}.${sig}`;
}

export function verifySession(token: string | null | undefined): { uid: number } | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);

  let expected: Buffer;
  try {
    expected = crypto.createHmac("sha256", getSessionSecret()).update(payload).digest();
  } catch {
    return null;
  }
  let provided: Buffer;
  try {
    provided = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (provided.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(provided, expected)) return null;

  let parsed: { uid?: unknown; exp?: unknown };
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  const uid = typeof parsed.uid === "number" ? parsed.uid : null;
  const exp = typeof parsed.exp === "number" ? parsed.exp : null;
  if (uid === null || uid <= 0 || exp === null) return null;
  if (Date.now() > exp) return null;
  return { uid };
}

// ---------------------------------------------------------------------------
// Cookie plumbing

export function parseSessionCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

/** Session for route handlers — reads the cookie header off the Request. */
export function sessionFromRequest(req: Request): { uid: number } | null {
  return verifySession(parseSessionCookie(req.headers.get("cookie")));
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
    path: "/",
  };
}
