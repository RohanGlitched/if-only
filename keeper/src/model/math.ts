// Closed-form pieces of the fair-value model. Zero drift (the forward equals spot over minutes to days).
//
// Condition asset C, branch asset X, horizon τ (years), vols σc, σx, correlation ρ:
//   ln C_T ~ N(ln C0 − σc²τ/2, σc²τ),  ln X_T ~ N(ln X0 − σx²τ/2, σx²τ),  corr(ln C_T, ln X_T) = ρ
//   d2 = (ln(C0/K) − σc²τ/2) / (σc√τ)                 P(C_T ≥ K) = Φ(d2)
//   a  = ρ·σx·√τ
//   E[X_T | C_T ≥ K] = X0 · Φ(d2 + a) / Φ(d2)          (truncated bivariate lognormal)
//   E[X_T | C_T < K] = X0 · Φ(−d2 − a) / Φ(−d2)
// Same asset (X = C): ρ = 1, σx = σc, so a = σc√τ and E[C_T | C_T ≥ K] = C0·Φ(d1)/Φ(d2).
// Check: Φ(d2)·E[X|≥] + Φ(−d2)·E[X|<] = X0·(Φ(d2+a) + Φ(−d2−a)) = X0, so the two branch prices average to spot.
import { cdf, invCdf } from "../../../sdk/src/pmamm";

export const YEAR_S = 365 * 86400;

/** log Φ(x), accurate in the far left tail (asymptotic series below −8). */
export function logCdf(x: number): number {
  if (x > -8) return Math.log(Math.max(cdf(x), 1e-300));
  const x2 = x * x;
  return -0.5 * x2 - Math.log(-x) - 0.5 * Math.log(2 * Math.PI) + Math.log(1 - 1 / x2 + 3 / (x2 * x2));
}

/** Φ(u)/Φ(v) computed in log space so tiny tails do not underflow. */
export const cdfRatio = (u: number, v: number) => Math.exp(logCdf(u) - logCdf(v));

export type Digital = { p: number; d2: number; sigmaSqrtT: number };

/** P(C_T ≥ K) (cmp 0) or P(C_T < K) (cmp 1) under the lognormal model. */
export function digital(spot: number, k: number, sigma: number, tauYears: number, cmp: 0 | 1): Digital {
  const s = Math.max(sigma, 1e-6) * Math.sqrt(Math.max(tauYears, 1e-9));
  const d2 = (Math.log(spot / k) - (s * s) / 2) / s;
  const pGte = cdf(d2);
  return { p: cmp === 0 ? pGte : 1 - pGte, d2, sigmaSqrtT: s };
}

/**
 * Conditional expectations of X given the event (YES) and its complement (NO), as multiples of X0.
 * `rho` and `sigmaX` describe X against the condition asset; for the same asset pass rho 1 and sigmaX = sigmaC.
 */
export function conditional(d: Digital, cmp: 0 | 1, rho: number, sigmaX: number, tauYears: number): { yes: number; no: number } {
  const a = rho * sigmaX * Math.sqrt(Math.max(tauYears, 1e-9));
  const up = cdfRatio(d.d2 + a, d.d2); // E[X | C ≥ K] / X0
  const dn = cdfRatio(-d.d2 - a, -d.d2); // E[X | C < K] / X0
  return cmp === 0 ? { yes: up, no: dn } : { yes: dn, no: up };
}

/** Annualised realised volatility and correlation from aligned close series sampled every `barS` seconds. */
export function realized(closes: number[][], barS: number): { vol: number[]; corr: number[][]; n: number } {
  const rets = closes.map((c) => c.slice(1).map((v, i) => Math.log(v / c[i])));
  const n = Math.min(...rets.map((r) => r.length));
  const r = rets.map((x) => x.slice(x.length - n));
  const mean = r.map((x) => x.reduce((s, v) => s + v, 0) / n);
  const cov = (i: number, j: number) => r[i].reduce((s, v, k) => s + (v - mean[i]) * (r[j][k] - mean[j]), 0) / Math.max(1, n - 1);
  const perYear = YEAR_S / barS;
  const vol = r.map((_, i) => Math.sqrt(cov(i, i) * perYear));
  const corr = r.map((_, i) => r.map((__, j) => (i === j ? 1 : cov(i, j) / Math.sqrt(cov(i, i) * cov(j, j) || 1))));
  return { vol, corr, n };
}

/** Normal-prior shrinkage of a sample mean toward 0: m·n·τ0² / (n·τ0² + s²). */
export function shrink(mean: number, sd: number, n: number, priorSd: number): number {
  if (!n) return 0;
  const s2 = Math.max(sd * sd, 1e-12);
  return (mean * n * priorSd * priorSd) / (n * priorSd * priorSd + s2);
}

export function meanSd(xs: number[]): { n: number; mean: number; sd: number } {
  const n = xs.length;
  if (!n) return { n: 0, mean: 0, sd: 0 };
  const mean = xs.reduce((s, v) => s + v, 0) / n;
  const sd = n > 1 ? Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0;
  return { n, mean, sd };
}

export { cdf, invCdf };
