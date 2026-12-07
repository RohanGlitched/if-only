//! pm-AMM (Moallemi & Robinson, Paradigm 2024): the dynamic uniform AMM for outcome tokens.
//!
//! All floating-point math of the program lives here. The TypeScript mirror is
//! `sdk/src/pmamm.ts`; both use the fdlibm `erfc`, the Acklam inverse normal with one
//! Halley step, and the same safeguarded Newton solvers, so quotes agree to ~1e-12.
//!
//! Notation: x = YES$ reserve, y = NO$ reserve, L = liquidity, u = (y − x) / L.
//!   g(u) = uΦ(u) + φ(u)   so y = L·g(u)
//!   h(u) = φ(u) − uΦ(−u)  so x = L·h(u)   (h = g − u)
//!   P(YES) = Φ(u)

use libm::{erfc, exp, sqrt};

const SQRT_2: f64 = 1.414_213_562_373_095_1;
const INV_SQRT_2PI: f64 = 0.398_942_280_401_432_7;
const SQRT_2PI: f64 = 2.506_628_274_631_000_5;

pub const MAX_ITERS: u32 = 60;
pub const TOL: f64 = 1e-12;
/// L never decays below this share of L0.
pub const L_FLOOR: f64 = 0.01;

/// Standard normal CDF Φ.
pub fn cdf(x: f64) -> f64 {
    0.5 * erfc(-x / SQRT_2)
}

/// Standard normal PDF φ.
pub fn pdf(x: f64) -> f64 {
    exp(-0.5 * x * x) * INV_SQRT_2PI
}

pub fn g(u: f64) -> f64 {
    u * cdf(u) + pdf(u)
}

pub fn h(u: f64) -> f64 {
    pdf(u) - u * cdf(-u)
}

/// Inverse normal CDF (Acklam's rational approximation plus one Halley refinement step).
pub fn inv_cdf(p: f64) -> f64 {
    const A: [f64; 6] = [
        -3.969683028665376e+01,
        2.209460984245205e+02,
        -2.759285104469687e+02,
        1.383577518672690e+02,
        -3.066479806614716e+01,
        2.506628277459239e+00,
    ];
    const B: [f64; 5] = [
        -5.447609879822406e+01,
        1.615858368580409e+02,
        -1.556989798598866e+02,
        6.680131188771972e+01,
        -1.328068155288572e+01,
    ];
    const C: [f64; 6] = [
        -7.784894002430293e-03,
        -3.223964580411365e-01,
        -2.400758277161838e+00,
        -2.549732539343734e+00,
        4.374664141464968e+00,
        2.938163982698783e+00,
    ];
    const D: [f64; 4] = [
        7.784695709041462e-03,
        3.224671290700398e-01,
        2.445134137142996e+00,
        3.754408661907416e+00,
    ];
    const P_LOW: f64 = 0.02425;
    let x = if p < P_LOW {
        let q = sqrt(-2.0 * libm::log(p));
        (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5])
            / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0)
    } else if p <= 1.0 - P_LOW {
        let q = p - 0.5;
        let r = q * q;
        (((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q
            / (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1.0)
    } else {
        let q = sqrt(-2.0 * libm::log(1.0 - p));
        -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5])
            / ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1.0)
    };
    // One Halley step.
    let e = cdf(x) - p;
    let u = e * SQRT_2PI * exp(0.5 * x * x);
    x - u / (1.0 + 0.5 * x * u)
}

/// Solves g(z) = target (g increasing and convex, g' = Φ) by Newton with a bisection safeguard.
pub fn solve_g(target: f64, start: f64) -> Option<f64> {
    if !(target > 0.0) || !target.is_finite() {
        return None;
    }
    let mut lo = -40.0_f64;
    let mut hi = target + 1.0;
    let mut z = if start > lo && start < hi { start } else { 0.5 * (lo + hi) };
    for _ in 0..MAX_ITERS {
        let f = g(z) - target;
        if f == 0.0 {
            return Some(z);
        }
        if f < 0.0 {
            lo = z;
        } else {
            hi = z;
        }
        let d = cdf(z);
        let mut next = if d > 0.0 { z - f / d } else { f64::NAN };
        if !(next > lo && next < hi) {
            next = 0.5 * (lo + hi);
        }
        let step = next - z;
        z = next;
        if step.abs() <= TOL * (1.0_f64).max(z.abs()) {
            return Some(z);
        }
    }
    None
}

/// Solves h(z) = target (h decreasing and convex, h' = −Φ(−z)) by Newton with a bisection safeguard.
pub fn solve_h(target: f64, start: f64) -> Option<f64> {
    if !(target > 0.0) || !target.is_finite() {
        return None;
    }
    let mut lo = -target - 1.0;
    let mut hi = 40.0_f64;
    let mut z = if start > lo && start < hi { start } else { 0.5 * (lo + hi) };
    for _ in 0..MAX_ITERS {
        let f = h(z) - target;
        if f == 0.0 {
            return Some(z);
        }
        if f > 0.0 {
            lo = z;
        } else {
            hi = z;
        }
        let d = cdf(-z);
        let mut next = if d > 0.0 { z + f / d } else { f64::NAN };
        if !(next > lo && next < hi) {
            next = 0.5 * (lo + hi);
        }
        let step = next - z;
        z = next;
        if step.abs() <= TOL * (1.0_f64).max(z.abs()) {
            return Some(z);
        }
    }
    None
}

