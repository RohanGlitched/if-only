// Event impact for macro events, from an event study on the rates surprise (data/macro-reactions.json).
//
// Surprise: the change in the 2-year Treasury yield on the announcement day (FRED DGS2, bp). It is the rates
// market's own read of how much hawkish or dovish news the announcement carried relative to what was priced.
// Per asset we regress the move from the announcement to +30 min on it by OLS (White heteroskedasticity-robust
// standard errors) and shrink the slope toward 0 with a normal prior:
//   r = a + β·Δy2 + e,   β_shrunk = β·τ²/(τ² + se²),   sd_post = 1/√(1/τ² + 1/se²),   τ = PRIOR_BETA_SD
//
// One window, 30 minutes: an If Only event resolves on the first price at or after its time and its positions land
// in Reality from 10 minutes after resolution, so the move that decides what each world is worth is the first half
// hour after the announcement. (The 2-hour slope is still published for comparison; it does not gate anything.)
//
// The outcome split becomes a rates surprise per world:
//   FOMC  s_yes − s_no = policy change of a hike minus that of the hold/cut mix (bp of the target rate), times
//         k = 0.614, the 2-year yield's response per bp of unexpected target change (Kuttner 2000, NY Fed Staff
//         Report 99, Table 3).
//   CPI   E[print | YES] − E[print | NO] from the live bucket odds (Polymarket, else the Kalshi ladder), times
//         k_cpi, the 2-year yield's response per percentage point of CPI surprise. k_cpi is estimated here: the
//         DGS2 change on each CPI day since 2021 regressed on the print minus the Kalshi consensus (the expected print
//         from Kalshi's "Above X%" ladder in the last hour before trading stopped, data/macro-reactions.json
//         cpi[].consensus, built by build-cpi-consensus.mjs). It is cross-checked against the reduced form (crypto's
//         30-minute move regressed on the same CPI surprise directly).
//   Δ = β_shrunk · k · (split), with a 95% band from the posterior sd of β and, for CPI, the se of k_cpi.
// Every asset gets a number and a band. An asset whose 30-minute slope has |t| < 2 is labelled "weak impact":
// the number is the shrunk posterior mean, and the band shows how little the data pins it down.
import data from "./data/macro-reactions.json";
import type { MacroSpec, Reference } from "./reference";

/** Prior sd of β, in return per bp of 2-year yield change: a 10 bp surprise moving crypto 1% is one prior sd. */
export const PRIOR_BETA_SD = 0.001;
/** |t| (robust se) of the 30-minute slope at or above which the impact is labelled reliable. */
export const T_MIN = 2;
/** 2-year Treasury yield response per bp of unexpected Fed funds target change (Kuttner 2000, SR 99, Table 3). */
export const FOMC_PASS_THROUGH = 0.614;
/** A Kalshi consensus is used only if at most this much probability sits lumped at the ladder's two edges. */
export const CONSENSUS_MAX_TAIL = 0.2;
/** Two-sided 95% normal quantile for the bands. */
export const Z95 = 1.96;
export const WINDOWS = ["r30m", "r2h"] as const;
type Win = (typeof WINDOWS)[number];
/** The window the impact is priced on. */
export const USED_WINDOW: Win = "r30m";
const SYM = ["SOL", "BTC", "ETH"] as const;

type Move = { r30m: number | null; r2h: number | null; r24h?: number | null } | null;
type Rates = { changeBp: number } | null | undefined;
type FomcRow = { date: string; decision: "hike" | "hold" | "cut"; bps: number; rates?: Rates; moves: Record<string, Move> };
type Consensus = { expectedPrint: number; source: string; event: string; at: string; strikes: number; tailMass?: number; actualKalshi?: number | null };
type CpiRow = {
  release: string;
  momFirstPrint: number | null;
  priorMomFirstPrint: number | null;
  excluded?: string;
  rates?: Rates;
  moves: Record<string, Move>;
  consensus?: Consensus | null;
};

