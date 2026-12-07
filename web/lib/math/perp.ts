/**
 * Branch perp math from PROGRAM-SPEC.md, in human units (dollars, whole asset units).
 * mark = S * (1 + skew / skewScale); fill for size q = S * (1 + (2*skew + q) / (2*skewScale)).
 */

export const TAKER_FEE_BPS = 6;
export const SWAP_FEE_BPS = 30;
export const LAND_FEE_BPS = 2;
export const IM_BPS = 1000; // 10x before landing
export const MM_BPS = 500;
export const MAX_PREMIUM_BPS = 1500;
export const FEE_SPLIT = { vault: 0.7, protocol: 0.2, creator: 0.1 } as const;

export function premium(skew: number, skewScale: number): number {
  return skewScale > 0 ? skew / skewScale : 0;
}

export function mark(spot: number, skew: number, skewScale: number): number {
  return spot * (1 + premium(skew, skewScale));
}

export function fillPrice(spot: number, skew: number, skewScale: number, q: number): number {
  return spot * (1 + (2 * skew + q) / (2 * skewScale));
}

/** True if a trade would push |skew| past the premium cap. */
export function breaksPremiumCap(skew: number, skewScale: number, q: number, maxBps = MAX_PREMIUM_BPS): boolean {
  return Math.abs(skew + q) / skewScale > maxBps / 10_000;
}

/** Implied P(YES) from the branch premiums. Valid only when the signs differ. */
export function impliedFromPremiums(piYes: number, piNo: number): number | null {
  if (piYes === piNo) return null;
  if (Math.sign(piYes) === Math.sign(piNo) && piYes !== 0 && piNo !== 0) return null;
  const p = -piNo / (piYes - piNo);
  return p > 0 && p < 1 ? p : null;
}

/** Same thing written with marks: p = (S - C_no) / (C_yes - C_no). */
/** Below this spread between the world prices (as a fraction of spot), perp odds are not meaningful. */
export const MIN_IMPLIED_SPREAD = 0.0005;

/** Below this premium (fraction of spot) a world counts as not priced yet. */
export const MIN_WORLD_PREMIUM = 0.0002;

/**
 * Perp-implied P(YES), or null ("thin, not priced yet") unless both worlds carry a meaningful premium
 * of opposite sign and the result is strictly inside (0, 1). Matches sdk/src/perp.ts.
 */
export function impliedFromMarks(spot: number, cYes: number, cNo: number): number | null {
  if (cYes === cNo || spot <= 0) return null;
  if (Math.abs(cYes - cNo) / spot < MIN_IMPLIED_SPREAD) return null;
  const piYes = cYes / spot - 1;
  const piNo = cNo / spot - 1;
  if (Math.abs(piYes) < MIN_WORLD_PREMIUM || Math.abs(piNo) < MIN_WORLD_PREMIUM) return null;
  if (Math.sign(piYes) === Math.sign(piNo)) return null;
  const p = (spot - cNo) / (cYes - cNo);
  return p > 0 && p < 1 ? p : null;
}

export interface TradePreview {
  fill: number;
  notional: number;
  fee: number;
  margin: number;
  /** price at which equity falls to maintenance, null when no risk */
  liqPrice: number | null;
}

/**
 * Preview opening a position of `size` (signed, asset units) with `collateral` dollars of world margin.
 * Liquidation when bal + size*(P - entry) = |size| * P * mm  (mark approximated by price P).
 */
