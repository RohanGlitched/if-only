/**
 * Deterministic noise used by the dev-only preview simulator.
 * Every value is a pure function of (seed, t), so server and browser agree and nothing drifts.
 */

function hash(n: number, seed: number): number {
  let h = Math.imul(n ^ Math.imul(seed, 0x9e3779b1), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in [-1, 1] with cosine interpolation. */
export function noise1(x: number, seed: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const a = hash(i, seed) * 2 - 1;
  const b = hash(i + 1, seed) * 2 - 1;
  const u = (1 - Math.cos(f * Math.PI)) / 2;
  return a * (1 - u) + b * u;
}

/** Fractal noise: sum of octaves, periods in seconds. */
export function fbm(t: number, seed: number, periods: number[], amps: number[]): number {
  let v = 0;
  for (let k = 0; k < periods.length; k++) v += noise1(t / periods[k], seed + k * 101) * amps[k];
  return v;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function sigmoid(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/** Monotonic cumulative counter: rate * dt plus a gentle wobble, never decreasing. */
export function cumulative(t: number, t0: number, ratePerSec: number, seed: number): number {
  if (t <= t0) return 0;
  const dt = t - t0;
  const P = 3600 * (3 + (seed % 5));
  return ratePerSec * dt + ((ratePerSec * P) / (4 * Math.PI)) * Math.sin((2 * Math.PI * dt) / P);
}

export function seededHex(seed: number, len: number): string {
  const chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let s = "";
  for (let i = 0; i < len; i++) s += chars[Math.floor(hash(i, seed) * chars.length)];
  return s;
}
