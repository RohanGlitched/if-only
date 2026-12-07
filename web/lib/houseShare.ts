/**
 * How much of the activity is the house market makers': share of volume and of fees paid.
 * Prefers the indexer's `houseShare` (iff_stats/summary, written by the keeper) and falls back to the leaderboard.
 */
import type { LeaderboardRow } from "@/lib/data/indexer";

export interface HouseShare {
  /** fractions in [0, 1] */
  volume: number;
  fees: number;
  source: "indexer" | "leaderboard";
}

const frac = (v: unknown): number | null => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  return n > 1 ? n / 100 : n;
};

/** Reads the summary's `houseShare` in any of the shapes the keeper may write: fractions or percents. */
export function houseShareFromSummary(x: unknown): HouseShare | null {
  if (!x || typeof x !== "object") return null;
  const o = x as Record<string, unknown>;
  const volume = frac(o.volume ?? o.volumeShare ?? o.volumePct ?? o.volume_pct);
  const fees = frac(o.fees ?? o.feesShare ?? o.feesPct ?? o.fees_pct);
  return volume === null || fees === null ? null : { volume, fees, source: "indexer" };
}

/** From the leaderboard: bot rows' lifetime volume and fees over all rows'. */
export function houseShareFromLeaderboard(rows: LeaderboardRow[], isBot: (owner: string) => boolean): HouseShare | null {
  let v = 0;
  let f = 0;
  let bv = 0;
  let bf = 0;
  for (const r of rows) {
    v += r.volume;
    f += r.fees;
    if (r.bot || isBot(r.owner)) {
      bv += r.volume;
      bf += r.fees;
    }
  }
  return v > 0 && f > 0 ? { volume: bv / v, fees: bf / f, source: "leaderboard" } : null;
}

/** "House market makers: 98.5% of volume, 99.3% of fees" */
export function houseShareText(h: HouseShare): string {
  const p = (x: number) => `${(x * 100).toFixed(1)}%`;
  return `House market makers: ${p(h.volume)} of volume, ${p(h.fees)} of fees`;
}
