package xyz.ifonly.core

import org.junit.Test
import xyz.ifonly.core.math.Normal
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import kotlin.math.abs
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class NormalTest {
    @Test fun cdfKnownValues() {
        assertEquals(0.5, Normal.cdf(0.0), 1e-15)
        assertEquals(0.8413447460685429, Normal.cdf(1.0), 1e-14)
        assertEquals(0.0249978951482204, Normal.cdf(-1.96), 1e-14)
        assertEquals(0.9986501019683699, Normal.cdf(3.0), 1e-14)
        assertEquals(1.0, Normal.cdf(-5.0) / 2.866515718791939e-7, 1e-9)
        assertEquals(1.0, Normal.cdf(40.0), 0.0)
    }

    @Test fun cdfIsSymmetric() {
        var x = -8.0
        while (x <= 8.0) {
            assertEquals(1.0, Normal.cdf(x) + Normal.cdf(-x), 1e-15)
            x += 0.37
        }
    }

    @Test fun inverseRoundTrips() {
        listOf(1e-9, 0.001, 0.02, 0.02425, 0.1, 0.3, 0.5, 0.62, 0.9, 0.97575, 0.99, 0.999999).forEach { p ->
            val x = Normal.inv(p)
            assertEquals(p, Normal.cdf(x), maxOf(1e-14, p * 1e-12), "p=$p")
        }
    }
}

class PmAmmTest {
    private val l = 400_000.0 * 1_000_000

    @Test fun initPricesAtP0AndSatisfiesInvariant() {
        listOf(0.05, 0.33, 0.5, 0.62, 0.95).forEach { p ->
            val (x, y) = PmAmm.init(p, l)
            assertEquals(p, PmAmm.price(x, y, l), 1e-12)
            assertEquals(0.0, PmAmm.invariant(x, y, l) / l, 1e-12)
            assertEquals(PmAmm.g(Normal.inv(p)) - PmAmm.h(Normal.inv(p)), Normal.inv(p), 1e-12)
        }
    }

    @Test fun buyingYesRaisesPriceAndKeepsInvariant() {
        val pool = PmAmm.seed(0.5, l, 0, 1_000_000)
        val q = PmAmm.quote(pool, PmAmm.Dir.BuyYes, 10_000_000_000, 30, 0)!!
        assertTrue(q.priceAfter > q.priceBefore)
        assertEquals(30_000_000, q.fee)
        // At p = 0.5 one NO$ is worth one YES$, so 10k NO$ buys a little under 10k YES$ (fee and impact).
        assertTrue(q.out > 9_000_000_000 && q.out < 9_970_000_000, "out=${q.out}")
        assertEquals(0.0, PmAmm.invariant(q.pool.x.toDouble(), q.pool.y.toDouble(), q.pool.lastL) / l, 1e-9)
    }

    @Test fun buyingNoLowersPrice() {
        val pool = PmAmm.seed(0.62, l, 0, 1_000_000)
        val q = PmAmm.quote(pool, PmAmm.Dir.BuyNo, 5_000_000_000, 30, 0)!!
        assertTrue(q.priceAfter < q.priceBefore)
        assertEquals(0.62, q.priceBefore, 1e-6)
    }

    @Test fun roundTripNeverProfits() {
        val pool = PmAmm.seed(0.4, l, 0, 1_000_000)
        val a = PmAmm.quote(pool, PmAmm.Dir.BuyYes, 2_000_000_000, 0, 0)!!
        val b = PmAmm.quote(a.pool, PmAmm.Dir.BuyNo, a.out, 0, 0)!!
        assertTrue(b.out <= 2_000_000_000, "round trip returned ${b.out}")
        assertTrue(b.out > 1_999_990_000, "rounding loss too large: ${b.out}")
    }

    @Test fun decayKeepsPriceAndReleasesToVault() {
        val pool = PmAmm.seed(0.62, l, 0, 10_000)
        val lt = PmAmm.liquidityAt(l, 0, 10_000, 7_500)
        assertEquals(l * 0.5, lt, 1e-3)
        val d = PmAmm.decayInt(pool.x, pool.y, pool.lastL, lt)
        assertEquals(PmAmm.price(pool.x.toDouble(), pool.y.toDouble(), l), PmAmm.price(d.x.toDouble(), d.y.toDouble(), lt), 1e-9)
        assertEquals(pool.x - d.x, d.releasedX)
        assertTrue(d.releasedX > 0 && d.releasedY > 0)
    }