export function previewTrade(
  spot: number,
  skew: number,
  skewScale: number,
  size: number,
  collateral: number,
  mmBps = MM_BPS,
): TradePreview {
  const fill = fillPrice(spot, skew, skewScale, size);
  const notional = Math.abs(size) * fill;
  const fee = (notional * TAKER_FEE_BPS) / 10_000;
  const bal = collateral - fee;
  const mm = mmBps / 10_000;
  let liq: number | null = null;
  // v2 liquidates at the oracle price with the closing impact: equityOracle < |s|·P·(mm + |s|/(2·ss))
  const k = mm + Math.abs(size) / (2 * skewScale);
  if (size > 0) {
    // bal + s(P - e) = s P k  =>  P = (s e - bal) / (s (1 - k))
    const p = k < 1 ? (size * fill - bal) / (size * (1 - k)) : null;
    liq = p && p > 0 ? p : null;
  } else if (size < 0) {
    const s = -size;
    // bal - s(P - e) = s P k  => P = (bal + s e) / (s (1 + k))
    liq = (bal + s * fill) / (s * (1 + k));
  }
  return { fill, notional, fee, margin: notional / (10_000 / IM_BPS), liqPrice: liq };
}

/** P&L of a signed position at a price. */
export function pnlAt(size: number, entry: number, price: number): number {
  return size * (price - entry);
}

/** Price a position of `size` closes at: the fill of −size against the current skew (program v2 values equity at it). */
export function exitPrice(spot: number, skew: number, skewScale: number, size: number): number {
  return fillPrice(spot, skew, skewScale, -size);
}

export const DEFAULT_LIQ_EMA_SECS = 600;

/**
 * v4: the time-weighted skew the program uses for liquidation if the market is touched at `now`: the stored premium
 * EMA advanced to `now` toward the current skew (perp.rs update_ema + ema_skew), in asset units. Without a stored EMA
 * (before v4, or not started) it is the current skew.
 */
export function emaSkewAt(emaPrem: number | undefined, emaTs: number | undefined, skew: number, skewScale: number, now: number, tauSecs = DEFAULT_LIQ_EMA_SECS): number {
  if (emaPrem === undefined || !emaTs || !(skewScale > 0)) return skew;
  let ema = emaPrem;
  const t = Math.floor(now);
  if (t > emaTs) {
    const dt = t - emaTs;
    const tau = Math.max(1, Math.floor(tauSecs || DEFAULT_LIQ_EMA_SECS));
    ema = ema + ((skew / skewScale - ema) * dt) / (dt + tau);
  }
  return ema * skewScale;
}

export interface MarginPos {
  size: number;
  entry: number;
  spot: number;
  skew: number;
  skewScale: number;
  /** v4: the time-weighted skew liquidation values this position at (defaults to the live skew) */
  emaSkew?: number;
}

export interface WorldMargin {
  /** balance plus P&L at the exit price */
  equity: number;
  /** balance plus P&L at the oracle price */
  equityOracle: number;
  /** initial and maintenance margin, on oracle notional */
  im: number;
  mm: number;
  /** half the price impact of closing everything, Σ notional·|size| / (2·skewScale) */
  impact: number;
  /** v4: equity on the curve at the time-weighted skew; liquidation triggers when it falls below mmEma */
  equityEma: number;
  /** v4: maintenance margin on the EMA-curve notional, the liquidation threshold */
  mmEma: number;
  /** what can still be used or withdrawn: min(equity − IM, equityOracle − impact − IM, equityEma − IM); the balance when flat */
  free: number;
  /** v4: equityEma < mmEma, as the program's liquidate */
  liquidatable: boolean;
}

/** A world's margin exactly as program v4 computes it (perp.rs world_risk, margin_ok, liquidatable), in dollars. */
export function worldMargin(bal: number, positions: MarginPos[], imBps = IM_BPS, mmBps = MM_BPS): WorldMargin {
  let upExit = 0;
  let upOr = 0;
  let upEma = 0;
  let mmEma = 0;
  let im = 0;
  let mm = 0;
  let impact = 0;
  let tot = 0;
  for (const p of positions) {
    if (!p.size || !(p.skewScale > 0)) continue;
    const ex = exitPrice(p.spot, p.skew, p.skewScale, p.size);
    upExit += p.size * (ex - p.entry);
    upOr += p.size * (p.spot - p.entry);
    const em = exitPrice(p.spot, p.emaSkew ?? p.skew, p.skewScale, p.size);
    upEma += p.size * (em - p.entry);
    mmEma += (Math.abs(p.size) * em * mmBps) / 10_000;
    const n = Math.abs(p.size) * p.spot;
    tot += n;
    im += (n * imBps) / 10_000;
    mm += (n * mmBps) / 10_000;
    impact += (n * Math.abs(p.size)) / (2 * p.skewScale);
  }
  const equity = bal + upExit;
  const equityOracle = bal + upOr;
  const equityEma = bal + upEma;
  const free = tot > 0 ? Math.min(equity - im, equityOracle - impact - im, equityEma - im) : bal;
  return { equity, equityOracle, im, mm, impact, equityEma, mmEma, free, liquidatable: tot > 0 && equityEma < mmEma };
}

