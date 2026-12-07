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
  return p >= 0 && p <= 1 ? p : null;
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
  if (size > 0) {
    // bal + s(P - e) = s P mm  =>  P = (s e - bal) / (s (1 - mm))
    const p = (size * fill - bal) / (size * (1 - mm));
    liq = p > 0 ? p : null;
  } else if (size < 0) {
    const s = -size;
    // bal - s(P - e) = s P mm  => P = (bal + s e) / (s (1 + mm))
    liq = (bal + s * fill) / (s * (1 + mm));
  }
  return { fill, notional, fee, margin: notional / (10_000 / IM_BPS), liqPrice: liq };
}

/** P&L of a signed position at a price. */
export function pnlAt(size: number, entry: number, price: number): number {
  return size * (price - entry);
}
