// Conditional asset moves for macro events from past announcement days (data/macro-reactions.json).
// For each outcome bucket: mean 2-hour move after the announcement, its dispersion, n, and a shrunk mean
// (normal prior centred on 0 with sd PRIOR_SD), so a bucket with a handful of days says little.
import data from "./data/macro-reactions.json";
import { meanSd, shrink } from "./math";
import type { MacroSpec } from "./reference";

export const WINDOW = "r2h" as const;
/** Prior sd of the mean 2 h move of one outcome bucket. Small buckets are pulled toward 0 by n·τ²/(n·τ² + s²). */
export const PRIOR_SD = 0.01;
const SYM = ["SOL", "BTC", "ETH"] as const;

type Moves = Record<string, { r2h: number | null } | null>;
type FomcRow = { date: string; decision: "hike" | "hold" | "cut"; moves: Moves };
type CpiRow = { release: string; refMonth: string; momFirstPrint: number; vsPrior: string | null; moves: Moves };

export type BucketStat = { n: number; mean: number; sd: number; se: number; shrunk: number; dates: string[] };
export type MacroImpact = {
  dataset: { file: string; generatedAt: string; window: string; priorSd: number; sources: Record<string, unknown> };
  outcome: { yes: string; no: string; split: string };
  /** per asset id: buckets → stats, then the YES/NO expected moves */
  assets: Record<string, { buckets: Record<string, BucketStat>; mYes: number; mNo: number; delta: number }>;
  robustness?: Record<string, Record<string, BucketStat>>;
};

function stat(rows: { d: string; r: number }[]): BucketStat {
  const { n, mean, sd } = meanSd(rows.map((x) => x.r));
  return { n, mean, sd, se: n > 1 ? sd / Math.sqrt(n) : 0, shrunk: shrink(mean, sd, n, PRIOR_SD), dates: rows.map((x) => x.d) };
}

function bucketsFor<T>(rows: T[], asset: string, key: (r: T) => string | null, date: (r: T) => string, moves: (r: T) => Moves) {
  const by: Record<string, { d: string; r: number }[]> = {};
  for (const r of rows) {
    const k = key(r);
    const mv = moves(r)[asset];
    if (!k || !mv || mv[WINDOW] === null || mv[WINDOW] === undefined) continue;
    (by[k] ??= []).push({ d: date(r), r: mv[WINDOW]! });
  }
  return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, stat(v)]));
}

/**
 * Expected move of each asset in the YES and NO worlds. `sides` are the reference odds of each outcome bucket
 * (for the Fed: hike / hold / cut), used to mix the NO buckets.
 */
export function macroImpact(spec: MacroSpec, assets: number[], sides: Record<string, number>): MacroImpact {
  const d = data as any;
  const out: MacroImpact = {
    dataset: { file: "keeper/src/model/data/macro-reactions.json", generatedAt: d.generatedAt, window: "announcement to +2 h (Binance 5m bars)", priorSd: PRIOR_SD, sources: d.sources },
    outcome:
      spec.kind === "fomc"
        ? { yes: "hike", no: "hold or cut, mixed by the reference odds", split: "actual decision at each scheduled FOMC meeting since 2018" }
        : {
            yes: `first print ≥ ${spec.threshold!.toFixed(1)}%, the hot side: priced as a print hotter than the previous month's first print`,
            no: `first print < ${spec.threshold!.toFixed(1)}%, the cool side: priced as a print the same as or cooler than the previous month's`,
            split: "first-published CPI-U m/m (SA) at each release since 2018 against the previous release's first print (a surprise proxy: consensus forecasts are not public). The literal split by the threshold is under robustness.",
          },
    assets: {},
  };
  for (const a of assets) {
    const sym = SYM[a];
    let buckets: Record<string, BucketStat>;
    let mYes: number, mNo: number;
    if (spec.kind === "fomc") {
      buckets = bucketsFor<FomcRow>(d.fomc, sym, (r) => r.decision, (r) => r.date, (r) => r.moves);
      mYes = buckets.hike?.shrunk ?? 0;
      const wHold = sides.hold ?? 0, wCut = sides.cut ?? 0;
      const w = wHold + wCut;
      mNo = w > 0 ? ((buckets.hold?.shrunk ?? 0) * wHold + (buckets.cut?.shrunk ?? 0) * wCut) / w : buckets.hold?.shrunk ?? 0;
    } else {
      // YES (a print at or above the threshold) is the hot side, NO the cool side. What moves prices is the surprise, so
      // the buckets are hotter vs same-or-cooler than the previous month's first print.
      const thr = spec.threshold!;
      buckets = bucketsFor<CpiRow>(d.cpi, sym, (r) => (r.vsPrior === null ? null : r.vsPrior === "hotter" ? "hotter" : "same_or_cooler"), (r) => r.release, (r) => r.moves);
      mYes = buckets.hotter?.shrunk ?? 0;
      mNo = buckets.same_or_cooler?.shrunk ?? 0;
      (out.robustness ??= {})[sym] = bucketsFor<CpiRow>(d.cpi, sym, (r) => (r.momFirstPrint >= thr - 1e-9 ? `at_or_above_${thr}` : `below_${thr}`), (r) => r.release, (r) => r.moves);
    }
    out.assets[a] = { buckets, mYes, mNo, delta: mYes - mNo };
  }
  return out;
}
