/**
 * In-memory pacing. Per server instance only; good enough to stop a loop from one browser.
 * For hard guarantees the relayer also checks on-chain facts (balances, reserves).
 */
interface Bucket {
  tokens: number;
  at: number;
}

const buckets = new Map<string, Bucket>();

/** Token bucket: `capacity` requests, refilled at `perSec`. Returns true when allowed. */
export function allow(key: string, capacity: number, perSec: number): boolean {
  const now = Date.now() / 1000;
  const b = buckets.get(key) ?? { tokens: capacity, at: now };
  b.tokens = Math.min(capacity, b.tokens + (now - b.at) * perSec);
  b.at = now;
  if (b.tokens < 1) {
    buckets.set(key, b);
    return false;
  }
  b.tokens -= 1;
  buckets.set(key, b);
  if (buckets.size > 20_000) {
    for (const [k, v] of buckets) if (now - v.at > 3600) buckets.delete(k);
  }
  return true;
}

const lastSeen = new Map<string, number>();

/** Once per `windowSec` for a key. Returns seconds to wait, or 0 when allowed (and records it). */
export function cooldown(key: string, windowSec: number): number {
  const now = Date.now() / 1000;
  const t = lastSeen.get(key);
  if (t !== undefined && now - t < windowSec) return Math.ceil(windowSec - (now - t));
  lastSeen.set(key, now);
  return 0;
}

export function release(key: string) {
  lastSeen.delete(key);
}
