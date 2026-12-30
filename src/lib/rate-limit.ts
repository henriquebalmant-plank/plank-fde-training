// A token bucket per key: each call takes a token, a full bucket holds
// `limit` of them, and an empty one refills evenly over `per`.
//
// This slows down one browser. It doesn't stop someone who means harm:
// - Buckets live in this process's memory. Vercel can run several processes,
//   each with its own buckets, and a restart or a deploy fills them again.
// - The chat keys them by visitor id, which nobody signs: a caller can send a
//   new made-up id with each request and always find a full bucket.
// The chat is public, so sign-in (WB-166) leaves the second gap open.

/** fullAt: when the bucket is full again, and so no longer worth keeping. */
type Bucket = { tokens: number; at: number; fullAt: number };

// On globalThis, like the connection in db.ts, so every route in one server
// process shares the buckets and dev-server reloads keep them.
const store = globalThis as typeof globalThis & {
  __workbotBuckets?: { byKey: Map<string, Bucket>; sweptAt: number };
};

/** How often full buckets are dropped, in ms. */
const SWEEP_EVERY = 60_000;

/** Takes a token from the key's bucket. False when there is none left. */
export function allow(
  key: string,
  options: { limit: number; per: number; now?: number },
): boolean {
  const { limit, per, now = Date.now() } = options;
  const buckets = (store.__workbotBuckets ??= {
    byKey: new Map(),
    sweptAt: now,
  });
  if (now - buckets.sweptAt >= SWEEP_EVERY) {
    // A missing bucket counts as full, so dropping these changes no answer.
    for (const [other, { fullAt }] of buckets.byKey) {
      if (fullAt <= now) buckets.byKey.delete(other);
    }
    buckets.sweptAt = now;
  }

  const bucket = buckets.byKey.get(key);
  const available = bucket
    ? Math.min(limit, bucket.tokens + ((now - bucket.at) * limit) / per)
    : limit;
  if (available < 1) return false;
  const tokens = available - 1;
  const fullAt = now + ((limit - tokens) * per) / limit;
  buckets.byKey.set(key, { tokens, at: now, fullAt });
  return true;
}
