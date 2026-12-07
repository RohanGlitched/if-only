package xyz.ifonly.core

import org.junit.Test
import xyz.ifonly.core.math.Normal
import xyz.ifonly.core.math.PmAmm
import kotlin.test.assertEquals

/**
 * Golden vectors produced by the TypeScript SDK (sdk/src/pmamm.ts, itself a line-for-line mirror of
 * programs/if_only/src/pmamm.rs). The Kotlin port must agree exactly: same doubles, same integers.
 */
class GoldenSdkTest {
    private val cdf = listOf(
        -6.0 to 9.86587645037701399e-10,
        -3.2 to 6.87137937915848493e-4,
        -1.96 to 2.49978951482204351e-2,
        -1.0 to 1.58655253931457074e-1,
        -0.5 to 3.08537538725986937e-1,
        -0.1 to 4.60172162722971012e-1,
        0.0 to 5.00000000000000000e-1,
        0.3 to 6.17911422188952564e-1,
        0.8 to 7.88144601416603363e-1,
        1.1 to 8.64333939053617328e-1,
        2.5 to 9.93790334674223841e-1,
        4.4 to 9.99994587456092265e-1,
        7.0 to 9.99999999998720135e-1,
    )
    private val inv = listOf(
        0.001 to -3.09023230616781364e+0,
        0.02 to -2.05374891063182341e+0,
        0.1 to -1.28155156554460037e+0,
        0.38 to -3.05480788099397327e-1,
        0.5 to 0.00000000000000000e+0,
        0.62 to 3.05480788099397327e-1,
        0.9 to 1.28155156554460037e+0,
        0.99 to 2.32634787404084120e+0,
    )
    private val init = listOf(
        Triple(0.33, 262756215375L, 86790949105L),
        Triple(0.5, 159576912160L, 159576912160L),
        Triple(0.62, 105869128278L, 228061443518L),
    )
    /** dir, amountIn, now, out, fee, poolX after, poolY after to L. */
    private val quotes = listOf(
        listOf(0L, 10000000000L, 1000L, 5917682183L, 30000000L, 99951446095L, 238031443518L) to 4.00000000000000000e+11,
        listOf(1L, 10000000000L, 1000L, 15452375736L, 30000000L, 115839128278L, 212609067782L) to 4.00000000000000000e+11,
        listOf(0L, 123456789L, 400000L, 75398840L, 370370L, 77592032530L, 167432922636L) to 2.93446947694316833e+11,
        listOf(1L, 98765432101L, 700000L, 73843478262L, 296296296L, 144734335174L, 25820213358L) to 1.74801474695025238e+11,
        listOf(0L, 5000000L, 864000L, 3053863L, 15000L, 3598687023L, 7763792869L) to 1.36082763487954330e+10,
    )
    private val l0 = 400000e6

    @Test fun cdfMatchesBitForBit() = cdf.forEach { (x, v) -> assertEquals(v, Normal.cdf(x), 0.0, "cdf($x)") }

    @Test fun inverseMatchesBitForBit() = inv.forEach { (p, v) -> assertEquals(v, Normal.inv(p), 0.0, "inv($p)") }

    @Test fun initReservesMatch() = init.forEach { (p, x, y) ->
        val (fx, fy) = PmAmm.init(p, l0)
        assertEquals(x, fx.toLong(), "x at $p"); assertEquals(y, fy.toLong(), "y at $p")
    }

    @Test fun swapQuotesMatch() {
        val (x, y) = PmAmm.init(0.62, l0)
        val pool = PmAmm.Pool(x.toLong(), y.toLong(), l0, 1000, l0, 1000 + 86_400L * 10)
        quotes.forEach { (q, l) ->
            val (dir, amt, now, out, fee, px, py) = q
            val r = PmAmm.quote(pool, if (dir == 0L) PmAmm.Dir.BuyYes else PmAmm.Dir.BuyNo, amt, 30, now)!!
            assertEquals(out, r.out, "out $q"); assertEquals(fee, r.fee); assertEquals(px, r.pool.x); assertEquals(py, r.pool.y)
            assertEquals(l, r.pool.lastL, 0.0)
        }
    }

    @Test fun v2SwapCapAndCutoff() {
        val (x, y) = PmAmm.init(0.62, l0)
        val pool = PmAmm.Pool(x.toLong(), y.toLong(), l0, 1000, l0, 1000 + 86_400L * 10)
        // 3M USDC in is more than 4x the reserves: SwapTooLarge, as the SDK and program say.
        kotlin.test.assertNull(PmAmm.quote(pool, PmAmm.Dir.BuyYes, 3_000_000_000_000, 30, 1000))
        assertEquals(4225L, PmAmm.swapCutoff(true, 5000, 5300, 1000))
        assertEquals(92800L, PmAmm.swapCutoff(true, 100_000, 100_000, 0))
        assertEquals(5000L, PmAmm.swapCutoff(false, 5000, 5300, 1000))
    }

    /** v3: sdk swapFeeAt, swapCutoff(event, minLead) and perp.worstPrice. */
    @Test fun v3FeeRampCutoffAndWorstPrice() {
        assertEquals(listOf(30, 30, 59, 84, 89, 90), listOf(0L, 1000, 43200, 80000, 86400, 99999).map { PmAmm.swapFeeAt(30, 200, 90, 1000, 87400, it) })
        assertEquals(30, PmAmm.swapFeeAt(30, 0, 90, 1000, 87400, 50_000))
        assertEquals(4225L, PmAmm.swapCutoff(true, 5000, 5300, 1000, 300))
        assertEquals(99700L, PmAmm.swapCutoff(true, 99_999, 100_000, 99_000, 300))
        assertEquals(
            listOf(61693827L, 60775307L, 0L, 48394150000L),
            listOf(
                xyz.ifonly.core.math.Perp.worstPrice(61234567, 5, 75), xyz.ifonly.core.math.Perp.worstPrice(61234567, -5, 75),
                xyz.ifonly.core.math.Perp.worstPrice(61234567, -5, 20000), xyz.ifonly.core.math.Perp.worstPrice(47915000000, 1, 100),
            ),
        )
    }

