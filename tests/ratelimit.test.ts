import { describe, expect, it } from "vitest";
import { createRateLimiter, pingRateLimiter } from "@/lib/ratelimit";

describe("default ping bucket (100 / minute / token)", () => {
  it("admits the first 100 requests for one token, then 429s", () => {
    const limiter = createRateLimiter(); // prod config: capacity 100, 100/min
    const t0 = Date.now();
    let admitted = 0;
    for (let i = 0; i < 100; i++) {
      if (limiter.check("token-a", t0).ok) admitted++;
    }
    expect(admitted).toBe(100);
    const rejected = limiter.check("token-a", t0);
    expect(rejected.ok).toBe(false);
    expect(rejected.retryAfterMs).toBeGreaterThan(0);
  });

  it("isolates tokens from each other", () => {
    const limiter = createRateLimiter();
    const t0 = Date.now();
    for (let i = 0; i < 100; i++) limiter.check("token-a", t0);
    expect(limiter.check("token-a", t0).ok).toBe(false);
    // A different ping token has its own bucket.
    expect(limiter.check("token-b", t0).ok).toBe(true);
  });

  it("the shared ping limiter matches the documented limits", () => {
    const t0 = Date.now();
    for (let i = 0; i < 100; i++) pingRateLimiter.check("shared-x", t0);
    // 100 consumed for key shared-x
    expect(pingRateLimiter.check("shared-x", t0).ok).toBe(false);
    // but a fresh key sails through
    expect(pingRateLimiter.check("fresh-key", t0).ok).toBe(true);
    pingRateLimiter.reset();
  });

  it("reset clears all buckets", () => {
    const limiter = createRateLimiter({ capacity: 1 });
    expect(limiter.check("k").ok).toBe(true);
    expect(limiter.check("k").ok).toBe(false);
    limiter.reset();
    expect(limiter.check("k").ok).toBe(true);
  });
});

describe("refill", () => {
  it("refills tokens over time (1 token / 50ms, capacity 2)", () => {
    const limiter = createRateLimiter({ capacity: 2, refillPerMs: 1 / 50 });
    const t0 = 1_000_000;
    expect(limiter.check("k", t0).ok).toBe(true);
    expect(limiter.check("k", t0).ok).toBe(true);
    expect(limiter.check("k", t0).ok).toBe(false);

    // +120ms -> 2.4 accrued, capped at capacity 2
    expect(limiter.check("k", t0 + 120).ok).toBe(true);
    expect(limiter.check("k", t0 + 120).ok).toBe(true);
    expect(limiter.check("k", t0 + 120).ok).toBe(false);
  });

  it("refill does not exceed capacity", () => {
    const limiter = createRateLimiter({ capacity: 3, refillPerMs: 1 / 10 });
    const t0 = 2_000_000;
    for (let i = 0; i < 3; i++) limiter.check("k", t0);
    expect(limiter.check("k", t0).ok).toBe(false);
    // Long wait: exactly 3 tokens available again, not more.
    expect(limiter.check("k", t0 + 60_000).ok).toBe(true);
    expect(limiter.check("k", t0 + 60_000).ok).toBe(true);
    expect(limiter.check("k", t0 + 60_000).ok).toBe(true);
    expect(limiter.check("k", t0 + 60_000).ok).toBe(false);
  });

  it("reports a sane retry-after", () => {
    const limiter = createRateLimiter({ capacity: 1, refillPerMs: 1 / 1000 }); // 1s per token
    const t0 = 5_000_000;
    limiter.check("k", t0);
    const rejected = limiter.check("k", t0);
    expect(rejected.ok).toBe(false);
    // ~1000ms for one more token
    expect(rejected.retryAfterMs).toBeGreaterThan(900);
    expect(rejected.retryAfterMs).toBeLessThanOrEqual(1100);
  });
});
