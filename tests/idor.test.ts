import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { GET as listMonitors, POST as createMonitor } from "@/app/api/monitors/route";
import {
  GET as getMonitor,
  PATCH as patchMonitor,
  DELETE as deleteMonitor,
} from "@/app/api/monitors/[id]/route";
import { POST as regenerateToken } from "@/app/api/monitors/[id]/regenerate/route";
import { GET as pingRoute } from "../src/app/ping/[token]/route";
import { getDb } from "@/db";
import { monitors } from "@/db/schema";
import {
  createTestMonitor,
  createTestUser,
  jsonRequest,
  readJson,
  resetDb,
  routeCtx,
  sessionCookie,
} from "./helpers";

/**
 * IDOR isolation: user A must not see, modify or delete user B's monitor.
 * (B's ping URL still pings — token-gated by design, not user-scoped.)
 */

let userA: Awaited<ReturnType<typeof createTestUser>>;
let userB: Awaited<ReturnType<typeof createTestUser>>;
let monitorA: Awaited<ReturnType<typeof createTestMonitor>>;
let monitorB: Awaited<ReturnType<typeof createTestMonitor>>;

beforeEach(async () => {
  await resetDb();
  userA = await createTestUser("owner-a@test.dev");
  userB = await createTestUser("owner-b@test.dev");
  monitorA = await createTestMonitor(userA.id, { name: "A monitor" });
  monitorB = await createTestMonitor(userB.id, { name: "B monitor" });
});

describe("cross-user dashboard access", () => {
  it("A cannot GET B's monitor", async () => {
    const res = await getMonitor(
      jsonRequest("GET", `/api/monitors/${monitorB.id}`, { cookie: sessionCookie(userA.id) }),
      routeCtx({ id: String(monitorB.id) }),
    );
    expect(res.status).toBe(404);
  });

  it("A cannot PATCH B's monitor", async () => {
    const res = await patchMonitor(
      jsonRequest("PATCH", `/api/monitors/${monitorB.id}`, {
        cookie: sessionCookie(userA.id),
        body: { name: "hijacked" },
      }),
      routeCtx({ id: String(monitorB.id) }),
    );
    expect(res.status).toBe(404);

    const [still] = await getDb().select().from(monitors).where(eq(monitors.id, monitorB.id));
    expect(still.name).toBe("B monitor");
  });

  it("A cannot DELETE B's monitor", async () => {
    const res = await deleteMonitor(
      jsonRequest("DELETE", `/api/monitors/${monitorB.id}`, { cookie: sessionCookie(userA.id) }),
      routeCtx({ id: String(monitorB.id) }),
    );
    expect(res.status).toBe(404);

    const rows = await getDb().select().from(monitors).where(eq(monitors.id, monitorB.id));
    expect(rows).toHaveLength(1);
  });

  it("A cannot regenerate B's ping token", async () => {
    const res = await regenerateToken(
      jsonRequest("POST", `/api/monitors/${monitorB.id}/regenerate`, { cookie: sessionCookie(userA.id) }),
      routeCtx({ id: String(monitorB.id) }),
    );
    expect(res.status).toBe(404);

    const [still] = await getDb().select().from(monitors).where(eq(monitors.id, monitorB.id));
    expect(still.pingToken).toBe(monitorB.pingToken);
  });

  it("the monitor list only contains the caller's own monitors", async () => {
    const res = await listMonitors(
      jsonRequest("GET", "/api/monitors", { cookie: sessionCookie(userA.id) }),
    );
    expect(res.status).toBe(200);
    const data = await readJson(res);
    const rows = (data.monitors as { id: number }[]).map((m) => m.id);
    expect(rows).toContain(monitorA.id);
    expect(rows).not.toContain(monitorB.id);
    expect(rows).toHaveLength(1);
  });

  it("unauthenticated requests are 401", async () => {
    expect((await listMonitors(jsonRequest("GET", "/api/monitors"))).status).toBe(401);
    expect(
      (await getMonitor(jsonRequest("GET", `/api/monitors/${monitorA.id}`), routeCtx({ id: String(monitorA.id) })))
        .status,
    ).toBe(401);
  });
});

describe("ping URLs are token-gated, not user-scoped (by design)", () => {
  it("A hitting B's ping URL pings B's monitor", async () => {
    const res = await pingRoute(
      new Request(`http://localhost:3000/ping/${monitorB.pingToken}`),
      routeCtx({ token: monitorB.pingToken }),
    );
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");

    const [updated] = await getDb().select().from(monitors).where(eq(monitors.id, monitorB.id));
    expect(updated.lastPingAt).not.toBeNull();
    expect(updated.status).toBe("up");
  });

  it("unknown tokens are a bare 404 with no hints", async () => {
    const res = await pingRoute(
      new Request("http://localhost:3000/ping/ffffffffffffffffffffffffffffffff"),
      routeCtx({ token: "ffffffffffffffffffffffffffffffff" }),
    );
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
    expect(res.headers.get("cache-control")).toContain("no-store");
  });

  it("session creation via API is ownership-scoped (monitor created under the session user)", async () => {
    const res = await createMonitor(
      jsonRequest("POST", "/api/monitors", {
        cookie: sessionCookie(userB.id),
        body: {
          name: "B-only monitor",
          schedule_cron: "*/5 * * * *",
          grace_seconds: 300,
          alert_channels: { telegram: false },
        },
      }),
    );
    expect(res.status).toBe(201);
    const data = await readJson(res);
    const created = data.monitor as { userId: number; pingToken: string };
    expect(created.userId).toBe(userB.id);
    expect(created.pingToken).toMatch(/^[0-9a-f]{32}$/);
  });
});
