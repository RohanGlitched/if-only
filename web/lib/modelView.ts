/**
 * Pure readers of the house market makers' published model (/api/indexer/model?event=ID) for landing, events and
 * API copy. No React. The full doc shape is in web/INDEXER-CONTRACT.md; only the fields used here are typed.
 */

export interface ModelVenueVolume {
  venue: string;
  page: string;
  api?: string;
  unit: string;
  volume: number | null;
  volume24h: number | null;
  openInterest: number | null;
  scope: string;
}

export interface ModelLite {
  eventId: number;
  question?: string;
  kind: string;
  updatedAt: number;
  inputs: {
    spot: Record<string, number>;
    timeLeftS?: number;
    condition?: { asset: string; cmp: string; threshold: number; d2: number; sigmaSqrtT: number };
    reference?: {
      pYes: number;
      venues?: { venue: string; page?: string; question?: string; pYes: number; fetchedAt?: number; volume?: ModelVenueVolume }[];
      volume?: { venues: ModelVenueVolume[]; volume24hUsd: number | null; volumeUsd: number | null; note: string };
    };
  };
  outputs: {
    pFair: number;
    markets: { m: number; asset: string; spot: number; cYes: number; cNo: number; impactUsd: number; pPerp?: number | null }[];
    /** E[condition asset | YES] and E[... | NO], when the model publishes them */
    condExpect?: { yes: number; no: number };
  };
}

