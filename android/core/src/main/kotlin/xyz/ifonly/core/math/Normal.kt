package xyz.ifonly.core.math

import kotlin.math.sqrt

/** Standard normal pdf, cdf and inverse cdf, mirroring programs/if_only/src/pmamm.rs. */
object Normal {
    private const val INV_SQRT_2PI = 0.3989422804014327

    private const val SQRT_2 = 1.4142135623730951
    private const val SQRT_2PI = 2.5066282746310002

    /** φ(x). */
    fun pdf(x: Double): Double = StrictMath.exp(-0.5 * x * x) * INV_SQRT_2PI

    /** Φ(x) = erfc(−x/√2)/2 with fdlibm's erfc, exactly as pmamm.rs and the SDK compute it. */
    fun cdf(x: Double): Double = 0.5 * Erfc.erfc(-x / SQRT_2)

    /** Φ⁻¹(p) by Acklam's rational approximation plus one Halley step (about 1e-15). */
    fun inv(p: Double): Double {
        require(p > 0.0 && p < 1.0) { "p must be in (0, 1)" }
        val a = doubleArrayOf(-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00)
        val b = doubleArrayOf(-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01)
        val c = doubleArrayOf(-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00)
        val d = doubleArrayOf(7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00)
        val pLow = 0.02425
        val x: Double = when {
            p < pLow -> {
                val q = sqrt(-2.0 * StrictMath.log(p))
                (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
                    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
            }
            p <= 1 - pLow -> {
                val q = p - 0.5
                val r = q * q
                (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
                    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
            }
            else -> {
                val q = sqrt(-2.0 * StrictMath.log(1.0 - p))
                -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
                    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
            }
        }
        // One Halley refinement.
        val e = cdf(x) - p
        val u = e * SQRT_2PI * StrictMath.exp(0.5 * x * x)
        return x - u / (1.0 + 0.5 * x * u)
    }
}
