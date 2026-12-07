/**
 * pm-AMM math (Moallemi & Robinson 2024), dynamic version with L_t = L0 * sqrt((T - t) / (T - t0)).
 * Reserves: x = YES$, y = NO$. Price P(YES) = Phi((y - x) / L).
 * Mirrors PROGRAM-SPEC.md so quotes in the UI match the program to ~1e-9.
 */

/** Standard normal pdf. */
export function phi(z: number): number {
  return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
}

/** Standard normal cdf via erfc (W. J. Cody style rational approximation through Math). */
export function Phi(z: number): number {
  return 0.5 * erfc(-z / Math.SQRT2);
}

/** Complementary error function, accurate to ~1e-15 (Numerical Recipes erfc Chebyshev). */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 2 / (2 + z);
  const ty = 4 * t - 2;
  const cof = [
    -1.3026537197817094, 6.4196979235649026e-1, 1.9476473204185836e-2, -9.561514786808631e-3,
    -9.46595344482036e-4, 3.66839497852761e-4, 4.2523324806907e-5, -2.0278578112534e-5,
    -1.624290004647e-6, 1.30365583558e-6, 1.5626441722e-8, -8.5238095915e-8, 6.529054439e-9,
    5.059343495e-9, -9.91364156e-10, -2.27365122e-10, 9.6467911e-11, 2.394038e-12,
    -6.886027e-12, 8.94487e-13, 3.13092e-13, -1.12708e-13, 3.81e-16, 7.106e-15, -1.523e-15,
    -9.4e-17, 1.21e-16, -2.8e-17,
  ];
  let d = 0;
  let dd = 0;
  for (let j = cof.length - 1; j > 0; j--) {
    const tmp = d;
    d = ty * d - dd + cof[j];
    dd = tmp;
  }
  const res = t * Math.exp(-z * z + 0.5 * (cof[0] + ty * d) - dd);
  return x >= 0 ? res : 2 - res;
}

/** Inverse normal cdf (Acklam), refined with one Halley step. */
export function PhiInv(p: number): number {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let q: number;
  let x: number;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= 1 - pl) {
    q = p - 0.5;
    const r = q * q;
    x = ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const e = Phi(x) - p;
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
  return x - u / (1 + (x * u) / 2);
}

export interface PoolState {
  /** YES$ reserve (dollars) */
  x: number;
  /** NO$ reserve (dollars) */
  y: number;
  /** liquidity at pool creation */
  l0: number;
  /** pool creation unix seconds */
  t0: number;
  /** event resolve unix seconds */
  resolveTs: number;
}

/** L_t with a floor at 1% of L0. */
export function liquidityAt(pool: Pick<PoolState, "l0" | "t0" | "resolveTs">, nowSec: number): number {
  const span = pool.resolveTs - pool.t0;
  if (span <= 0) return pool.l0 * 0.01;
  const frac = Math.max(0, (pool.resolveTs - nowSec) / span);
  return Math.max(pool.l0 * Math.sqrt(frac), pool.l0 * 0.01);
}

/** Reserves at time t after decay (same u, same price). */
export function decayed(pool: PoolState, lOld: number, nowSec: number): { x: number; y: number; L: number } {
  const L = liquidityAt(pool, nowSec);
  const s = L / lOld;
  return { x: pool.x * s, y: pool.y * s, L };
}

/** P(YES) from reserves and current L. */
export function priceYes(x: number, y: number, L: number): number {
  return Phi((y - x) / L);
}

/** Reserves for a pool at probability p0 with liquidity L. */
export function initReserves(p0: number, L: number): { x: number; y: number } {
  const u = PhiInv(p0);
  const y = L * (u * Phi(u) + phi(u));
  const x = y - L * u;
  return { x, y };
}

/** Invariant residual; ~0 for valid reserves. */
export function invariant(x: number, y: number, L: number): number {
  const u = (y - x) / L;
  return (y - x) * Phi(u) + L * phi(u) - y;
}