export type Slope = {
  /** regressor and response */
  x: string;
  window: Win;
  n: number;
  /** return per unit of x (fraction), OLS */
  beta: number;
  se: number;
  t: number;
  /** White (HC1) robust standard error and t */
  seRobust: number;
  tRobust: number;
  r2: number;
  /** β·τ²/(τ² + seRobust²) */
  betaShrunk: number;
  /** posterior sd of β under the same prior: 1/√(1/τ² + 1/seRobust²) */
  sdShrunk: number;
  significant: boolean;
};

export type Band = { lo: number; hi: number; level: "95%" };

export type MacroImpact = {
  dataset: { file: string; generatedAt: string; ratesFetchedAt?: string; consensusFetchedAt?: string; sources: Record<string, unknown>; fixes?: Record<string, string> };
  window: string;
  windowWhy: string;
  method: string;
  outcome: { yes: string; no: string };
  /** machine label: "impact" if the headline asset's 30-minute slope has |t| ≥ 2, "weak impact" otherwise */
  label: "impact" | "weak impact";
  /** plain-English reading of the headline asset, for apps to show as is */
  verdict: string;
  why: string;
  passThrough?: { k: number; source: string };
  surpriseBp?: { yes: number; no: number; difference: number; note: string };
  /** CPI: the 2-year yield's response per pp of CPI surprise, estimated on the dataset */
  cpiToRates?: {
    kBpPerPp: number;
    se: number;
    t: number;
    n: number;
    r2: number;
    sample: string;
    surprise: string;
    source: string;
    /** crypto's 30-minute move per pp of CPI surprise directly, per asset (return per pp), for comparison */
    reducedForm: Record<string, { beta: number; seRobust: number; tRobust: number; n: number; impliedDelta: number }>;
  };
  /** CPI: what each world implies for the print, from the live bucket odds */
  printSplit?: { eYes: number; eNo: number; eAll: number; difference: number; pYes: number; source: string; buckets: { print: number; p: number }[]; kalshiCheck?: { eYes: number; eNo: number; difference: number } | null };
  /** per asset id */
  assets: Record<
    string,
    {
      asset: string;
      slopes: Slope[];
      /** slope against the previous-print proxy (CPI only), reported for transparency, never used */
      proxy?: Slope[];
      used: boolean;
      label: "impact" | "weak impact";
      reason: string;
      mYes: number;
      mNo: number;
      /** m_yes − m_no (fraction of spot) and its 95% band */
      delta: number;
      deltaBand: Band;
    }
  >;
};

const rr = (v: number, d = 8) => Math.round(v * 10 ** d) / 10 ** d;

function ols(xs: number[], ys: number[], x: string, window: Win, unit = 1): Slope {
  const n = xs.length;
  const nan = { x, window, n, beta: 0, se: 0, t: 0, seRobust: 0, tRobust: 0, r2: 0, betaShrunk: 0, sdShrunk: PRIOR_BETA_SD * unit, significant: false };
  if (n < 8) return nan;
  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  const sxx = xs.reduce((s, v) => s + (v - mx) ** 2, 0);
  if (!(sxx > 0)) return nan;
  const beta = xs.reduce((s, v, i) => s + (v - mx) * (ys[i] - my), 0) / sxx;
  const a = my - beta * mx;
  const res = ys.map((y, i) => y - a - beta * xs[i]);
  const sse = res.reduce((s, e) => s + e * e, 0);
  const sst = ys.reduce((s, y) => s + (y - my) ** 2, 0) || 1;
  const se = Math.sqrt(sse / (n - 2) / sxx);
  const seRobust = Math.sqrt((xs.reduce((s, v, i) => s + (v - mx) ** 2 * res[i] ** 2, 0) / sxx ** 2) * (n / (n - 2)));
  const tau = PRIOR_BETA_SD * unit;
  const betaShrunk = (beta * tau * tau) / (tau * tau + seRobust * seRobust);
  const sdShrunk = seRobust > 0 ? 1 / Math.sqrt(1 / (tau * tau) + 1 / (seRobust * seRobust)) : 0;
  const tRobust = seRobust > 0 ? beta / seRobust : 0;
  return {
    x,
    window,
    n,
    beta: rr(beta),
    se: rr(se),
    t: rr(se > 0 ? beta / se : 0, 3),
    seRobust: rr(seRobust),
    tRobust: rr(tRobust, 3),
    r2: rr(1 - sse / sst, 4),
    betaShrunk: rr(betaShrunk),
    sdShrunk: rr(sdShrunk),
    significant: Math.abs(tRobust) >= T_MIN,
  };
}

