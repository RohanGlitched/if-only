/**
 * Shared rate limits and budgets in Firestore (`iff_ratelimits`), so every server instance sees the same counts.
 * Each limit is a fixed-window counter: one atomic `increment` per call, read back from the commit's transform result.
 * When Firestore is not configured or does not answer:
 * - limits that only pace fees (relay, faucet mints, RPC) fall back to the in-memory limiter of this instance;
 * - every grant that spends relayer SOL on rent (`failClosed`, `claimStrict`) is refused, so a Firestore outage can
 *   never turn into a per-instance budget an attacker multiplies by hitting many instances.
 * Server only.
 */
import { FIRESTORE_DOCS, firestoreIndexerOn, firestoreToken, firestoreTokenReset } from "@/lib/data/indexerFirestore";
import { after } from "next/server";
import { allow } from "./rateLimit";

const safe = (s: string) => s.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 400);

/** Adds `by` to the counter for `key` in the current `windowSec` window and returns the new count, or null without Firestore. */
async function bump(key: string, windowSec: number, by: number, req?: Request): Promise<number | null> {
  if (!firestoreIndexerOn()) return null;
  const now = Math.floor(Date.now() / 1000);
  const win = Math.floor(now / windowSec) * windowSec;
  const name = `${FIRESTORE_DOCS.root}/iff_ratelimits/${safe(`${key}@${win}`)}`;
  try {
    const r = await fetch(`${FIRESTORE_DOCS.api}/${FIRESTORE_DOCS.root}:commit`, {
      method: "POST",
      headers: { authorization: `Bearer ${await firestoreToken(req)}`, "content-type": "application/json", "x-goog-user-project": FIRESTORE_DOCS.project },
      body: JSON.stringify({
        writes: [
          {
            update: { name, fields: { key: { stringValue: key }, expiresAt: { timestampValue: new Date((win + windowSec + 86400) * 1000).toISOString() } } },
            updateMask: { fieldPaths: ["key", "expiresAt"] },
            updateTransforms: [{ fieldPath: "n", increment: { integerValue: String(by) } }],
          },
        ],
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    if (r.status === 401) firestoreTokenReset();
    if (!r.ok) return null;
    const j = (await r.json()) as { writeResults?: { transformResults?: { integerValue?: string }[] }[] };
    const v = Number(j.writeResults?.[0]?.transformResults?.[0]?.integerValue);
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export interface Limit {
  key: string;
  /** most calls allowed per window */
  max: number;
  windowSec: number;
}

/** Returned by checkLimits({ failClosed }) when Firestore did not answer: nothing that spends SOL is granted. */
export const LIMITS_DOWN: Limit = { key: "limits-down", max: 0, windowSec: 60 };
/** Plain sentence for LIMITS_DOWN. */
export const LIMITS_DOWN_MESSAGE = "Our usage counter did not answer, so new sponsored accounts are paused for a moment. Nothing in your wallet is affected. Please try again in a minute.";

/**
 * Checks a list of limits in parallel and counts this call against each.
 * Returns the first limit that is over, or null when the call is allowed.
 * A refused call is given back to the counters that did accept it, so one busy limit does not use up the others.
 * failClosed: a limit Firestore did not count is refused (LIMITS_DOWN) instead of falling back to memory. Use it for
 * every grant that spends relayer SOL.
 */
export async function checkLimits(limits: Limit[], req?: Request, opts: { failClosed?: boolean } = {}): Promise<Limit | null> {
  const counts = await Promise.all(limits.map((l) => bump(l.key, l.windowSec, 1, req)));
  let over: Limit | null = null;
  limits.forEach((l, i) => {
    const c = counts[i];
    const hit = c === null ? (opts.failClosed ? true : !allow(`mem:${l.key}`, l.max, l.max / l.windowSec)) : c > l.max;
    if (hit && !over) over = c === null && opts.failClosed ? LIMITS_DOWN : l;
  });
  if (over) {
    await Promise.all(limits.map((l, i) => (counts[i] !== null && l !== over ? bump(l.key, l.windowSec, -1, req) : null)));
  }
  return over;
}

/** Gives one call back to these limits (after a failure that was not the caller's fault). */
export async function refund(limits: Limit[], req?: Request): Promise<void> {
  await Promise.all(limits.map((l) => bump(l.key, l.windowSec, -1, req)));
}

/** Counts a once-ever (or once-per-window) grant. True the first `max` times for this key. */
export async function claimOnce(key: string, req?: Request, windowSec = 365 * 86400, max = 1): Promise<boolean> {
  const c = await bump(key, windowSec, 1, req);
  if (c === null) return allow(`once:${key}`, max, max / windowSec);
  return c <= max;
}

/**
 * claimOnce for grants that spend SOL: "ok" the first `max` times, "used" after that, "down" when Firestore did not
 * answer (refuse). A "used" claim is counted, which is harmless: it is over either way.
 */
export async function claimStrict(key: string, req?: Request, windowSec = 365 * 86400, max = 1): Promise<"ok" | "used" | "down"> {
  const c = await bump(key, windowSec, 1, req);
  if (c === null) return "down";
  return c <= max ? "ok" : "used";
}

/** Gives back one claimStrict / claimOnce grant (the transaction it was for did not go through). */
export async function unclaim(key: string, req?: Request, windowSec = 365 * 86400): Promise<void> {
  await bump(key, windowSec, -1, req);
}

/**
 * A shared budget for high-volume calls (the RPC proxy), with ~1/25 of the Firestore writes: each instance counts
 * locally and adds its pending calls to the shared counter every 25 calls or 15 seconds, off the response path.
 * Approximate by design (an instance can overshoot by its pending calls). Falls back to memory without Firestore.
 */
const soft = new Map<string, { win: number; global: number; pending: number; flushedAt: number; flushing: boolean }>();
export function softBudget(key: string, max: number, windowSec: number, n = 1, req?: Request): boolean {
  if (!firestoreIndexerOn()) return allow(`soft:${key}`, max, max / windowSec);
  const now = Math.floor(Date.now() / 1000);
  const win = Math.floor(now / windowSec) * windowSec;
  let s = soft.get(key);
  if (!s || s.win !== win) {
    s = { win, global: 0, pending: 0, flushedAt: 0, flushing: false };
    soft.set(key, s);
    if (soft.size > 20_000) for (const [k, v] of soft) if (v.win < win) soft.delete(k);
  }
  if (s.global + s.pending + n > max) return false;
  s.pending += n;
  if (!s.flushing && (s.pending >= 25 || now - s.flushedAt >= 15)) {
    const st = s;
    const by = st.pending;
    st.pending = 0;
    st.flushing = true;
    st.flushedAt = now;
    const flush = async () => {
      const c = await bump(key, windowSec, by, req);
      if (c === null) st.pending += by;
      else st.global = Math.max(st.global, c);
      st.flushing = false;
    };
    try {
      after(flush);
    } catch {
      void flush();
    }
  }
  return true;
}
