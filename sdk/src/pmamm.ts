// pm-AMM math, mirrored line for line from programs/if_only/src/pmamm.rs.
// erfc is a port of fdlibm's s_erf.c (the same code the program uses via the `libm` crate),
// so on-chain and off-chain quotes agree to ~1e-12.
//
// x = YES$ reserve, y = NO$ reserve, L = liquidity, u = (y − x)/L.
//   g(u) = uΦ(u) + φ(u)   (y = L·g(u))
//   h(u) = φ(u) − uΦ(−u)  (x = L·h(u))
//   P(YES) = Φ(u)

const SQRT_2 = 1.4142135623730951;
const INV_SQRT_2PI = 0.3989422804014327;
const SQRT_2PI = 2.5066282746310002;

export const MAX_ITERS = 60;
export const TOL = 1e-12;
export const L_FLOOR = 0.01;

// ---------------------------------------------------------------- fdlibm erfc

const ERX = 8.45062911510467529297e-1;
const PP0 = 1.28379167095512558561e-1;
const PP1 = -3.25042107247001499370e-1;
const PP2 = -2.84817495755985104766e-2;
const PP3 = -5.77027029648944159157e-3;
const PP4 = -2.37630166566501626084e-5;
const QQ1 = 3.97917223959155352819e-1;
const QQ2 = 6.50222499887672944485e-2;
const QQ3 = 5.08130628187576562776e-3;
const QQ4 = 1.32494738004321644526e-4;
const QQ5 = -3.96022827877536812320e-6;
const PA0 = -2.36211856075265944077e-3;
const PA1 = 4.14856118683748331666e-1;
const PA2 = -3.72207876035701323847e-1;
const PA3 = 3.18346619901161753674e-1;
const PA4 = -1.10894694282396677476e-1;
const PA5 = 3.54783043256182359371e-2;
const PA6 = -2.16637559486879084300e-3;
const QA1 = 1.06420880400844228286e-1;
const QA2 = 5.40397917702171048937e-1;
const QA3 = 7.18286544141962662868e-2;
const QA4 = 1.26171219808761642112e-1;
const QA5 = 1.36370839120290507362e-2;
const QA6 = 1.19844998467991074170e-2;
const RA0 = -9.86494403484714822705e-3;
const RA1 = -6.93858572707181764372e-1;
const RA2 = -1.05586262253232909814e1;
const RA3 = -6.23753324503260060396e1;
const RA4 = -1.62396669462573470355e2;
const RA5 = -1.84605092906711035994e2;
const RA6 = -8.12874355063065934246e1;
const RA7 = -9.81432934416914548592;
const SA1 = 1.96512716674392571292e1;
const SA2 = 1.37657754143519042600e2;
const SA3 = 4.34565877475229228821e2;
const SA4 = 6.45387271733267880336e2;
const SA5 = 4.29008140027567833386e2;
const SA6 = 1.08635005541779435134e2;
const SA7 = 6.57024977031928170135;
const SA8 = -6.04244152148580987438e-2;
const RB0 = -9.86494292470009928597e-3;
const RB1 = -7.99283237680523006574e-1;
const RB2 = -1.77579549177547519889e1;
const RB3 = -1.60636384855821916062e2;
const RB4 = -6.37566443368389627722e2;
const RB5 = -1.02509513161107724954e3;
const RB6 = -4.83519191608651397019e2;
const SB1 = 3.03380607434824582924e1;
const SB2 = 3.25792512996573918826e2;
const SB3 = 1.53672958608443695994e3;
const SB4 = 3.19985821950859553908e3;
const SB5 = 2.55305040643316442583e3;
const SB6 = 4.74528541206955367215e2;
const SB7 = -2.24409524465858183362e1;

const f64buf = new DataView(new ArrayBuffer(8));
function highWord(x: number): number {
  f64buf.setFloat64(0, x);
  return f64buf.getUint32(0);
}
function withLowWordZero(x: number): number {
  f64buf.setFloat64(0, x);
  f64buf.setUint32(4, 0);
  return f64buf.getFloat64(0);
}

function erfc1(x: number): number {
  const s = Math.abs(x) - 1.0;
  const p = PA0 + s * (PA1 + s * (PA2 + s * (PA3 + s * (PA4 + s * (PA5 + s * PA6)))));
  const q = 1.0 + s * (QA1 + s * (QA2 + s * (QA3 + s * (QA4 + s * (QA5 + s * QA6)))));
  return 1.0 - ERX - p / q;
}