/// L_t = L0·sqrt((T − t)/(T − t0)), floored at 1% of L0.
pub fn liquidity_at(l0: f64, t0: i64, resolve_ts: i64, now: i64) -> f64 {
    let floor = l0 * L_FLOOR;
    if now <= t0 {
        return l0;
    }
    if now >= resolve_ts || resolve_ts <= t0 {
        return floor;
    }
    let l = l0 * sqrt((resolve_ts - now) as f64 / (resolve_ts - t0) as f64);
    if l < floor {
        floor
    } else {
        l
    }
}

/// Reserves for a fresh pool at liquidity `l` and probability `p0`.
pub fn init_reserves(l: f64, p0: f64) -> (u64, u64) {
    let u = inv_cdf(p0);
    let y = l * g(u);
    let x = y - l * u;
    (x as u64, y as u64)
}

/// P(YES) = Φ((y − x)/L).
pub fn price(x: u64, y: u64, l: f64) -> f64 {
    if !(l > 0.0) {
        return 0.5;
    }
    cdf((y as f64 - x as f64) / l)
}

pub struct Decay {
    pub x: u64,
    pub y: u64,
    pub l: f64,
    pub released_x: u64,
    pub released_y: u64,
}

/// Rescales the reserves from `l_last` to `l_t` at fixed u (same price). The released amounts go back to the vault.
pub fn decay(x: u64, y: u64, l_last: f64, l_t: f64) -> Decay {
    if !(l_t < l_last) || !(l_last > 0.0) {
        return Decay { x, y, l: l_last, released_x: 0, released_y: 0 };
    }
    let r = l_t / l_last;
    let nx = ((x as f64) * r) as u64;
    let ny = ((y as f64) * r) as u64;
    let nx = nx.min(x);
    let ny = ny.min(y);
    Decay { x: nx, y: ny, l: l_t, released_x: x - nx, released_y: y - ny }
}

pub struct SwapResult {
    pub out: u64,
    pub x: u64,
    pub y: u64,
}

/// Swaps `delta` (after fees) into the pool. dir 0: NO$ in, YES$ out. dir 1: YES$ in, NO$ out.
/// The output is rounded down, so the pool always keeps at least what the curve says.
pub fn swap(x: u64, y: u64, l: f64, dir: u8, delta: u64) -> Option<SwapResult> {
    if !(l > 0.0) || x == 0 || y == 0 {
        return None;
    }
    let lf = l;
    // Swaps far larger than the liquidity are rejected outright (the caller also caps them by reserves).
    if !((delta as f64) / lf <= 50.0) {
        return None;
    }
    let u0 = (y as f64 - x as f64) / lf;
    if dir == 0 {
        let y2 = y.checked_add(delta)?;
        let z = solve_g(y2 as f64 / lf, u0)?;
        let x2 = y2 as f64 - lf * z;
        if !(x2 >= 1.0) {
            return None;
        }
        let raw = x as f64 - x2;
        let out = if raw > 0.0 { raw as u64 } else { 0 };
        if out >= x {
            return None;
        }
        Some(SwapResult { out, x: x - out, y: y2 })
    } else {
        let x2 = x.checked_add(delta)?;
        let z = solve_h(x2 as f64 / lf, u0)?;
        let y2 = x2 as f64 + lf * z;
        if !(y2 >= 1.0) {
            return None;
        }
        let raw = y as f64 - y2;
        let out = if raw > 0.0 { raw as u64 } else { 0 };
        if out >= y {
            return None;
        }
        Some(SwapResult { out, x: x2, y: y - out })
    }
}

/// Probability (f64) to 6dp fixed point.
pub fn to_ppm(p: f64) -> u64 {
    let v = p * 1_000_000.0;
    if v <= 0.0 {
        0
    } else if v >= 1_000_000.0 {
        1_000_000
    } else {
        (v + 0.5) as u64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invariant_and_inverse() {
        for &p in &[0.02, 0.1, 0.3, 0.5, 0.62, 0.9, 0.98] {
            let u = inv_cdf(p);
            assert!((cdf(u) - p).abs() < 1e-14, "p={p}");
            assert!((g(u) - h(u) - u).abs() < 1e-12);
        }
    }

    #[test]
    fn swap_moves_price() {
        let l = 100_000_000_000.0;
        let (x, y) = init_reserves(l, 0.5);
        let p0 = price(x, y, l);
        let r = swap(x, y, l, 0, 1_000_000_000).unwrap();
        assert!(price(r.x, r.y, l) > p0);
        let r2 = swap(x, y, l, 1, 1_000_000_000).unwrap();
        assert!(price(r2.x, r2.y, l) < p0);
    }
}