function newton(f: (z: number) => number, df: (z: number) => number, z0: number): number {
  let z = z0;
  for (let i = 0; i < 40; i++) {
    const fz = f(z);
    const d = df(z);
    if (Math.abs(d) < 1e-300) break;
    const step = fz / d;
    z -= step;
    if (Math.abs(step) < 1e-12) break;
  }
  return z;
}

export interface SwapQuote {
  /** amount received in the other world */
  out: number;
  /** fee taken from the input, in input-world dollars */
  fee: number;
  /** P(YES) before */
  pBefore: number;
  /** P(YES) after */
  pAfter: number;
  /** average execution price, in output per input */
  avgPrice: number;
  /** price impact as a fraction of the starting marginal rate */
  impact: number;
}

/**
 * Quote a swap.
 * dir "noToYes": pay NO$, receive YES$ (a bet on YES).
 * dir "yesToNo": pay YES$, receive NO$ (a bet on NO).
 */
export function quoteSwap(
  x: number,
  y: number,
  L: number,
  dir: "noToYes" | "yesToNo",
  amountIn: number,
  feeBps = 30,
): SwapQuote {
  const pBefore = priceYes(x, y, L);
  const fee = (amountIn * feeBps) / 10_000;
  const d = Math.max(0, amountIn - fee);
  const u0 = (y - x) / L;
  if (d <= 0) {
    return { out: 0, fee, pBefore, pAfter: pBefore, avgPrice: 0, impact: 0 };
  }
  if (dir === "noToYes") {
    const y2 = y + d;
    const target = y2 / L;
    const z = newton((z) => z * Phi(z) + phi(z) - target, (z) => Phi(z), u0);
    const x2 = y2 - L * z;
    const out = Math.max(0, x - x2);
    const pAfter = priceYes(x2, y2, L);
    // marginal: one NO$ buys (1-p)/p YES$
    const marginal = (1 - pBefore) / pBefore;
    const avg = out / amountIn;
    return { out, fee, pBefore, pAfter, avgPrice: avg, impact: marginal > 0 ? 1 - avg / marginal : 0 };
  }
  const x2 = x + d;
  const target = x2 / L;
  const z = newton((z) => phi(z) - z * (1 - Phi(z)) - target, (z) => Phi(z) - 1, u0);
  const y2 = x2 + L * z;
  const out = Math.max(0, y - y2);
  const pAfter = priceYes(x2, y2, L);
  const marginal = pBefore / (1 - pBefore);
  const avg = out / amountIn;
  return { out, fee, pBefore, pAfter, avgPrice: avg, impact: marginal > 0 ? 1 - avg / marginal : 0 };
}

/**
 * Swap fee in bps at `now`, exactly as the program's Config::swap_fee_at (v3) and sdk swapFeeAt: the base fee rises
 * linearly over the pool's life by `swapFeeRampPct` percent of itself, capped at `swapFeeMaxBps`. Flat when either is 0.
 */
export function swapFeeAt(
  cfg: { swapFeeBps: number; swapFeeRampPct?: number; swapFeeMaxBps?: number } | null | undefined,
  t0: number,
  resolveTs: number,
  now: number,
): number {
  const base = cfg?.swapFeeBps ?? 30;
  const ramp = cfg?.swapFeeRampPct ?? 0;
  const max = cfg?.swapFeeMaxBps ?? 0;
  if (!ramp || !max) return base;
  const life = Math.max(1, Math.trunc(resolveTs) - Math.trunc(t0));
  const elapsed = Math.min(life, Math.max(0, Math.trunc(now) - Math.trunc(t0)));
  // integer maths, as the program: base + base·ramp·elapsed / (100·life), floored
  const f = base + Math.floor((base * ramp * elapsed) / (100 * life));
  return Math.min(f, Math.max(max, base));
}

/** The fee a pool charges at its last swap moment (its cut-off), for the swap-fee ceiling copy (about 0.75% on price events). */
export function swapFeeMaxFor(cfg: { swapFeeBps: number; swapFeeRampPct?: number; swapFeeMaxBps?: number } | null | undefined, t0: number, resolveTs: number, cutoff: number): number {
  return swapFeeAt(cfg, t0, resolveTs, cutoff);
}