function erfc2(ix: number, x: number): number {
  if (ix < 0x3ff40000) return erfc1(x);
  x = Math.abs(x);
  const s = 1.0 / (x * x);
  let r: number;
  let bigS: number;
  if (ix < 0x4006db6d) {
    r = RA0 + s * (RA1 + s * (RA2 + s * (RA3 + s * (RA4 + s * (RA5 + s * (RA6 + s * RA7))))));
    bigS = 1.0 + s * (SA1 + s * (SA2 + s * (SA3 + s * (SA4 + s * (SA5 + s * (SA6 + s * (SA7 + s * SA8)))))));
  } else {
    r = RB0 + s * (RB1 + s * (RB2 + s * (RB3 + s * (RB4 + s * (RB5 + s * RB6)))));
    bigS = 1.0 + s * (SB1 + s * (SB2 + s * (SB3 + s * (SB4 + s * (SB5 + s * (SB6 + s * SB7))))));
  }
  const z = withLowWordZero(x);
  return (Math.exp(-z * z - 0.5625) * Math.exp((z - x) * (z + x) + r / bigS)) / x;
}

export function erfc(x: number): number {
  let ix = highWord(x);
  const sign = ix >>> 31;
  ix &= 0x7fffffff;
  if (ix >= 0x7ff00000) return 2.0 * sign + 1.0 / x;
  if (ix < 0x3feb0000) {
    if (ix < 0x3c700000) return 1.0 - x;
    const z = x * x;
    const r = PP0 + z * (PP1 + z * (PP2 + z * (PP3 + z * PP4)));
    const s = 1.0 + z * (QQ1 + z * (QQ2 + z * (QQ3 + z * (QQ4 + z * QQ5))));
    const y = r / s;
    if (sign !== 0 || ix < 0x3fd00000) return 1.0 - (x + x * y);
    return 0.5 - (x - 0.5 + x * y);
  }
  if (ix < 0x403c0000) return sign !== 0 ? 2.0 - erfc2(ix, x) : erfc2(ix, x);
  const tiny = 2.2250738585072014e-308;
  return sign !== 0 ? 2.0 - tiny : tiny * tiny;
}

// ---------------------------------------------------------------- normal distribution

/** Standard normal CDF Φ. */
export const cdf = (x: number) => 0.5 * erfc(-x / SQRT_2);
/** Standard normal PDF φ. */
export const pdf = (x: number) => Math.exp(-0.5 * x * x) * INV_SQRT_2PI;
export const g = (u: number) => u * cdf(u) + pdf(u);
export const h = (u: number) => pdf(u) - u * cdf(-u);