/** A position for liquidationSpot: the world's live skew, and (v4) the time-weighted skew liquidation values it at. */
export interface LiqPos {
  size: number;
  entry: number;
  spot: number;
  skewScale: number;
  skew?: number;
  emaSkew?: number;
}

/** The curve factor k a position closes at: exit price = k·S, with k = 1 + (2·emaSkew − size)/(2·skewScale). */
export function curveFactor(p: LiqPos): number {
  return 1 + (2 * (p.emaSkew ?? p.skew ?? 0) - p.size) / (2 * p.skewScale);
}

/**
 * Oracle price of one position's market at which program v4 liquidates the world (sdk liquidationPrice): positions
 * are valued on the curve at the time-weighted skew (emaSkew, the live skew when absent), each at its exit price
 * k·S, against maintenance margin on that notional. Other markets stay at their oracle prices and every skew stays
 * fixed. `bal` is the world balance after the trade (fee and realized P&L included). Null when no price liquidates it.
 */
export function liquidationSpot(bal: number, positions: LiqPos[], i: number, mmBps: number): number | null {
  const p = positions[i];
  if (!p || !p.size || !(p.skewScale > 0)) return null;
  const mmr = mmBps / 10_000;
  let other = 0;
  let otherReq = 0;
  positions.forEach((o, j) => {
    if (j === i || !o.size || !(o.skewScale > 0)) return;
    const px = o.spot * curveFactor(o);
    other += o.size * (px - o.entry);
    otherReq += Math.abs(o.size) * px * mmr;
  });
  const k = curveFactor(p);
  // bal + other + size·(S·k − entry) = otherReq + |size|·S·k·mmr, solved for S
  const denom = k * (p.size - Math.abs(p.size) * mmr);
  if (denom === 0) return null;
  const S = (otherReq - bal - other + p.size * p.entry) / denom;
  return S > 0 ? S : null;
}

/** The direction rule: a long liquidates below its entry, a short above it. */
export function liqDirectionOk(size: number, entry: number, liq: number): boolean {
  return size > 0 ? liq < entry : size < 0 ? liq > entry : true;
}

export type TicketLiq =
  /** no price liquidates it: the margin covers the whole notional */
  | { kind: "none" }
  /** the Pyth spot price that liquidates it */
  | { kind: "spot"; price: number }
  /** the world's own price that liquidates it, used when the world trades far enough from spot that the spot
   *  trigger would sit on the wrong side of a world-price entry */
  | { kind: "world"; price: number };

/**
 * The ticket's liquidation line. `bal` must be the world balance the trade actually runs on: the current balance plus
 * whatever the ticket's Split will add first, never the free balance alone (a fresh wallet has none, which put a
 * long's liquidation above its entry). Entry and liquidation are compared in the same units, so a long always reads
 * below its entry and a short above it.
 */
export function ticketLiquidation(bal: number, positions: LiqPos[], i: number, mmBps: number): TicketLiq | null {
  const p = positions[i];
  if (!p || !p.size || !(p.skewScale > 0)) return null;
  const s = liquidationSpot(bal, positions, i, mmBps);
  if (s === null) return { kind: "none" };
  if (liqDirectionOk(p.size, p.entry, s)) return { kind: "spot", price: s };
  return { kind: "world", price: s * curveFactor(p) };
}