    // ---- v4 (sdk perp.ts emaSkewAt / worldRisk / liquidationPrice / liquidationFill), generated from the SDK.
    private val v4Ema = listOf(
        1796600000L to listOf(18360000000L, -31500000L, -8160000000L, 2625000L),
        1796600090L to listOf(19226086080L, -32608695L, -8269564320L, 2673909L),
        1796603600L to listOf(24051424560L, -38785708L, -8879997600L, 2946426L),
    )
    private val v4Risk = listOf(
        Triple(1796600000L, 0, listOf(162854509L, 121795000L, 152529265L, 32433533L, 63518500L, 31759250L, 5228L, 58271272L)) to false,
        Triple(1796600000L, 1, listOf(87123490L, 80350000L, 86491120L, 15050444L, 30715000L, 15357500L, 1882L, 49633118L)) to false,
        Triple(1796600090L, 0, listOf(162854509L, 121795000L, 153876033L, 32470516L, 63518500L, 31759250L, 5228L, 58271272L)) to false,
        Triple(1796600090L, 1, listOf(87123490L, 80350000L, 86573605L, 15046319L, 30715000L, 15357500L, 1882L, 49633118L)) to false,
        Triple(1796603600L, 0, listOf(162854509L, 121795000L, 161379468L, 32676561L, 63518500L, 31759250L, 5228L, 58271272L)) to false,
        Triple(1796603600L, 1, listOf(87123490L, 80350000L, 87033150L, 15023342L, 30715000L, 15357500L, 1882L, 49633118L)) to false,
    )
    private val v4Liq = listOf(
        Triple(1796600000L, 0, 46308259.46289758),
        Triple(1796600000L, 1, 75315369.71253859),
        Triple(1796600090L, 0, 46174328.70973787),
        Triple(1796600090L, 1, 75336013.18854856),
        Triple(1796603600L, 0, 45437972.583045535),
        Triple(1796603600L, 1, 75451234.97974367),
    )
    private val v4Fill = listOf(
        Triple(1796600000L, 0, 64193747L),
        Triple(1796600000L, 1, 60201776L),
        Triple(1796600090L, 0, 64324148L),
        Triple(1796600090L, 1, 60185279L),
        Triple(1796603600L, 0, 65050669L),
        Triple(1796603600L, 1, 60093370L),
    )

    private val v4Prices = listOf(61_430_000L, 47_915_000_000L)
    private val v4Scales = listOf(408_000_000_000L, 525_000_000L)
    private val v4Skews = listOf(listOf(25_000_000_000L, -40_000_000L), listOf(-9_000_000_000L, 3_000_000L))
    private val v4Ema0 = listOf(listOf(4_500_000, -6_000_000), listOf(-2_000_000, 500_000))
    private val v4Pos = listOf(listOf(8_000_000L to 61_200_000L, -3_000L to 47_900_000_000L), listOf(-5_000_000L to 61_500_000L, 0L to 0L))
    private val v4Bal = listOf(120_000_000L, 80_000_000L)
    private val v4Ts = 1_796_600_000L

    private fun v4Holdings(w: Int, now: Long) = (0..1).map { m ->
        val ema = xyz.ifonly.core.math.Perp.emaSkewAt(v4Skews[w][m], v4Scales[m], v4Ema0[w][m], v4Ts, now, 600)
        xyz.ifonly.core.math.Perp.Holding(v4Pos[w][m].first, v4Pos[w][m].second, v4Prices[m], v4Skews[w][m], v4Scales[m], ema)
    }

    @Test fun v4EmaRiskAndLiquidationMatchSdk() {
        v4Ema.forEach { (now, want) ->
            val got = (0..1).flatMap { w -> (0..1).map { m -> xyz.ifonly.core.math.Perp.emaSkewAt(v4Skews[w][m], v4Scales[m], v4Ema0[w][m], v4Ts, now, 600) } }
            assertEquals(want, got, "ema at $now")
        }
        assertEquals(25_000_000_000L, xyz.ifonly.core.math.Perp.emaSkewAt(25_000_000_000L, v4Scales[0], 4_500_000, 0, v4Ts, 600))
        v4Risk.forEach { (key, liquidatable) ->
            val (now, w, want) = key
            val r = xyz.ifonly.core.math.Perp.worldRisk(v4Bal[w], v4Holdings(w, now), 1000, 500)
            assertEquals(want, listOf(r.equity, r.equityOracle, r.equityEma, r.mmEma, r.im, r.mm, r.impact, r.free), "risk $now $w")
            assertEquals(liquidatable, r.liquidatable)
        }
        v4Liq.forEach { (now, w, want) ->
            assertEquals(want, xyz.ifonly.core.math.Perp.liquidationSpot(v4Bal[w], v4Holdings(w, now), 0, 500)!!, 1e-6, "liq $now $w")
        }
        v4Fill.forEach { (now, w, want) ->
            assertEquals(want, xyz.ifonly.core.math.Perp.liquidationFill(v4Holdings(w, now)[0]), "fill $now $w")
        }
    }

    private operator fun <T> List<T>.component6() = this[5]
    private operator fun <T> List<T>.component7() = this[6]
}
