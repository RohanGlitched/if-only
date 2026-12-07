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
  const m = j && typeof j === "object" && "model" in (j as object) ? (j as { model: unknown }).model : j;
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
export function impactPair(traded: { impact: number; impactPct: number } | null | undefined, m: ModelLite | null, mIdx = 0): ImpactPair {
  const t = traded && Math.abs(traded.impactPct) >= 0.0005 ? { usd: traded.impact, pct: traded.impactPct } : null;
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
