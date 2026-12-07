// Fair-value engine: one model per event, every number sourced.
//
// Oracle events ("X ≥ K at T"): p_fair = lognormal digital on the Pyth spot the program reads, with realised vol
//   from Binance klines; branch prices C_yes = E[X_T | cond], C_no = E[X_T | not cond] from the bivariate lognormal
//   with realised correlation (math.ts). Impact = C_yes − C_no.
// Macro events (Fed, CPI): p_fair = reference odds from Kalshi and Polymarket (reference.ts); Δ = m_yes − m_no from an
//   event study on the rates surprise (macroModel.ts: the 30-minute β per bp of the 2-year yield's move, shrunk, times
//   the outcome split as a rates surprise), published with a 95% band and a plain-English verdict. Branch prices are centred
//   so they average to spot: C_yes = S·(1 + (1 − p)·Δ), C_no = S·(1 − p·Δ).
// The bots quote toward these targets (bots.ts); every output is written to Firestore iff_model/{eventId}.
import { KIND, STATUS } from "../../../sdk/src/pda";
import { decodeText, EventAccount } from "../../../sdk/src/client";
import { poolPrice, swapCutoff } from "../../../sdk/src/pmamm";
import { conditional, digital, YEAR_S } from "./math";
import { volFor, VolWindow } from "./marketData";
import { macroSpec, referenceOdds, Reference } from "./reference";
import { macroImpact, MacroImpact } from "./macroModel";

export const SYM = ["SOL", "BTC", "ETH"] as const;
/** The pool is quoted inside [P_MIN, P_MAX] (the program's own p0 bounds). */
export const P_MIN = 0.01;
export const P_MAX = 0.99;
/** Perp-implied odds are reported only when both worlds carry this much skew notional and the premia differ by this much. */
export const PERP_MIN_SKEW_USD = 250;
export const PERP_MIN_SPREAD = 0.0015;
/** ... and only when the model's own impact (C_yes − C_no)/S is at least this large. */
export const PERP_MIN_MODEL_IMPACT = 0.0025;

export type MarketOut = {
  m: number;
  asset: string;
  spot: number;
  /** model branch prices and premia (C/S − 1) */
  cYes: number;
  cNo: number;
  impactUsd: number;
  impactPct: number;
  piYes: number;
  piNo: number;
  /** inputs for this market */
  rho: number | null;
  vol: number | null;
  expectedMove?: { yes: number; no: number; delta: number };
  /** macro: 95% band of the model's branch prices and impact (from the event study's posterior and the rates map) */
  band?: { level: "95%"; impactPct: [number, number]; impactUsd: [number, number]; cYes: [number, number]; cNo: [number, number]; label: "impact" | "weak impact" };
  /** what the bots aim for: skew per world in asset units (6dp), premia after the cap */
  targetSkew: [number, number];
  targetPremium: [number, number];
  /** live state of the branch book */
  premium: [number, number];
  skewUsd: [number, number];
  pPerp: number | null;
  /** live premium minus model target premium, bp, per world, and the larger of the two (absolute) */
  traded_vs_model: { yes_bp: number; no_bp: number; max_bp: number };
};

export type ModelDoc = {
  eventId: number;
  question: string;
  kind: "oracle" | "macro";
  model: string;
  status: "open" | "closed" | "resolved";
  updatedAt: number;
  /** false once the odds pool stops taking swaps (close_ts, or the oracle-event cut-off): its price is then frozen */
  swaps_open: boolean;
  swap_close_ts: number;
  /** model probability of YES (p_fair), the number to show as the live odds once swaps are closed */
  p_model: number;
  /** headline odds for apps: the pool while swaps are open, the model after */
  p_headline: { value: number; source: "pool" | "model"; note: string };
  pool_closed?: { at: number; p: number } | null;
  inputs: {
    spot: Record<string, number>;
    spotSource: string;
    timeLeftS: number;
    resolveTs: number;
    condition?: { asset: string; cmp: ">=" | "<"; threshold: number; d2: number; sigmaSqrtT: number };
    vol?: { window: string; blended?: string; interval: string; lookbackH: number; n: number; annualised: Record<string, number>; components?: Record<string, unknown>; blend?: unknown; corrWindow?: string; corr: Record<string, number>; source: string; fetchedAt: number };
    reference?: Reference;
    historical?: MacroImpact;
  };
  outputs: { pFair: number; markets: MarketOut[]; headline: { asset: string; impactUsd: number; impactPct: number } | null };
  /** macro: plain-English reading of the model's impact with its band, for apps to show as is */
  verdict?: string;
  verdictLabel?: "impact" | "weak impact";
  target: { pPool: number; note: string };
  live: { pAmm: number; gapPts: number; pPerp: number | null; pPerpNote: string };
};

const n6 = (v: any) => Number(v.toString()) / 1e6;
const r = (v: number, d = 6) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : v);