    @Test fun liquidityFloorsAndEdges() {
        assertEquals(l, PmAmm.liquidityAt(l, 100, 200, 50), 0.0)
        assertEquals(l * 0.01, PmAmm.liquidityAt(l, 100, 200, 200), 0.0)
        assertEquals(l * 0.01, PmAmm.liquidityAt(l, 0, 1_000_000, 999_999), 0.0)
    }

    @Test fun quoteMatchesSwapFromDecayedReserves() {
        val pool = PmAmm.seed(0.3, l, 0, 100_000)
        val now = 40_000L
        val q = PmAmm.quote(pool, PmAmm.Dir.BuyYes, 1_000_000_000, 30, now)!!
        val d = PmAmm.decayInt(pool.x, pool.y, pool.lastL, PmAmm.liquidityAt(l, 0, 100_000, now))
        val s = PmAmm.swapInt(d.x, d.y, d.l, PmAmm.Dir.BuyYes, 1_000_000_000 - 3_000_000)!!
        assertEquals(s.out, q.out)
        assertEquals(s.x, q.pool.x)
    }

    @Test fun rejectsLikeTheProgram() {
        assertNull(PmAmm.quote(PmAmm.Pool(0, 10, l, 0, l, 100), PmAmm.Dir.BuyYes, 1, 30, 0))
        assertNull(PmAmm.solveG(-1.0, 0.0))
        assertEquals(500_000, PmAmm.toPpm(0.5))
        assertEquals(1_000_000, PmAmm.toPpm(1.2))
    }
}

class PerpTest {
    private val S = 186_400_000L // $186.40
    private val scale = 200_000L * 1_000_000

    @Test fun markAndFillFollowTheSkew() {
        assertEquals(S, Perp.mark(S, 0, scale))
        assertEquals(S * 101 / 100, Perp.mark(S, scale / 100, scale))
        // Buying 1% of scale from flat fills at the average premium, 0.5%.
        assertEquals(S + S / 200, Perp.fill(S, 0, scale, scale / 100))
        assertEquals(S - S / 200, Perp.fill(S, 0, scale, -scale / 100))
    }

    @Test fun applyOpenAddReduceFlip() {
        val open = Perp.apply(Perp.Position(), 2_000_000, 100_000_000)
        assertEquals(Perp.Position(2_000_000, 100_000_000), open.position)
        val add = Perp.apply(open.position, 2_000_000, 110_000_000)
        assertEquals(105_000_000, add.position.entry)
        val reduce = Perp.apply(add.position, -1_000_000, 115_000_000)
        assertEquals(10_000_000, reduce.realized) // 1 unit × $10
        assertEquals(3_000_000, reduce.position.size)
        val flip = Perp.apply(reduce.position, -5_000_000, 95_000_000)
        assertEquals(-2_000_000, flip.position.size)
        assertEquals(95_000_000, flip.position.entry)
        assertEquals(-30_000_000, flip.realized)
    }

    @Test fun pnlFloorsTowardNegativeInfinity() {
        assertEquals(-1, Perp.pnl(1, 100, 99)) // −1e-6 → −1 micro-dollar, not 0
        assertEquals(0, Perp.pnl(1, 100, 101))
    }

    @Test fun liquidationMarkPutsEquityAtMaintenance() {
        val bal = 100_000_000L // $100
        val legs = listOf(Perp.Leg(5_000_000, 100_000_000, 100_000_000)) // 5 units long at $100, 5x
        val liq = Perp.liquidationMark(bal, legs, 0, 500)!!
        val at = liq.toLong()
        val eq = Perp.equity(bal, listOf(Perp.Leg(5_000_000, 100_000_000, at)))
        val mm = Perp.requirement(listOf(Perp.Leg(5_000_000, 100_000_000, at)), 500)
        assertTrue(abs(eq - mm) < 50, "eq=$eq mm=$mm")
        assertTrue(liq < 100_000_000)
        val short = Perp.liquidationMark(bal, listOf(Perp.Leg(-5_000_000, 100_000_000, 100_000_000)), 0, 500)!!
        assertTrue(short > 100_000_000)
    }

    @Test fun impliedOddsFromPremiums() {
        // π_yes = +3.8%, π_no = −2.3% → p = 0.023/0.061
        assertEquals(0.023 / 0.061, Perp.impliedP(0.038, -0.023)!!, 1e-12)
        assertNull(Perp.impliedP(0.01, 0.02))
        assertNotNull(Perp.impliedP(0.0, -0.01))
        val (d, pct) = Perp.impact(S, scale * 38 / 1000, -scale * 23 / 1000, scale)
        assertTrue(kotlin.math.abs(S * 61 / 1000 - d) <= 2, "impact $d")
        assertEquals(0.061, pct, 1e-6)
    }
}
