// Event impact for macro events, from an event study on the rates surprise (data/macro-reactions.json).
//
// Surprise: the change in the 2-year Treasury yield on the announcement day (FRED DGS2, bp). It is the rates
// market's own read of how much hawkish or dovish news the announcement carried relative to what was priced, so it
// is a surprise measure, not the outcome itself. Per asset and window we regress the move from the announcement on
// it by OLS (with White heteroskedasticity-robust standard errors) and shrink the slope toward 0 with a normal prior:
//   r = a + β·Δy2 + e,   β_shrunk = β·τ²/(τ² + se²),   τ = PRIOR_BETA_SD
//
// An asset gets an event impact only if β is significant (|t| ≥ T_MIN with the robust se) in both the 30-minute and
// the 2-hour window (positions land in Reality from 10 minutes after resolution), and only if the event's outcome
// split can be mapped to a rates surprise from public data:
//   FOMC  Δ = β_shrunk(2 h) · k · (s_yes − s_no), s = the policy change in bp of each outcome, k = the 2-year yield's
//         response per bp of unexpected target change (Kuttner 2000, NY Fed Staff Report 99, Table 3: 0.61).
//   CPI   no public history of consensus forecasts is available keyless, so a print cannot be mapped to a rates
//         surprise; the "versus the previous print" proxy is reported, but it is not the consensus and is not used.
// Otherwise the honest output is "no reliable event impact": Δ = 0, so C_yes = C_no = spot.
import data from "./data/macro-reactions.json";
import type { MacroSpec } from "./reference";

/** Prior sd of β, in return per bp of 2-year yield change: a 10 bp surprise moving crypto 1% is one prior sd. */
export const PRIOR_BETA_SD = 0.001;
/** |t| (robust se) needed in both windows before a slope is used. */
export const T_MIN = 2;
/** 2-year Treasury yield response per bp of unexpected Fed funds target change (Kuttner 2000, SR 99, Table 3). */
export const FOMC_PASS_THROUGH = 0.614;
export const WINDOWS = ["r30m", "r2h"] as const;
type Win = (typeof WINDOWS)[number];
const SYM = ["SOL", "BTC", "ETH"] as const;

type Move = { r30m: number | null; r2h: number | null; r24h?: number | null } | null;
type Rates = { changeBp: number } | null | undefined;
type FomcRow = { date: string; decision: "hike" | "hold" | "cut"; bps: number; rates?: Rates; moves: Record<string, Move> };
type CpiRow = { release: string; momFirstPrint: number | null; priorMomFirstPrint: number | null; excluded?: string; rates?: Rates; moves: Record<string, Move> };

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
  significant: boolean;
};

export type MacroImpact = {
  dataset: { file: string; generatedAt: string; ratesFetchedAt?: string; sources: Record<string, unknown>; fixes?: Record<string, string> };
  window: string;
  method: string;
  outcome: { yes: string; no: string };
  /** "impact" if at least one asset has a usable, significant slope; "no reliable event impact" otherwise */
  verdict: "impact" | "no reliable event impact";
  why: string;
  passThrough?: { k: number; source: string };
  surpriseBp?: { yes: number; no: number; difference: number; note: string };
  /** per asset id */
  assets: Record<
    string,
    {
      asset: string;
      slopes: Slope[];
      /** slope against the previous-print proxy (CPI only), reported for transparency, never used */
      proxy?: Slope[];
      used: boolean;
      reason: string;
      mYes: number;
      mNo: number;
      delta: number;
    }
  >;
};

function ols(xs: number[], ys: number[], x: string, window: Win, unit = 1): Slope {
  const n = xs.length;
  const nan = { x, window, n, beta: 0, se: 0, t: 0, seRobust: 0, tRobust: 0, r2: 0, betaShrunk: 0, significant: false };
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
  const tRobust = seRobust > 0 ? beta / seRobust : 0;
  const r = (v: number, d = 8) => Math.round(v * 10 ** d) / 10 ** d;
  return {
    x,
    window,
    n,
    beta: r(beta),
    se: r(se),
    t: r(se > 0 ? beta / se : 0, 3),
    seRobust: r(seRobust),
    tRobust: r(tRobust, 3),
    r2: r(1 - sse / sst, 4),
    betaShrunk: r(betaShrunk),
    significant: Math.abs(tRobust) >= T_MIN,
  };
}

function slopes<T>(rows: T[], sym: string, x: (r: T) => number | null, moves: (r: T) => Record<string, Move>, label: string, unit = 1): Slope[] {
  return WINDOWS.map((w) => {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const r of rows) {
      const xv = x(r);
      const mv = moves(r)[sym];
      const y = mv ? mv[w] : null;
      if (xv === null || !Number.isFinite(xv) || y === null || y === undefined) continue;
      xs.push(xv);
      ys.push(y);
    }
    return ols(xs, ys, label, w, unit);
  });
}

/**
 * Expected move of each asset in the YES and NO worlds. `sides` are the reference odds of each outcome bucket
 * (for the Fed: hike / hold / cut), used to mix the NO outcomes.
 */
