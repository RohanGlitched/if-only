/**
 * Shared rate limits and budgets in Firestore (`iff_ratelimits`), so every server instance sees the same counts.
 * Each limit is a fixed-window counter: one atomic `increment` per call, read back from the commit's transform result.
 * When Firestore is not configured or does not answer, the in-memory limiter of this instance is used instead.
 * Server only.
 */
import { FIRESTORE_DOCS, firestoreIndexerOn, firestoreToken, firestoreTokenReset } from "@/lib/data/indexerFirestore";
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

/**
 * Checks a list of limits in parallel and counts this call against each.
 * Returns the first limit that is over, or null when the call is allowed.
 * A refused call is given back to the counters that did accept it, so one busy limit does not use up the others.
 */
export async function checkLimits(limits: Limit[], req?: Request): Promise<Limit | null> {
  const counts = await Promise.all(limits.map((l) => bump(l.key, l.windowSec, 1, req)));
  let over: Limit | null = null;
  limits.forEach((l, i) => {
    const c = counts[i];
    const hit = c === null ? !allow(`mem:${l.key}`, l.max, l.max / l.windowSec) : c > l.max;
    if (hit && !over) over = l;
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
