package xyz.ifonly.core

import kotlinx.coroutines.runBlocking
import org.junit.Test
import xyz.ifonly.core.data.Actor
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.EventStatus
import xyz.ifonly.core.model.UserFacingException
import xyz.ifonly.core.model.World
import xyz.ifonly.core.sim.Background
import xyz.ifonly.core.sim.FakeRepository
import xyz.ifonly.core.sim.MemoryStore
import xyz.ifonly.core.trade.Side
import xyz.ifonly.core.trade.Ticket
import java.time.LocalDateTime
import java.time.ZoneOffset
import kotlin.random.Random
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class SimTest {
    private var now = LocalDateTime.of(2026, 12, 8, 12, 3, 0).toEpochSecond(ZoneOffset.UTC)
    private val store = MemoryStore()
    private val repo = FakeRepository(store) { now }
    private val me = Actor("Practice1111111111111111111111111111111111", null)
    private val usd = 1_000_000L

    @Test fun backgroundIsDeterministic() {
        assertEquals(Background.price(Asset.SOL, now), Background.price(Asset.SOL, now))
        val a = runBlocking { FakeRepository(MemoryStore()) { now }.snapshot(null) }
        val b = runBlocking { FakeRepository(MemoryStore()) { now }.snapshot(null) }
        assertEquals(a.events.map { it.pAmm(now) }, b.events.map { it.pAmm(now) })
        assertEquals(a.oracles[Asset.BTC]!!.price, b.oracles[Asset.BTC]!!.price)
        // Background odds and premiums agree roughly (the gap is the arbitrage signal).
        a.events.filter { !it.isReality && it.isOpen }.forEach { e ->
            val pp = e.pPerp()
            assertNotNull(pp, e.question)
            assertTrue(kotlin.math.abs(pp - e.pAmm(now)) < 0.1, "${e.question}: amm=${e.pAmm(now)} perp=$pp")
        }
    }

    @Test fun splitMergeConservesDollars() = runBlocking<Unit> {
        repo.faucet(me)
        val rnd = Random(7)
        var inEvent = 0L
        repeat(200) {
            val amt = (rnd.nextInt(1, 50) * usd)
            val snap = repo.snapshot(me.owner)
            if (rnd.nextBoolean() && snap.usdc >= amt) {
                repo.split(me, 1, amt); inEvent += amt
            } else if (inEvent >= amt) {
                repo.merge(me, 1, amt); inEvent -= amt
            }
            val s = repo.snapshot(me.owner)
            val a = s.accounts[1L]
            assertEquals(1_000 * usd, s.usdc + inEvent)
            if (a != null) {
                assertEquals(inEvent, a.bal[0]); assertEquals(inEvent, a.bal[1])
            }
        }
    }

    @Test fun oneDollarBacksBothWorlds() = runBlocking<Unit> {
        repo.faucet(me)
        repo.split(me, 1, 100 * usd)
        val s = repo.snapshot(me.owner)
        val e = s.event(1)!!
        val sol = e.markets.indexOfFirst { it.asset == Asset.SOL }
        val spot = s.spot(Asset.SOL)
        // Long 5x in YES and short 3x in NO, from the same $100.
        val longSize = Perp.sizeFor(500 * usd, spot)
        val shortSize = -Perp.sizeFor(300 * usd, spot)
        repo.trade(me, 1, World.Yes, sol, longSize, 100)
        repo.trade(me, 1, World.No, sol, shortSize, 100)
        val a = repo.snapshot(me.owner).accounts[1L]!!
        assertEquals(longSize, a.pos[0][sol].size)
        assertEquals(shortSize, a.pos[1][sol].size)
        // Too much: 12x in one world fails the 10x initial margin.
        assertFailsWith<UserFacingException> { repo.trade(me, 1, World.Yes, sol, Perp.sizeFor(800 * usd, spot), 100) }
    }

    @Test fun tradeRoundTripCostsOnlyFeesAndSpread() = runBlocking<Unit> {
        repo.faucet(me)
        repo.split(me, 1, 200 * usd)
        val size = 2 * usd
        repo.trade(me, 1, World.Yes, 0, size, 100)
        repo.trade(me, 1, World.Yes, 0, -size, 100)
        val a = repo.snapshot(me.owner).accounts[1L]!!
        assertEquals(0, a.pos[0][0].size)
        val loss = 200 * usd - a.bal[0]
        assertTrue(loss > 0 && loss < 2 * usd, "round trip cost $loss")
        assertEquals(200 * usd, a.bal[1]) // the NO world never moved
    }

    @Test fun buyingOddsConcentratesMargin() = runBlocking<Unit> {
        repo.faucet(me)
        repo.split(me, 1, 100 * usd)
        val before = repo.snapshot(me.owner)
        val p = before.event(1)!!.pAmm(now)
        repo.swap(me, 1, PmAmm.Dir.BuyYes, 100 * usd, 0)
        val s = repo.snapshot(me.owner)
        val a = s.accounts[1L]!!
        assertEquals(0, a.bal[1])
        // About 1/p dollars of YES$ per dollar spent, give or take fees and price impact.
        val yes = a.bal[0] / 1e6
        assertTrue(yes > 100 + 100 * (1 / p - 1) * 0.9 && yes < 100 + 100 / p, "yes=$yes p=$p")
        assertTrue(s.event(1)!!.pAmm(now) > p)
    }

    @Test fun flashEventResolvesAndLands() = runBlocking<Unit> {
        repo.faucet(me)
        val slot = Background.flashSlot(now)
        val id = Background.FLASH_BASE_ID + slot
        repo.split(me, id, 50 * usd)
        repo.trade(me, id, World.Yes, 0, Perp.sizeFor(100 * usd, Background.price(Asset.SOL, now)), 100)
        repo.trade(me, id, World.No, 0, -Perp.sizeFor(100 * usd, Background.price(Asset.SOL, now)), 100)
        now = (slot + 1) * Background.FLASH_SLOT + 5
        val s = repo.snapshot(me.owner)
        val e = s.event(id)!!
        assertEquals(EventStatus.Resolved, e.status)
        val win = e.outcome!!
        val before = s.accounts[id]!!
        val winSize = before.pos[win.index][0].size
        assertFailsWith<UserFacingException> { repo.trade(me, id, win.other, 0, 1_000, 100) }
        repo.land(me, id)
        val after = repo.snapshot(me.owner)
        val real = after.accounts[0L]!!
        assertEquals(winSize, real.pos[0][Asset.SOL.id].size)
        assertEquals(before.pos[win.index][0].entry, real.pos[0][Asset.SOL.id].entry)
        assertTrue(after.accounts[id]!!.landed)
        assertEquals(before.bal[win.index] - Perp.bpsOf(before.bal[win.index], 2), real.bal[0])
    }

    @Test fun ticketPreviewAgreesWithEngine() = runBlocking<Unit> {
        repo.faucet(me)
        repo.split(me, 1, 100 * usd)
        val s = repo.snapshot(me.owner)
        val pv = Ticket.preview(s, Ticket.Input(1, 0, World.Yes, Side.Long, 50 * usd, 5.0, 0.05))!!
        assertTrue(pv.ok, pv.problem)
        assertTrue(pv.liqSpot!! < s.spot(Asset.SOL) / 1e6)
        assertTrue(pv.pnlAtTarget > 0)
        assertEquals(100 * usd, pv.otherWorldBalance)
        repo.trade(me, 1, World.Yes, 0, pv.size, 100)
        val a = repo.snapshot(me.owner).accounts[1L]!!
        assertEquals(pv.size, a.pos[0][0].size)
        assertEquals(pv.fill, a.pos[0][0].entry)
        val tooBig = Ticket.preview(s, Ticket.Input(1, 0, World.Yes, Side.Long, 150 * usd, 10.0, 0.05))!!
        assertTrue(!tooBig.ok)
    }

    @Test fun stateSurvivesRestart() = runBlocking<Unit> {
        repo.faucet(me)
        repo.split(me, 2, 10 * usd)
        val again = FakeRepository(store) { now }
        assertEquals(10 * usd, again.snapshot(me.owner).accounts[2L]!!.bal[0])
    }

    @Test fun liquidatesWhenEquityFallsBelowMaintenance() = runBlocking<Unit> {
        // Find the deepest peak-to-trough fall of simulated SOL over 30 days and open a 19x long at the peak.
        val start = now
        val prices = (0..30 * 144).map { start + it * 600L to Background.price(Asset.SOL, start + it * 600L) }
        var peak = prices[0]; var best = 0.0; var bestPeak = prices[0]; var bestTrough = prices[0]
        prices.forEach { pt ->
            if (pt.second > peak.second) peak = pt
            val fall = 1 - pt.second.toDouble() / peak.second
            if (fall > best) { best = fall; bestPeak = peak; bestTrough = pt }
        }
        assertTrue(best > 0.03, "simulated SOL should fall 3% at some point in a month (fell ${best * 100}%)")
        now = bestPeak.first
        repo.faucet(me)
        repo.split(me, 0, 10 * usd)
        repo.trade(me, 0, World.Yes, Asset.SOL.id, Perp.sizeFor(190 * usd, bestPeak.second), 200) // 19x in Reality
        assertTrue(repo.snapshot(me.owner).accounts[0L]!!.pos[0][Asset.SOL.id].size > 0)
        now = bestTrough.first
        val a = repo.snapshot(me.owner).accounts[0L]!!
        assertEquals(0, a.pos[0][Asset.SOL.id].size, "the keeper rule closes the world below maintenance")
        assertTrue(a.bal[0] in 0 until 10 * usd)
    }
}
