package xyz.ifonly.core.math

import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.sqrt

/** Standard normal pdf, cdf and inverse cdf in double precision. */
object Normal {
    private const val INV_SQRT_2PI = 0.3989422804014327

    /** φ(x). */
    fun pdf(x: Double): Double = INV_SQRT_2PI * exp(-0.5 * x * x)

    /**
     * Φ(x) by Hart's algorithm 5666 (West, "Better approximations to cumulative normal functions"),
     * accurate to about 1e-15 across the real line.
     */
    fun cdf(x: Double): Double {
        val a = abs(x)
        val c: Double = if (a > 37.0) {
            0.0
        } else {
            val e = exp(-a * a / 2.0)
            if (a < 7.07106781186547) {
                var n = 3.52624965998911e-02 * a + 0.700383064443688
                n = n * a + 6.37396220353165
                n = n * a + 33.912866078383
                n = n * a + 112.079291497871
                n = n * a + 221.213596169931
                n = n * a + 220.206867912376
                var d = 8.83883476483184e-02 * a + 1.75566716318264
                d = d * a + 16.064177579207
                d = d * a + 86.7807322029461
                d = d * a + 296.564248779674
                d = d * a + 637.333633378831
                d = d * a + 793.826512519948
                d = d * a + 440.413735824752
                e * n / d
            } else {
                var b = a + 0.65
                b = a + 4.0 / b
                b = a + 3.0 / b
                b = a + 2.0 / b
                b = a + 1.0 / b
                e / b / 2.506628274631
            }
        }
        return if (x > 0) 1.0 - c else c
    }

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
                val q = sqrt(-2 * ln(p))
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
                val q = sqrt(-2 * ln(1 - p))
                -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
                    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
            }
        }
        // One Halley refinement.
        val e = cdf(x) - p
        val u = e * sqrt(2 * Math.PI) * exp(x * x / 2)
        return x - u / (1 + x * u / 2)
    }
}