function liveMarket(e: EventAccount, m: number, spot: number) {
  const mk = e.markets[m];
  const ss = Number(mk.skewScale.toString());
  const sk = [Number(mk.worlds[0].skew.toString()), Number(mk.worlds[1].skew.toString())];
  const prem: [number, number] = [sk[0] / ss, sk[1] / ss];
  const skewUsd: [number, number] = [Math.abs(sk[0]) / 1e6 * spot, Math.abs(sk[1]) / 1e6 * spot];
  let pPerp: number | null = null;
  const thick = skewUsd[0] >= PERP_MIN_SKEW_USD && skewUsd[1] >= PERP_MIN_SKEW_USD;
  if (thick && prem[0] > 0 !== prem[1] > 0 && Math.abs(prem[0] - prem[1]) >= PERP_MIN_SPREAD) pPerp = -prem[1] / (prem[0] - prem[1]);
  return { ss, prem, skewUsd, pPerp };
}

/** Builds the model for one event. `prices` are the program's oracle prices (6dp) by asset id. */
export async function modelFor(id: number, e: EventAccount, prices: Map<number, bigint>, maxPremiumBps: number, swapCutoffMin = 0): Promise<ModelDoc | null> {
  if (e.kind === KIND.REALITY) return null;
  const now = Math.floor(Date.now() / 1000);
  const resolveTs = Number(e.resolveTs.toString());
  const closeTs = Number(e.closeTs.toString());
  const tauS = Math.max(1, resolveTs - now);
  const tau = tauS / YEAR_S;
  const assets = Array.from({ length: e.nMarkets }, (_, m) => e.markets[m].assetId as number);
  const spot: Record<string, number> = {};
  for (const a of new Set([...assets, ...(e.kind === KIND.ORACLE ? [e.condAsset] : [])])) spot[SYM[a]] = n6(prices.get(a) ?? 0n);
  if (Object.values(spot).some((v) => !(v > 0))) return null;
  const pAmm = poolPrice(e as any);
  const cap = Math.max(0, maxPremiumBps / 1e4 - 0.005);
  const status = e.status !== STATUS.OPEN ? "resolved" : now >= closeTs ? "closed" : "open";

  let pFair: number;
  let kind: ModelDoc["kind"];
  let model: string;
  const inputs: ModelDoc["inputs"] = { spot, spotSource: "Pyth price feeds as stored in the program's Oracle accounts (the price the program settles on)", timeLeftS: tauS, resolveTs };
  const mult: { yes: number; no: number; rho: number | null; vol: number | null; move?: MarketOut["expectedMove"]; band?: { lo: number; hi: number; label: "impact" | "weak impact" } }[] = [];
  let verdict: string | undefined;
  let verdictLabel: ModelDoc["verdictLabel"];

  if (e.kind === KIND.ORACLE) {
    kind = "oracle";
    model = "lognormal digital + bivariate lognormal conditional expectations (zero drift)";
    const vw: VolWindow = await volFor(tauS);
    const c = e.condAsset as number;
    const cmp = (e.condCmp as number) === 1 ? 1 : 0;
    const K = n6(e.condThreshold);
    const dg = digital(spot[SYM[c]], K, vw.vol[c], tau, cmp);
    pFair = dg.p;
    inputs.condition = { asset: SYM[c], cmp: cmp === 0 ? ">=" : "<", threshold: K, d2: r(dg.d2, 4), sigmaSqrtT: r(dg.sigmaSqrtT, 6) };
    inputs.vol = {
      window: vw.interval === "1m" ? "last 6 hours of 1-minute bars" : vw.interval === "5m" ? "last 24 hours of 5-minute bars" : "last 7 days of 1-hour bars", blended: "variance blend of that window with 30-day realised vol and Deribit DVOL implied vol (see components)",
      interval: vw.interval,
      lookbackH: vw.lookbackS / 3600,
      n: vw.n,
      annualised: Object.fromEntries(SYM.map((s, i) => [s, r(vw.vol[i], 4)])),
      components: Object.fromEntries(SYM.map((s, i) => [s, vw.parts[i]])),
      blend: vw.blend,
      corrWindow: vw.corrWindow,
      corr: { "SOL-BTC": r(vw.corr[0][1], 4), "SOL-ETH": r(vw.corr[0][2], 4), "BTC-ETH": r(vw.corr[1][2], 4) },
      source: vw.url,
      fetchedAt: vw.fetchedAt,
    };
    for (const a of assets) {
      const same = a === c;
      const rho = same ? 1 : vw.corr[c][a];
      const cx = conditional(dg, cmp, rho, vw.vol[a], tau);
      mult.push({ yes: cx.yes, no: cx.no, rho: r(rho, 4), vol: r(vw.vol[a], 4) });
    }
  } else {
    const spec = macroSpec(decodeText(e.question), resolveTs);
    if (!spec) return null;
    const ref = await referenceOdds(spec);
    if (!ref) return null;
    kind = "macro";
    model = "reference odds (Kalshi, Polymarket) + event study of crypto moves on the rates surprise (2-year yield), centred on spot";
    pFair = ref.pYes;
    inputs.reference = ref;
    const hist = macroImpact(spec, assets, ref.sides, ref);
    verdict = hist.verdict;
    verdictLabel = hist.label;
    inputs.historical = hist;
    for (const a of assets) {
      const h = hist.assets[a];
      const d = h?.delta ?? 0;
      const b = h?.deltaBand;
      mult.push({ yes: 1 + (1 - pFair) * d, no: 1 - pFair * d, rho: null, vol: null, move: { yes: r((1 - pFair) * d), no: r(-pFair * d), delta: r(d) }, band: b && { lo: b.lo, hi: b.hi, label: h.label } });
    }
  }

  const markets: MarketOut[] = assets.map((a, m) => {
    const S = spot[SYM[a]];
    const lv = liveMarket(e, m, S);
    const piYes = mult[m].yes - 1;
    const piNo = mult[m].no - 1;
    const tp: [number, number] = [Math.max(-cap, Math.min(cap, piYes)), Math.max(-cap, Math.min(cap, piNo))];
    return {
      m,
      asset: SYM[a],
      spot: r(S),
      cYes: r(S * mult[m].yes),
      cNo: r(S * mult[m].no),
      impactUsd: r(S * (mult[m].yes - mult[m].no)),
      impactPct: r((mult[m].yes - mult[m].no) * 100, 4),
      piYes: r(piYes, 8),
      piNo: r(piNo, 8),
      rho: mult[m].rho,
      vol: mult[m].vol,
      expectedMove: mult[m].move,
      band: (() => {
        const b = mult[m].band;
        if (!b) return undefined;
        // C_yes = S·(1 + (1 − p)·Δ), C_no = S·(1 − p·Δ): monotone in Δ, so the band maps through at its ends
        const pr = (x: number): [number, number] => [r(Math.min(x * b.lo, x * b.hi)), r(Math.max(x * b.lo, x * b.hi))];
        const yes = pr(S * (1 - pFair)), no = pr(-S * pFair);
        return { level: "95%" as const, impactPct: [r(b.lo * 100, 4), r(b.hi * 100, 4)] as [number, number], impactUsd: pr(S), cYes: [r(S + yes[0]), r(S + yes[1])] as [number, number], cNo: [r(S + no[0]), r(S + no[1])] as [number, number], label: b.label };
      })(),
      targetSkew: [Math.round(tp[0] * lv.ss), Math.round(tp[1] * lv.ss)],
      targetPremium: [r(tp[0], 8), r(tp[1], 8)],
      premium: [r(lv.prem[0], 8), r(lv.prem[1], 8)],
      skewUsd: [r(lv.skewUsd[0], 2), r(lv.skewUsd[1], 2)],
      // perp-implied odds only mean something when the model itself has an impact and the book agrees with its sign
      pPerp: lv.pPerp === null || Math.abs(piYes - piNo) < PERP_MIN_MODEL_IMPACT || Math.sign(lv.prem[0] - lv.prem[1]) !== Math.sign(piYes - piNo) ? null : r(lv.pPerp, 4),
      traded_vs_model: (() => {
        const y = (lv.prem[0] - tp[0]) * 1e4, n = (lv.prem[1] - tp[1]) * 1e4;
        return { yes_bp: r(y, 1), no_bp: r(n, 1), max_bp: r(Math.max(Math.abs(y), Math.abs(n)), 1) };
      })(),
    };
  });
  const cut = swapCutoff(e as any, swapCutoffMin);
  const swapsOpen = status === "open" && now < cut;
  const pPool = Math.min(P_MAX, Math.max(P_MIN, pFair));
  const head = markets[0] ?? null;
  return {
    eventId: id,
    question: decodeText(e.question),
    kind,
    model,
    status,
    updatedAt: now,
    swaps_open: swapsOpen,
    swap_close_ts: cut,
    p_model: r(pFair, 6),
    p_headline: swapsOpen
      ? { value: r(pAmm, 6), source: "pool", note: "odds pool price; swaps are open" }
      : { value: r(pFair, 6), source: "model", note: `odds pool closed at ${(pAmm * 100).toFixed(1)}% when swaps stopped at ${new Date(Math.min(cut, closeTs) * 1000).toISOString().slice(11, 19)} UTC; showing the model` },
    /** when the odds pool stopped taking swaps (the swap cut-off, unix s) and its frozen price; null while open */
    pool_closed: swapsOpen ? null : { at: Math.min(cut, closeTs), p: r(pAmm, 6) },
    inputs,
    outputs: { pFair: r(pFair, 6), markets, headline: head && { asset: head.asset, impactUsd: head.impactUsd, impactPct: head.impactPct } },
    ...(verdict ? { verdict, verdictLabel } : {}),
    target: {
      pPool: r(pPool, 6),
      note: "Bots trade the pool toward pPool (p_fair inside the program's 1%–99% band) and each branch toward targetPremium (capped below the program's premium cap), with noise and inventory limits.",
    },
    live: {
      pAmm: r(pAmm, 6),
      gapPts: r((pAmm - pFair) * 100, 3),
      pPerp: head?.pPerp ?? null,
      pPerpNote: `Perp-implied odds are null unless both worlds carry at least $${PERP_MIN_SKEW_USD} of skew, the premia have opposite signs and differ by at least ${PERP_MIN_SPREAD * 100}%, and the model's impact is at least ${PERP_MIN_MODEL_IMPACT * 100}% with the same sign.`,
    },
  };
}
