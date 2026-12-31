/**
 * In-memory token-bucket rate limiter.
 *
 * Scope note (honest): state lives in the process. On a single server this is
 * exact; on serverless each lambda instance has its own bucket, so the
 * effective limit is `limit x instances`. Good enough to stop accidental
 * hammering and cheap loops; swap in Redis/Upstash for hard guarantees.
 */

export interface RateLimiterOptions {
  /** Max burst size (tokens). Default 100. */
  capacity?: number;
  /** Token refill rate per millisecond. Default 100 tokens / 60 000 ms. */
  refillPerMs?: number;
}

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  /** Milliseconds until the next token (only meaningful when !ok). */
  retryAfterMs: number;
}

interface Bucket {
  tokens: number;
  updatedAt: number;
}

const DEFAULT_CAPACITY = 100;
const DEFAULT_REFILL_PER_MS = 100 / 60_000; // 100 per minute

const MAX_BUCKETS = 50_000;

export interface RateLimiter {
  check(key: string, now?: number): RateLimitResult;
  /** Test/ops helper: drop all state. */
  reset(): void;
}

export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
  const capacity = Math.max(1, options.capacity ?? DEFAULT_CAPACITY);
  const refillPerMs = Math.max(0.000001, options.refillPerMs ?? DEFAULT_REFILL_PER_MS);
  const buckets = new Map<string, Bucket>();

  function check(key: string, now: number = Date.now()): RateLimitResult {
    let bucket = buckets.get(key);
    if (!bucket) {
      // Buckets start full: a first ping is never rejected.
      bucket = { tokens: capacity, updatedAt: now };
      buckets.set(key, bucket);
      // Opportunistic pruning to keep the map bounded.
      if (buckets.size > MAX_BUCKETS) {
        const cutoff = now - (capacity / refillPerMs) * 2;
        for (const [k, b] of buckets) {
          if (b.updatedAt < cutoff) buckets.delete(k);
        }
      }
    }

    // Refill.
    const elapsed = Math.max(0, now - bucket.updatedAt);
    bucket.tokens = Math.min(capacity, bucket.tokens + elapsed * refillPerMs);
    bucket.updatedAt = now;

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { ok: true, remaining: Math.floor(bucket.tokens), retryAfterMs: 0 };
    }
    return {
      ok: false,
      remaining: 0,
      retryAfterMs: Math.ceil(((1 - bucket.tokens) / refillPerMs)),
    };
  }

  return {
    check,
    reset() {
      buckets.clear();
    },
  };
}

/** Shared limiter for the ping endpoint: 100 requests / minute / ping token. */
export const pingRateLimiter = createRateLimiter({
  capacity: 100,
  refillPerMs: 100 / 60_000,
});