function pairs<T>(rows: T[], x: (r: T) => number | null, y: (r: T) => number | null | undefined) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const r of rows) {
    const xv = x(r);
    const yv = y(r);
    if (xv === null || !Number.isFinite(xv) || yv === null || yv === undefined || !Number.isFinite(yv)) continue;
    xs.push(xv);
    ys.push(yv);
  }
  return { xs, ys };
}

function slopes<T>(rows: T[], sym: string, x: (r: T) => number | null, moves: (r: T) => Record<string, Move>, label: string, unit = 1): Slope[] {
  return WINDOWS.map((w) => {
    const { xs, ys } = pairs(rows, x, (r) => moves(r)[sym]?.[w]);
    return ols(xs, ys, label, w, unit);
  });
}

/** CPI surprise of a row: the first print minus the Kalshi consensus, pp. */
const cpiSurprise = (r: CpiRow) =>
  r.momFirstPrint === null || !r.consensus || !((r.consensus.tailMass ?? 1) <= CONSENSUS_MAX_TAIL) ? null : r.momFirstPrint - r.consensus.expectedPrint;

/** Parses a bucket title ("-0.2%", "≤-0.3%", "≥0.6%", "0.0%") to the print it stands for. */
function bucketPrint(title: string): number | null {
  const m = String(title).replace(/−/g, "-").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

type Dist = { print: number; p: number }[];

/** Polymarket buckets (one print each, tails lumped at the edge) normalised to a distribution. */
function polymarketDist(ref: Reference | undefined): Dist | null {
  const v = ref?.venues.find((x) => x.venue === "Polymarket");
  if (!v) return null;
  const xs = v.buckets.map((b) => ({ print: bucketPrint(b.title), p: Math.max(0, b.mid) })).filter((b): b is { print: number; p: number } => b.print !== null);
  const tot = xs.reduce((s, b) => s + b.p, 0);
  return tot > 0 ? xs.map((b) => ({ print: b.print, p: b.p / tot })).sort((a, b) => a.print - b.print) : null;
}

/** Kalshi "Above X%" ladder (P(print > X), one-decimal prints) to a distribution, tails lumped at the edge. */
function kalshiDist(ref: Reference | undefined): Dist | null {
  const v = ref?.venues.find((x) => x.venue === "Kalshi") as any;
  const lad: { strike: number; p: number }[] | undefined = v?.ladder;
  if (!lad || lad.length < 2) return null;
  const s = [...lad].sort((a, b) => a.strike - b.strike);
  // P(print > X) must fall as X rises
  for (let i = 1; i < s.length; i++) s[i] = { ...s[i], p: Math.min(s[i].p, s[i - 1].p) };
  const out: Dist = [{ print: s[0].strike, p: 1 - s[0].p }];
  for (let i = 0; i < s.length - 1; i++) out.push({ print: rr(s[i].strike + 0.1, 2), p: s[i].p - s[i + 1].p });
  out.push({ print: rr(s[s.length - 1].strike + 0.1, 2), p: s[s.length - 1].p });
  return out;
}

function splitOf(dist: Dist, thr: number) {
  const yes = dist.filter((b) => b.print >= thr - 1e-9);
  const no = dist.filter((b) => b.print < thr - 1e-9);
  const pY = yes.reduce((s, b) => s + b.p, 0);
  const pN = no.reduce((s, b) => s + b.p, 0);
  const eY = pY > 0 ? yes.reduce((s, b) => s + b.print * b.p, 0) / pY : thr;
  const eN = pN > 0 ? no.reduce((s, b) => s + b.print * b.p, 0) / pN : thr - 0.1;
  return { eYes: eY, eNo: eN, eAll: pY * eY + pN * eN, pYes: pY };
}

const tFmt = (t: number) => `${t < 0 ? "−" : ""}${Math.abs(t).toFixed(2)}`;
const pct = (v: number, d = 2) => `${v >= 0 ? "+" : "−"}${Math.abs(v * 100).toFixed(d)}%`;

/**
 * Expected move of each asset in the YES and NO worlds. `sides` are the reference odds of each outcome bucket
 * (for the Fed: hike / hold / cut), used to mix the NO outcomes; `ref` gives the CPI bucket odds.
 */
export function macroImpact(spec: MacroSpec, assets: number[], sides: Record<string, number>, ref?: Reference): MacroImpact {
  const d = data as any;
  const fomc = spec.kind === "fomc";
  const out: MacroImpact = {
    dataset: { file: "keeper/src/model/data/macro-reactions.json", generatedAt: d.generatedAt, ratesFetchedAt: d.ratesFetchedAt, consensusFetchedAt: d.consensusFetchedAt, sources: d.sources, fixes: d.method?.fixes },
    window: "announcement to +30 min (Binance 5m bars); the 2-hour slope is reported for comparison only",
    windowWhy:
      "An If Only event resolves on the first price at or after its time and its positions land in Reality from 10 minutes after resolution, so the first half hour after the announcement is the move that decides what each world is worth.",
    method: fomc
      ? "Event study on the rates surprise: each asset's 30-minute move after the statement regressed on the 2-year Treasury yield's change that day (FRED DGS2, bp), OLS with White robust standard errors, slope shrunk toward 0 (prior sd 0.1% per bp). Impact Δ = β_shrunk · 0.614 · (policy change of a hike − that of the hold/cut mix); 95% band from the posterior sd of β."
      : "Event study on the rates surprise: each asset's 30-minute move after the release regressed on the 2-year Treasury yield's change that day (FRED DGS2, bp), OLS with White robust standard errors, slope shrunk toward 0 (prior sd 0.1% per bp). The print split comes from the live bucket odds; k_cpi (2-year bp per pp of CPI surprise) is estimated from DGS2 on past CPI days against the print minus the Kalshi consensus. Impact Δ = β_shrunk · k_cpi · (E[print | YES] − E[print | NO]); 95% band from the posterior sd of β and the se of k_cpi.",
    outcome: fomc
      ? { yes: "any rate increase at the meeting", no: "hold or cut, mixed by the reference odds" }
      : { yes: `first print ≥ ${spec.threshold!.toFixed(1)}%`, no: `first print < ${spec.threshold!.toFixed(1)}%` },
    label: "weak impact",
    verdict: "",
    why: "",
    assets: {},
  };

  // ---- the outcome split as a 2-year yield difference between the worlds (bp), with the se of the map
  let splitBp = 0; // (yield in YES world) − (yield in NO world), bp
  let splitSeBp = 0;
  let kTxt = "";
  const rowsAll = fomc ? (d.fomc as FomcRow[]) : (d.cpi as CpiRow[]).filter((r) => !r.excluded);
  if (fomc) {
    const wHold = sides.hold ?? 0, wCut = sides.cut ?? 0;
    const pYes = sides.hike ?? 0;
    const bpNo = wHold + wCut > 0 ? (-25 * wCut) / (wHold + wCut) : 0;
    const expected = pYes * 25 + (1 - pYes) * bpNo;
    const diff = 25 - bpNo;
    out.passThrough = { k: FOMC_PASS_THROUGH, source: "Kuttner (2000), Monetary Policy Surprises and Interest Rates, NY Fed Staff Report 99, Table 3: 2-year yield response to the unanticipated target change" };
    out.surpriseBp = {
      yes: Math.round((25 - expected) * 100) / 100,
      no: Math.round((bpNo - expected) * 100) / 100,
      difference: Math.round(diff * 100) / 100,
      note: "policy surprise of each outcome vs the reference-odds expectation, in bp of the target rate",
    };
    splitBp = FOMC_PASS_THROUGH * diff;
    kTxt = `a hike moves the 2-year yield ${splitBp.toFixed(1)} bp more than the hold/cut mix (Kuttner 0.614 per bp of surprise)`;
  } else {
    const cpiRows = rowsAll as CpiRow[];
    const k = pairs(cpiRows, cpiSurprise, (r) => (r.rates ? r.rates.changeBp : null));
    const fit = ols(k.xs, k.ys, "CPI print minus Kalshi consensus, pp", "r30m", 1e5);
    const thr = spec.threshold!;
    const poly = polymarketDist(ref);
    const kal = kalshiDist(ref);
    const dist = poly ?? kal;
    const reduced: NonNullable<MacroImpact["cpiToRates"]>["reducedForm"] = {};
    let diffPp = 0;
    if (dist) {
      const s = splitOf(dist, thr);
      diffPp = s.eYes - s.eNo;
      const ks = kal && poly ? splitOf(kal, thr) : null;
      out.printSplit = {
        eYes: rr(s.eYes, 4),
        eNo: rr(s.eNo, 4),
        eAll: rr(s.eAll, 4),
        difference: rr(diffPp, 4),
        pYes: rr(s.pYes, 6),
        source: poly ? "Polymarket bucket mids (normalised), the tails lumped at their edge bucket" : "Kalshi 'Above X%' ladder mids (made monotone), the tails lumped at the edge strike",
        buckets: dist.map((b) => ({ print: b.print, p: rr(b.p, 5) })),
        kalshiCheck: ks ? { eYes: rr(ks.eYes, 4), eNo: rr(ks.eNo, 4), difference: rr(ks.eYes - ks.eNo, 4) } : null,
      };
    }
    for (const a of assets) {
      const sym = SYM[a];
      const p = pairs(cpiRows, cpiSurprise, (r) => r.moves[sym]?.r30m);
      const f = ols(p.xs, p.ys, "CPI print minus Kalshi consensus, pp", "r30m", 100);
      reduced[sym] = { beta: f.beta, seRobust: f.seRobust, tRobust: f.tRobust, n: f.n, impliedDelta: rr(f.beta * diffPp, 6) };
    }
    out.cpiToRates = {
      kBpPerPp: rr(fit.beta, 3),
      se: rr(fit.seRobust, 3),
      t: rr(fit.tRobust, 3),
      n: fit.n,
      r2: fit.r2,
      sample: `CPI releases with a Kalshi consensus whose ladder covers the distribution (at most ${CONSENSUS_MAX_TAIL * 100}% of the odds lumped at its edges): ${k.xs.length} of ${cpiRows.length} rows, ${cpiRows.find((r) => cpiSurprise(r) !== null)?.release ?? "?"} onward`,
      surprise: "first print minus the expected print from Kalshi's CPI 'Above X%' ladder (bid/ask mid of the last full hourly bar before trading stopped, about 30 minutes before the release)",
      source: "FRED DGS2 daily change on the release day regressed on the surprise, OLS with White robust se (this dataset)",
      reducedForm: reduced,
    };
    splitBp = fit.beta * diffPp;
    splitSeBp = Math.abs(fit.seRobust * diffPp);
    kTxt = `k = ${fit.beta.toFixed(1)} bp of 2-year yield per pp of CPI surprise (se ${fit.seRobust.toFixed(1)}, n ${fit.n}, from Kalshi consensus), and the worlds differ by ${diffPp.toFixed(2)} pp of print`;
  }

  const reasons: string[] = [];
  const p = fomc ? sides.hike ?? 0 : sides.hot ?? 0;
  for (const a of assets) {
    const sym = SYM[a];
    const s = slopes<any>(rowsAll, sym, (r) => (r.rates ? r.rates.changeBp : null), (r) => r.moves, "2-year Treasury yield change on the day, bp");
    const proxy = fomc
      ? undefined
      : slopes<CpiRow>(
          rowsAll as CpiRow[],
          sym,
          (r) => (r.momFirstPrint === null || r.priorMomFirstPrint === null ? null : r.momFirstPrint - r.priorMomFirstPrint),
          (r) => r.moves,
          "first print minus the previous first print, percentage points",
          100,
        );
    const s30 = s.find((x) => x.window === USED_WINDOW)!;
    const delta = s30.betaShrunk * splitBp;
    // var(β·k·D) ≈ (k·D)²·sd_β² + β²·(se_k·D)²
    const sd = Math.sqrt((splitBp * s30.sdShrunk) ** 2 + (s30.betaShrunk * splitSeBp) ** 2);
    const band: Band = { lo: rr(delta - Z95 * sd, 6), hi: rr(delta + Z95 * sd, 6), level: "95%" };
    const label: "impact" | "weak impact" = s30.significant && !(band.lo < 0 && band.hi > 0) ? "impact" : "weak impact";
    const reason = `30 min slope ${(s30.beta * 1e4).toFixed(1)} bp of return per bp of 2-year yield (robust t ${s30.tRobust.toFixed(2)}, n ${s30.n}), shrunk to ${(s30.betaShrunk * 1e4).toFixed(1)}; Δ = β_shrunk · ${splitBp.toFixed(2)} bp = ${pct(delta)} (95% band ${pct(band.lo)} to ${pct(band.hi)})${label === "weak impact" ? ", not statistically reliable" : ""}`;
    reasons.push(`${sym}: ${reason}`);
    out.assets[a] = {
      asset: sym,
      slopes: s,
      proxy,
      used: true,
      label,
      reason,
      // centred so the two worlds average to spot: m_yes = (1 − p)·Δ, m_no = −p·Δ
      mYes: rr((1 - p) * delta),
      mNo: rr(-p * delta),
      delta: rr(delta),
      deltaBand: band,
    };
  }

  // ---- headline: the first asset
  const head = out.assets[assets[0]];
  const nRows = rowsAll.filter((r: any) => r.rates).length;
  if (head) {
    const s30 = head.slopes.find((x) => x.window === USED_WINDOW)!;
    out.label = head.label;
    const b = head.deltaBand;
    const rel = head.label === "impact" ? "" : ", not statistically reliable";
    if (fomc) {
      // NO (hold or cut) relative to YES (hike): −Δ
      out.verdict = `Model: ${head.asset} ${pct(-head.delta)} in the hold-or-cut world vs a hike (95% band ${pct(-b.hi)} to ${pct(-b.lo)}), from ${s30.n} FOMC days, 30-min slope t ${tFmt(s30.tRobust)}${rel}.`;
    } else {
      const ps = out.printSplit;
      out.verdict = `Model: ${head.asset} ${pct(head.delta)} in the YES world (print ≥ ${spec.threshold!.toFixed(1)}%) vs NO (95% band ${pct(b.lo)} to ${pct(b.hi)}), from ${s30.n} CPI days, 30-min slope t ${tFmt(s30.tRobust)}, k = ${out.cpiToRates!.kBpPerPp.toFixed(1)} bp per pp of CPI surprise (n ${out.cpiToRates!.n}, Kalshi consensus)${ps ? `, worlds ${ps.difference.toFixed(2)} pp apart on the print` : ""}${rel}.`;
    }
  }
  out.why = fomc
    ? `On ${nRows} scheduled FOMC days since 2018, ${kTxt}. Per asset: ${reasons.join("; ")}. The 30-minute window matches resolution and landing; the slope is the shrunk posterior mean, with its 95% band.`
    : `On ${nRows} CPI days since 2018 crypto falls when the 2-year yield jumps; ${kTxt}. Per asset: ${reasons.join("; ")}.`;
  return out;
}
