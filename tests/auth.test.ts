import crypto from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { POST as signupHandler } from "@/app/api/auth/signup/route";
import { POST as loginHandler } from "@/app/api/auth/login/route";
import { POST as logoutHandler } from "@/app/api/auth/logout/route";
import {
  hashPassword,
  verifyPassword,
  verifySession,
  signSession,
  SESSION_COOKIE,
} from "@/lib/auth";
import { jsonRequest, readJson, resetDb } from "./helpers";

const TEST_SECRET = process.env.SESSION_SECRET!; // fixed in tests/helpers.ts

const ORIGINAL_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

afterAll(() => {
  process.env.ADMIN_PASSWORD = ORIGINAL_ADMIN_PASSWORD;
});

beforeEach(async () => {
  await resetDb();
  process.env.ADMIN_PASSWORD = "correct-horse-battery";
});

function setCookieValues(res: Response): string[] {
  const raw = res.headers.getSetCookie?.() ?? [];
  return raw;
}

function extractToken(res: Response): string {
  const cookies = setCookieValues(res);
  const session = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  expect(session).toBeTruthy();
  return session!.slice(SESSION_COOKIE.length + 1).split(";")[0];
}

describe("signup", () => {
  it("503 with an honest message when ADMIN_PASSWORD is unset", async () => {
    delete process.env.ADMIN_PASSWORD;
    const res = await signupHandler(
      jsonRequest("POST", "/api/auth/signup", {
        body: { email: "a@test.dev", password: "longenough1", admin_password: "" },
      }),
    );
    expect(res.status).toBe(503);
    const data = await readJson(res);
    expect(String(data.error)).toContain("signup disabled");
    expect(String(data.error)).toContain("ADMIN_PASSWORD");
  });

  it("rejects a wrong admin password", async () => {
    const res = await signupHandler(
      jsonRequest("POST", "/api/auth/signup", {
        body: { email: "a@test.dev", password: "longenough1", admin_password: "nope" },
      }),
    );
    expect(res.status).toBe(403);
    const data = await readJson(res);
    expect(String(data.error)).toContain("invalid admin password");
  });

  it("creates the account, hashes with scrypt, sets an HttpOnly session cookie", async () => {
    const res = await signupHandler(
      jsonRequest("POST", "/api/auth/signup", {
        body: { email: "a@test.dev", password: "longenough1", admin_password: "correct-horse-battery" },
      }),
    );
    expect(res.status).toBe(201);

    const cookies = setCookieValues(res);
    const session = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))!;
    expect(session).toContain("HttpOnly");
    expect(session.toLowerCase()).toContain("samesite=lax");
    expect(session.toLowerCase()).toContain("path=/");

    const token = extractToken(res);
    const parsed = verifySession(token);
    expect(parsed).not.toBeNull();
    expect(parsed!.uid).toBeGreaterThan(0);
  });

  it("rejects duplicate emails", async () => {
    const body = { email: "dup@test.dev", password: "longenough1", admin_password: "correct-horse-battery" };
    expect((await signupHandler(jsonRequest("POST", "/api/auth/signup", { body }))).status).toBe(201);
    const res = await signupHandler(jsonRequest("POST", "/api/auth/signup", { body }));
    expect(res.status).toBe(409);
  });

  it("validates input", async () => {
    const res = await signupHandler(
      jsonRequest("POST", "/api/auth/signup", {
        body: { email: "not-an-email", password: "short", admin_password: "correct-horse-battery" },
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("password hashing (node:crypto scrypt)", () => {
  it("roundtrips a correct password", async () => {
    const stored = await hashPassword("my secret pw");
    expect(stored.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword("my secret pw", stored)).toBe(true);
  });

  it("rejects a wrong password", async () => {
    const stored = await hashPassword("my secret pw");
    expect(await verifyPassword("wrong pw", stored)).toBe(false);
  });

  it("produces unique salts", async () => {
    const a = await hashPassword("same");
    const b = await hashPassword("same");
    expect(a).not.toBe(b);
  });
});

describe("login", () => {
  it("logs in with valid credentials and sets the session cookie", async () => {
    await signupHandler(
      jsonRequest("POST", "/api/auth/signup", {
        body: { email: "login@test.dev", password: "longenough1", admin_password: "correct-horse-battery" },
      }),
    );
    const res = await loginHandler(
      jsonRequest("POST", "/api/auth/login", { body: { email: "login@test.dev", password: "longenough1" } }),
    );
    expect(res.status).toBe(200);
    const parsed = verifySession(extractToken(res));
    expect(parsed).not.toBeNull();
  });

  it("rejects a wrong password", async () => {
    await signupHandler(
      jsonRequest("POST", "/api/auth/signup", {
        body: { email: "login2@test.dev", password: "longenough1", admin_password: "correct-horse-battery" },
      }),
    );
    const res = await loginHandler(
      jsonRequest("POST", "/api/auth/login", { body: { email: "login2@test.dev", password: "wrong-pass" } }),
    );
    expect(res.status).toBe(401);
    const data = await readJson(res);
    expect(String(data.error)).toBe("invalid email or password");
  });

  it("rejects an unknown email", async () => {
    const res = await loginHandler(
      jsonRequest("POST", "/api/auth/login", { body: { email: "ghost@test.dev", password: "whatever1" } }),
    );
    expect(res.status).toBe(401);
  });
});

describe("logout", () => {
  it("clears the session cookie", async () => {
    const res = await logoutHandler();
    expect(res.status).toBe(200);
    const cookies = setCookieValues(res);
    const cleared = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    expect(cleared).toBeTruthy();
    expect(cleared).toContain("Max-Age=0");
  });
});

describe("session cookie verification", () => {
  it("accepts a freshly signed token", () => {
    const parsed = verifySession(signSession(42));
    expect(parsed).toEqual({ uid: 42 });
  });

  it("rejects a tampered token (flipped signature)", () => {
    const token = signSession(42);
    const tampered = token.slice(0, -3) + (token.endsWith("aaa") ? "bbb" : "aaa");
    expect(verifySession(tampered)).toBeNull();
  });

  it("rejects a payload signed by another key", () => {
    // Sign with a different secret, verify against the test secret.
    const payload = Buffer.from(JSON.stringify({ uid: 7, iat: Date.now(), exp: Date.now() + 60_000 })).toString(
      "base64url",
    );
    const sig = crypto.createHmac("sha256", "some-other-secret").update(payload).digest("base64url");
    expect(verifySession(`${payload}.${sig}`)).toBeNull();
  });

  it("rejects an expired token", () => {
    const payload = Buffer.from(
      JSON.stringify({ uid: 7, iat: Date.now() - 100_000, exp: Date.now() - 1000 }),
    ).toString("base64url");
    const sig = crypto.createHmac("sha256", TEST_SECRET).update(payload).digest("base64url");
    expect(verifySession(`${payload}.${sig}`)).toBeNull();
  });

  it("rejects garbage", () => {
    expect(verifySession("garbage")).toBeNull();
    expect(verifySession("")).toBeNull();
    expect(verifySession(null)).toBeNull();
  });
});