/** Unwrap `{ model }` or a bare doc; null if it is not a model doc. */
export function asModel(j: unknown): ModelLite | null {
  // the doc itself has a string field "model" (the model's name), so unwrap only an object
  const inner = j && typeof j === "object" ? (j as { model?: unknown }).model : undefined;
  const m = inner && typeof inner === "object" ? inner : j;
  return m && typeof m === "object" && "outputs" in (m as object) && "inputs" in (m as object) ? (m as ModelLite) : null;
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26 on erf, |error| < 1.5e-7). */
export function normCdf(x: number): number {
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/**
 * What each world implies for the condition asset itself under the model's zero-drift lognormal:
 * E[X | X ≥ K] = X0·Φ(d2 + σ√τ)/Φ(d2) and E[X | X < K] = X0·Φ(−d2 − σ√τ)/Φ(−d2).
 * For a "below" condition, YES is the lower tail. Uses the model's own figures when it publishes them.
 */
export function conditionExpectations(m: ModelLite | null): { asset: string; threshold: number; spot: number; yes: number; no: number } | null {
  const c = m?.inputs.condition;
  if (!m || !c) return null;
  const spot = m.inputs.spot[c.asset];
  if (!(spot > 0) || !(c.sigmaSqrtT > 0)) return null;
  if (m.outputs.condExpect) return { asset: c.asset, threshold: c.threshold, spot, ...m.outputs.condExpect };
  const up = (spot * normCdf(c.d2 + c.sigmaSqrtT)) / Math.max(1e-12, normCdf(c.d2));
  const dn = (spot * normCdf(-c.d2 - c.sigmaSqrtT)) / Math.max(1e-12, normCdf(-c.d2));
  const gte = c.cmp === ">=" || c.cmp === "gte";
  return { asset: c.asset, threshold: c.threshold, spot, yes: gte ? up : dn, no: gte ? dn : up };
}

/** Perp-implied odds are shown only within this many points of the pool's odds; further apart the book has not caught up. */
export const PERP_ODDS_MAX_GAP = 0.15;

/** Show "odds from perps" only when the gap is known and within 15 points. */
export function showPerpOdds(gap: number | null | undefined): boolean {
  return gap !== null && gap !== undefined && Number.isFinite(gap) && Math.abs(gap) <= PERP_ODDS_MAX_GAP;
}

export interface ImpactPair {
  /** the YES-world price minus the NO-world price on chain, as traded; null when the worlds price it the same */
  traded: { usd: number; pct: number } | null;
  /** the same from the published model */
  model: { usd: number; pct: number } | null;
  /** same sign and within about a third (or both tiny) */
  agree: boolean;
}

/** Model impact next to traded impact for one market, so a page can show both, labelled. */
export function impactPair(
  traded: { impact: number; impactPct: number; worlds?: readonly [{ premium: number }, { premium: number }] } | null | undefined,
  m: ModelLite | null,
  mIdx = 0,
): ImpactPair {
  // the API's rule: no traded impact unless both worlds carry a traded price of their own
  const both = !traded?.worlds || (traded.worlds[0].premium !== 0 && traded.worlds[1].premium !== 0);
  const t = traded && both && Math.abs(traded.impactPct) >= 0.0005 ? { usd: traded.impact, pct: traded.impactPct } : null;
  const mk = m?.outputs.markets.find((x) => x.m === mIdx);
  const model = mk && mk.spot > 0 ? { usd: mk.impactUsd, pct: mk.impactUsd / mk.spot } : null;
  let agree = true;
  if (model) {
    const tp = t?.pct ?? 0;
    const small = Math.abs(model.pct) < 0.0015 && Math.abs(tp) < 0.0015;
    agree = small || (Math.sign(tp) === Math.sign(model.pct) && Math.abs(tp - model.pct) <= Math.max(0.35 * Math.abs(model.pct), 0.0015));
  }
  return { traded: t, model, agree };
}

export interface VenueDemand {
  venue: string;
  page: string;
  /** venue odds of YES for the matched market */
  pYes: number | null;
  volume: number | null;
  volume24h: number | null;
  openInterest: number | null;
  unit: string;
  scope: string;
}

/** Live demand for the same question on Kalshi and Polymarket, from the model's reference inputs. Empty when none. */
export function referenceDemand(m: ModelLite | null): VenueDemand[] {
  const ref = m?.inputs.reference;
  if (!ref) return [];
  const byVenue = new Map<string, VenueDemand>();
  for (const v of ref.venues ?? []) {
    const vol = v.volume;
    byVenue.set(v.venue, {
      venue: v.venue,
      page: vol?.page ?? v.page ?? "",
      pYes: Number.isFinite(v.pYes) ? v.pYes : null,
      volume: vol?.volume ?? null,
      volume24h: vol?.volume24h ?? null,
      openInterest: vol?.openInterest ?? null,
      unit: vol?.unit ?? "USD",
      scope: vol?.scope ?? "",
    });
  }
  for (const vol of ref.volume?.venues ?? []) {
    const cur = byVenue.get(vol.venue);
    byVenue.set(vol.venue, {
      venue: vol.venue,
      page: vol.page || cur?.page || "",
      pYes: cur?.pYes ?? null,
      volume: vol.volume,
      volume24h: vol.volume24h,
      openInterest: vol.openInterest,
      unit: vol.unit,
      scope: vol.scope,
    });
  }
  return [...byVenue.values()].filter((v) => v.page);
}

/** The macro event study, as the keeper publishes it under inputs.historical. Old and new docs both read here. */
interface HistoricalLite {
  verdict?: string;
  why?: string;
  label?: "impact" | "weak impact";
  assets?: Record<
    string,
    {
      asset: string;
      label?: "impact" | "weak impact";
      delta?: number;
      deltaBand?: { lo: number; hi: number; level?: string };
      slopes?: { window: string; n: number; tRobust: number; significant?: boolean }[];
    }
  >;
}

export interface MacroVerdict {
  /** for a card value: "SOL +0.12% YES vs NO (95% band −0.3% to +0.5%)" or "No measurable impact" */
  short: string;
  /** the same without the asset name, for a cell already labelled with it */
  value: string;
  /** one line under it: "70 FOMC days since 2018 · 30-min t −0.35" */
  basis: string;
  /** the full sentence for a dialog or tooltip */
  long: string;
  /** the model found a statistically reliable impact */
  reliable: boolean;
}

const sPct = (f: number, d = 2) => `${f > 0 ? "+" : f < 0 ? "−" : ""}${Math.abs(f * 100).toFixed(d)}%`;
const tTxt = (t: number) => `${t < 0 ? "−" : ""}${Math.abs(t).toFixed(2)}`;

/**
 * The published event-study verdict for a macro event, in words, from /api/indexer/model?event=ID. Null for price
 * events and for docs without the study. Never invents a number: every figure is read from the doc.
 */
export function macroVerdict(model: unknown, asset?: string): MacroVerdict | null {
  const m = asModel(model) as (ModelLite & { inputs: { historical?: HistoricalLite } }) | null;
  const h = m?.kind === "macro" ? m.inputs.historical : undefined;
  if (!m || !h) return null;
  const list = Object.values(h.assets ?? {});
  const a = (asset ? list.find((x) => x.asset === asset) : undefined) ?? list[0];
  const fomc = /\bFed\b|FOMC/i.test(m.question ?? "") || /FOMC/.test(h.why ?? "");
  const days = (h.why ?? "").match(/On (\d+) (scheduled FOMC|CPI) days since (\d{4})/);
  const s30 = a?.slopes?.find((s) => s.window === "r30m");
  const s2h = a?.slopes?.find((s) => s.window === "r2h");
  const n = s30 ? `${s30.n} ${fomc ? "FOMC" : "CPI"} days${days ? ` since ${days[3]}` : ""}` : days ? `${days[1]} ${fomc ? "FOMC" : "CPI"} days since ${days[3]}` : "";
  const ts = s30 ? `30-min t ${tTxt(s30.tRobust)}${a?.deltaBand || !s2h ? "" : `, 2-h t ${tTxt(s2h.tRobust)}`}` : "";
  const basis = [a?.asset, n, ts].filter(Boolean).join(" · ");
  const long = h.verdict && h.verdict.startsWith("Model:") ? `${h.verdict}${h.why ? ` ${h.why}` : ""}` : (h.why ?? h.verdict ?? "");
  if (a && a.deltaBand && typeof a.delta === "number") {
    const reliable = (a.label ?? h.label) === "impact";
    const value = `${sPct(a.delta)} YES vs NO (95% band ${sPct(a.deltaBand.lo, 1)} to ${sPct(a.deltaBand.hi, 1)})${reliable ? "" : ", low confidence"}`;
    return { short: `${a.asset} ${value}`, value, basis, long, reliable };
  }
  return { short: "No measurable impact", value: "No measurable impact", basis, long, reliable: false };
}
