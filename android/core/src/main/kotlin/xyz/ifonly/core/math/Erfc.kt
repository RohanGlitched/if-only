package xyz.ifonly.core.math

/**
 * fdlibm's erfc (s_erf.c), the same routine the program uses through the `libm` crate and the SDK
 * mirrors in sdk/src/pmamm.ts, so Φ here matches on-chain quotes bit for bit. Constants generated
 * from the SDK source.
 */
internal object Erfc {
    private const val ERX = 8.45062911510467529297e-1
    private const val PP0 = 1.28379167095512558561e-1
    private const val PP1 = -3.25042107247001499370e-1
    private const val PP2 = -2.84817495755985104766e-2
    private const val PP3 = -5.77027029648944159157e-3
    private const val PP4 = -2.37630166566501626084e-5
    private const val QQ1 = 3.97917223959155352819e-1
    private const val QQ2 = 6.50222499887672944485e-2
    private const val QQ3 = 5.08130628187576562776e-3
    private const val QQ4 = 1.32494738004321644526e-4
    private const val QQ5 = -3.96022827877536812320e-6
    private const val PA0 = -2.36211856075265944077e-3
    private const val PA1 = 4.14856118683748331666e-1
    private const val PA2 = -3.72207876035701323847e-1
    private const val PA3 = 3.18346619901161753674e-1
    private const val PA4 = -1.10894694282396677476e-1
    private const val PA5 = 3.54783043256182359371e-2
    private const val PA6 = -2.16637559486879084300e-3
    private const val QA1 = 1.06420880400844228286e-1
    private const val QA2 = 5.40397917702171048937e-1
    private const val QA3 = 7.18286544141962662868e-2
    private const val QA4 = 1.26171219808761642112e-1
    private const val QA5 = 1.36370839120290507362e-2
    private const val QA6 = 1.19844998467991074170e-2
    private const val RA0 = -9.86494403484714822705e-3
    private const val RA1 = -6.93858572707181764372e-1
    private const val RA2 = -1.05586262253232909814e1
    private const val RA3 = -6.23753324503260060396e1
    private const val RA4 = -1.62396669462573470355e2
    private const val RA5 = -1.84605092906711035994e2
    private const val RA6 = -8.12874355063065934246e1
    private const val RA7 = -9.81432934416914548592
    private const val SA1 = 1.96512716674392571292e1
    private const val SA2 = 1.37657754143519042600e2
    private const val SA3 = 4.34565877475229228821e2
    private const val SA4 = 6.45387271733267880336e2
    private const val SA5 = 4.29008140027567833386e2
    private const val SA6 = 1.08635005541779435134e2
    private const val SA7 = 6.57024977031928170135
    private const val SA8 = -6.04244152148580987438e-2
    private const val RB0 = -9.86494292470009928597e-3
    private const val RB1 = -7.99283237680523006574e-1
    private const val RB2 = -1.77579549177547519889e1
    private const val RB3 = -1.60636384855821916062e2
    private const val RB4 = -6.37566443368389627722e2
    private const val RB5 = -1.02509513161107724954e3
    private const val RB6 = -4.83519191608651397019e2
    private const val SB1 = 3.03380607434824582924e1
    private const val SB2 = 3.25792512996573918826e2
    private const val SB3 = 1.53672958608443695994e3
    private const val SB4 = 3.19985821950859553908e3
    private const val SB5 = 2.55305040643316442583e3
    private const val SB6 = 4.74528541206955367215e2
    private const val SB7 = -2.24409524465858183362e1

    private fun highWord(x: Double): Int = (java.lang.Double.doubleToRawLongBits(x) ushr 32).toInt()
    private fun withLowWordZero(x: Double): Double =
        java.lang.Double.longBitsToDouble(java.lang.Double.doubleToRawLongBits(x) and -0x100000000L)

    private fun erfc1(x: Double): Double {
        val s = Math.abs(x) - 1.0
        val p = PA0 + s * (PA1 + s * (PA2 + s * (PA3 + s * (PA4 + s * (PA5 + s * PA6)))))
        val q = 1.0 + s * (QA1 + s * (QA2 + s * (QA3 + s * (QA4 + s * (QA5 + s * QA6)))))
        return 1.0 - ERX - p / q
    }

    private fun erfc2(ix: Int, x0: Double): Double {
        if (ix < 0x3ff40000) return erfc1(x0)
        val x = Math.abs(x0)
        val s = 1.0 / (x * x)
        val r: Double
        val bigS: Double
        if (ix < 0x4006db6d) {
            r = RA0 + s * (RA1 + s * (RA2 + s * (RA3 + s * (RA4 + s * (RA5 + s * (RA6 + s * RA7))))))
            bigS = 1.0 + s * (SA1 + s * (SA2 + s * (SA3 + s * (SA4 + s * (SA5 + s * (SA6 + s * (SA7 + s * SA8)))))))
        } else {
            r = RB0 + s * (RB1 + s * (RB2 + s * (RB3 + s * (RB4 + s * (RB5 + s * RB6)))))
            bigS = 1.0 + s * (SB1 + s * (SB2 + s * (SB3 + s * (SB4 + s * (SB5 + s * (SB6 + s * SB7))))))
        }
        val z = withLowWordZero(x)
        return StrictMath.exp(-z * z - 0.5625) * StrictMath.exp((z - x) * (z + x) + r / bigS) / x
    }

    fun erfc(x: Double): Double {
        var ix = highWord(x)
        val sign = ix ushr 31
        ix = ix and 0x7fffffff
        if (ix >= 0x7ff00000) return 2.0 * sign + 1.0 / x
        if (ix < 0x3feb0000) {
            if (ix < 0x3c700000) return 1.0 - x
            val z = x * x
            val r = PP0 + z * (PP1 + z * (PP2 + z * (PP3 + z * PP4)))
            val s = 1.0 + z * (QQ1 + z * (QQ2 + z * (QQ3 + z * (QQ4 + z * QQ5))))
            val y = r / s
            if (sign != 0 || ix < 0x3fd00000) return 1.0 - (x + x * y)
            return 0.5 - (x - 0.5 + x * y)
        }
        if (ix < 0x403c0000) return if (sign != 0) 2.0 - erfc2(ix, x) else erfc2(ix, x)
        val tiny = 2.2250738585072014e-308
        return if (sign != 0) 2.0 - tiny else tiny * tiny
    }
}