export function macroImpact(spec: MacroSpec, assets: number[], sides: Record<string, number>): MacroImpact {
  const d = data as any;
  const fomc = spec.kind === "fomc";
  const out: MacroImpact = {
    dataset: { file: "keeper/src/model/data/macro-reactions.json", generatedAt: d.generatedAt, ratesFetchedAt: d.ratesFetchedAt, sources: d.sources, fixes: d.method?.fixes },
    window: "announcement to +30 min and +2 h (Binance 5m bars)",
    method:
      "Event study on the rates surprise: each asset's move after the announcement regressed on the 2-year Treasury yield's change that day (FRED DGS2, bp), OLS with White robust standard errors, slope shrunk toward 0 (prior sd 0.1% per bp). A slope is used only if |t| ≥ 2 in both windows and the outcome split maps to a rates surprise.",
    outcome: fomc
      ? { yes: "any rate increase at the meeting", no: "hold or cut, mixed by the reference odds" }
      : { yes: `first print ≥ ${spec.threshold!.toFixed(1)}%`, no: `first print < ${spec.threshold!.toFixed(1)}%` },
    verdict: "no reliable event impact",
    why: "",
    assets: {},
  };
  let surpriseDiff: number | null = null;
  if (fomc) {
    const wHold = sides.hold ?? 0, wCut = sides.cut ?? 0;
    const pYes = sides.hike ?? 0;
    const bpNo = wHold + wCut > 0 ? (-25 * wCut) / (wHold + wCut) : 0;
    const expected = pYes * 25 + (1 - pYes) * bpNo;
    surpriseDiff = 25 - bpNo;
    out.passThrough = { k: FOMC_PASS_THROUGH, source: "Kuttner (2000), Monetary Policy Surprises and Interest Rates, NY Fed Staff Report 99, Table 3: 2-year yield response to the unanticipated target change" };
    out.surpriseBp = {
      yes: Math.round((25 - expected) * 100) / 100,
      no: Math.round((bpNo - expected) * 100) / 100,
      difference: Math.round(surpriseDiff * 100) / 100,
      note: "policy surprise of each outcome vs the reference-odds expectation, in bp of the target rate",
    };
  }
  const rows = fomc ? (d.fomc as FomcRow[]) : (d.cpi as CpiRow[]).filter((r) => !r.excluded);
  const reasons: string[] = [];
  const tList: string[] = [];
  const proxyList: string[] = [];
  for (const a of assets) {
    const sym = SYM[a];
    const s = slopes<any>(rows, sym, (r) => (r.rates ? r.rates.changeBp : null), (r) => r.moves, "2-year Treasury yield change on the day, bp");
    const proxy = fomc
      ? undefined
      : slopes<CpiRow>(
          rows as CpiRow[],
          sym,
          (r) => (r.momFirstPrint === null || r.priorMomFirstPrint === null ? null : r.momFirstPrint - r.priorMomFirstPrint),
          (r) => r.moves,
          "first print minus the previous first print, percentage points",
          100,
        );
    const sig = s.every((x) => x.significant);
    const s2h = s.find((x) => x.window === "r2h")!;
    let delta = 0;
    let used = false;
    let reason: string;
    const tTxt = s.map((x) => `${x.window === "r30m" ? "30 min" : "2 h"} t ${x.tRobust.toFixed(2)}`).join(", ");
    if (!sig) reason = `slope not significant (${tTxt}, n ${s2h.n})`;
    else if (!fomc) reason = `slope significant (${tTxt}), but a CPI print cannot be mapped to a rates surprise without a consensus history, so it is not used`;
    else {
      used = true;
      delta = s2h.betaShrunk * FOMC_PASS_THROUGH * surpriseDiff!;
      reason = `slope significant (${tTxt}); Δ = β_shrunk · ${FOMC_PASS_THROUGH} · ${surpriseDiff!.toFixed(1)} bp`;
    }
    reasons.push(`${sym}: ${reason}`);
    tList.push(`${sym} ${tTxt}`);
    if (proxy) proxyList.push(`${sym} ${proxy.map((x) => `${x.window === "r30m" ? "30 min" : "2 h"} t ${x.tRobust.toFixed(2)}`).join(", ")}`);
    const p = fomc ? sides.hike ?? 0 : sides.hot ?? 0;
    out.assets[a] = {
      asset: sym,
      slopes: s,
      proxy,
      used,
      reason,
      // centred so the two worlds average to spot: m_yes = (1 − p)·Δ, m_no = −p·Δ
      mYes: (1 - p) * delta,
      mNo: -p * delta,
      delta,
    };
  }
  const anyUsed = Object.values(out.assets).some((x) => x.used);
  out.verdict = anyUsed ? "impact" : "no reliable event impact";
  const nRows = rows.filter((r: any) => r.rates).length;
  out.why = anyUsed
    ? `Impact only where the slope is significant in both windows. ${reasons.join("; ")}.`
    : fomc
      ? `On ${nRows} scheduled FOMC days since 2018, crypto's move after the statement is not reliably related to the rates surprise in both windows (${reasons.join("; ")}). So the model prices no event impact: both worlds at spot.`
      : `On ${nRows} CPI days since 2018 crypto falls when the 2-year yield jumps (${tList.join("; ")}; robust t). But turning "print ≥ ${spec.threshold!.toFixed(1)}%" into a rates surprise needs the consensus forecast, which has no free public history, and the print-minus-previous-print proxy is not the consensus (${proxyList.join("; ")}). So the model prices no event impact: both worlds at spot.`;
  return out;
}