/** Inverse normal CDF: Acklam's approximation plus one Halley step. */
export function invCdf(p: number): number {
  const A = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const B = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const C = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const D = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const P_LOW = 0.02425;
  let x: number;
  if (p < P_LOW) {
    const q = Math.sqrt(-2.0 * Math.log(p));
    x = (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0);
  } else if (p <= 1.0 - P_LOW) {
    const q = p - 0.5;
    const r = q * q;
    x = ((((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q) / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1.0);
  } else {
    const q = Math.sqrt(-2.0 * Math.log(1.0 - p));
    x = -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0);
  }
  const e = cdf(x) - p;
  const u = e * SQRT_2PI * Math.exp(0.5 * x * x);
  return x - u / (1.0 + 0.5 * x * u);
}

// ---------------------------------------------------------------- solvers

/** Solves g(z) = target by safeguarded Newton (g' = Φ). Null if it does not converge. */
export function solveG(target: number, start: number): number | null {
  if (!(target > 0) || !Number.isFinite(target)) return null;
  let lo = -40.0;
  let hi = target + 1.0;
  let z = start > lo && start < hi ? start : 0.5 * (lo + hi);
  for (let i = 0; i < MAX_ITERS; i++) {
    const f = g(z) - target;
    if (f === 0) return z;
    if (f < 0) lo = z;
    else hi = z;
    const d = cdf(z);
    let next = d > 0 ? z - f / d : NaN;
    if (!(next > lo && next < hi)) next = 0.5 * (lo + hi);
    const step = next - z;
    z = next;
    if (Math.abs(step) <= TOL * Math.max(1.0, Math.abs(z))) return z;
  }
  return null;
}

/** Solves h(z) = target by safeguarded Newton (h' = −Φ(−z)). */
export function solveH(target: number, start: number): number | null {
  if (!(target > 0) || !Number.isFinite(target)) return null;
  let lo = -target - 1.0;
  let hi = 40.0;
  let z = start > lo && start < hi ? start : 0.5 * (lo + hi);
  for (let i = 0; i < MAX_ITERS; i++) {
    const f = h(z) - target;
    if (f === 0) return z;
    if (f > 0) lo = z;
    else hi = z;
    const d = cdf(-z);
    let next = d > 0 ? z + f / d : NaN;
    if (!(next > lo && next < hi)) next = 0.5 * (lo + hi);
    const step = next - z;
    z = next;
    if (Math.abs(step) <= TOL * Math.max(1.0, Math.abs(z))) return z;
  }
  return null;
}

// ---------------------------------------------------------------- pool

/** L_t = L0·sqrt((T − t)/(T − t0)), floored at 1% of L0. Times in unix seconds. */
export function liquidityAt(l0: number, t0: number, resolveTs: number, now: number): number {
  const floor = l0 * L_FLOOR;
  if (now <= t0) return l0;
  if (now >= resolveTs || resolveTs <= t0) return floor;
  const l = l0 * Math.sqrt((resolveTs - now) / (resolveTs - t0));
  return l < floor ? floor : l;
}

/** Reserves (6dp integers) of a fresh pool at liquidity `l` and probability `p0`. */
export function initReserves(l: number, p0: number): { x: bigint; y: bigint } {
  const u = invCdf(p0);
  const y = l * g(u);
  const x = y - l * u;
  return { x: f2u(x), y: f2u(y) };
}

/** P(YES) = Φ((y − x)/L). */
export function price(x: bigint | number, y: bigint | number, l: number): number {
  if (!(l > 0)) return 0.5;
  return cdf((Number(y) - Number(x)) / l);
}

/** Rust `f64 as u64`: truncates, saturates at 0. */
function f2u(v: number): bigint {
  if (!(v > 0)) return 0n;
  if (v >= 1.8446744073709552e19) return 18446744073709551615n;
  return BigInt(Math.trunc(v));
}

export type Decay = { x: bigint; y: bigint; l: number; releasedX: bigint; releasedY: bigint };

export function decay(x: bigint, y: bigint, lLast: number, lT: number): Decay {
  if (!(lT < lLast) || !(lLast > 0)) return { x, y, l: lLast, releasedX: 0n, releasedY: 0n };
  const r = lT / lLast;
  let nx = f2u(Number(x) * r);
  let ny = f2u(Number(y) * r);
  if (nx > x) nx = x;
  if (ny > y) ny = y;
  return { x: nx, y: ny, l: lT, releasedX: x - nx, releasedY: y - ny };
}

export type SwapResult = { out: bigint; x: bigint; y: bigint };

/** dir 0: `delta` NO$ in, YES$ out. dir 1: `delta` YES$ in, NO$ out. Null if the swap is impossible. */
export function swap(x: bigint, y: bigint, l: number, dir: 0 | 1, delta: bigint): SwapResult | null {
  if (!(l > 0) || x === 0n || y === 0n) return null;
  if (!(Number(delta) / l <= 50)) return null;
  const u0 = (Number(y) - Number(x)) / l;
  if (dir === 0) {
    const y2 = y + delta;
    const z = solveG(Number(y2) / l, u0);
    if (z === null) return null;
    const x2 = Number(y2) - l * z;
    if (!(x2 >= 1)) return null;
    const raw = Number(x) - x2;
    const out = raw > 0 ? f2u(raw) : 0n;
    if (out >= x) return null;
    return { out, x: x - out, y: y2 };
  } else {
    const x2 = x + delta;
    const z = solveH(Number(x2) / l, u0);
    if (z === null) return null;
    const y2 = Number(x2) + l * z;
    if (!(y2 >= 1)) return null;
    const raw = Number(y) - y2;
    const out = raw > 0 ? f2u(raw) : 0n;
    if (out >= y) return null;
    return { out, x: x2, y: y - out };
  }
}

export function toPpm(p: number): bigint {
  const v = p * 1_000_000;
  if (v <= 0) return 0n;
  if (v >= 1_000_000) return 1_000_000n;
  return BigInt(Math.trunc(v + 0.5));
}

export type PoolLike = {
  poolX: bigint | number | { toString(): string };
  poolY: bigint | number | { toString(): string };
  poolL0: number;
  poolLLast: number;
  poolT0: bigint | number | { toString(): string };
  resolveTs: bigint | number | { toString(): string };
};

const big = (v: any): bigint => BigInt(v.toString());

export type SwapQuote = {
  amountOut: bigint;
  fee: bigint;
  pYesAfter: number;
  pYesBefore: number;
  poolXAfter: bigint;
  poolYAfter: bigint;
  poolL: number;
  /** Average price paid per output dollar (amountIn / amountOut). */
  avgPrice: number;
};

/** Exactly what the program's `swap`/`quote_swap` computes at time `now` (unix seconds). */
export function quoteSwap(pool: PoolLike, dir: 0 | 1, amountIn: bigint, swapFeeBps: number, now: number): SwapQuote | null {
  const x = big(pool.poolX);
  const y = big(pool.poolY);
  if (x === 0n || y === 0n || amountIn <= 0n) return null;
  const lT = liquidityAt(pool.poolL0, Number(big(pool.poolT0)), Number(big(pool.resolveTs)), now);
  const d = decay(x, y, pool.poolLLast, lT);
  // The program caps the input at MAX_SWAP_RESERVE_MULT x the (decayed) reserves.
  if (amountIn > MAX_SWAP_RESERVE_MULT * (d.x + d.y)) return null;
  const fee = (amountIn * BigInt(swapFeeBps)) / 10_000n;
  const r = swap(d.x, d.y, d.l, dir, amountIn - fee);
  if (!r) return null;
  return {
    amountOut: r.out,
    fee,
    pYesBefore: price(d.x, d.y, d.l),
    pYesAfter: price(r.x, r.y, d.l),
    poolXAfter: r.x,
    poolYAfter: r.y,
    poolL: d.l,
    avgPrice: r.out > 0n ? Number(amountIn) / Number(r.out) : Infinity,
  };
}

export const MAX_SWAP_RESERVE_MULT = 4n;
const KIND_ORACLE = 0;

/**
 * When swaps stop (unix seconds), as the program's Event::swap_cutoff: close_ts, and for oracle events also
 * the last quarter of the pool's life (between 60 s and 2 h before resolve_ts), and (v3) at least
 * `minLead` = config.swapCutoffMin seconds before resolve_ts.
 */
export function swapCutoff(e: { kind: number; closeTs: any; resolveTs: any; poolT0: any }, minLead = 0): number {
  const close = Number(big(e.closeTs));
  if (e.kind !== KIND_ORACLE) return close;
  const resolve = Number(big(e.resolveTs));
  const life = Math.max(0, resolve - Number(big(e.poolT0)));
  const lead = Math.max(Math.min(7_200, Math.max(60, Math.trunc(life / 4))), 60, minLead);
  return Math.min(close, resolve - lead);
}

/**
 * v3 swap fee in bps at `now`, as the program's Config::swap_fee_at: the base fee rises linearly over the pool's
 * life by swapFeeRampPct percent of itself, capped at swapFeeMaxBps (ramp off when either is 0).
 * Pass the result to quoteSwap as swapFeeBps.
 */
export function swapFeeAt(
  cfg: { swapFeeBps: number; swapFeeRampPct?: number; swapFeeMaxBps?: number },
  pool: { poolT0: any; resolveTs: any },
  now: number,
): number {
  const base = BigInt(cfg.swapFeeBps);
  const ramp = BigInt(cfg.swapFeeRampPct ?? 0);
  const max = BigInt(cfg.swapFeeMaxBps ?? 0);
  if (ramp === 0n || max === 0n) return cfg.swapFeeBps;
  const t0 = big(pool.poolT0);
  const life = big(pool.resolveTs) - t0 > 0n ? big(pool.resolveTs) - t0 : 1n;
  let elapsed = BigInt(Math.trunc(now)) - t0;
  if (elapsed < 0n) elapsed = 0n;
  if (elapsed > life) elapsed = life;
  const f = base + (base * ramp * elapsed) / (100n * life);
  const cap = max > base ? max : base;
  return Number(f < cap ? f : cap);
}

/** P(YES) of a pool right now (decay does not change the price). */
export function poolPrice(pool: PoolLike): number {
  return price(big(pool.poolX), big(pool.poolY), pool.poolLLast);
}
