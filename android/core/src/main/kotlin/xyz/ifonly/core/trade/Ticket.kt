package xyz.ifonly.core.trade

import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.model.WorldAccount
import xyz.ifonly.core.util.Fmt
import kotlin.math.abs
import kotlin.math.roundToLong

enum class Side { Long, Short }

/** What a trade does in each world, before it is sent. Shared by the app's ticket and the tests. */
object Ticket {
    data class Input(
        val eventId: Long,
        val marketIdx: Int,
        val world: World,
        val side: Side,
        /** Margin in the world's dollars (6dp). */
        val margin: Long,
        val leverage: Double,
        /** Target move of the oracle price for the P&L preview, e.g. 0.05 for +5%. */
        val targetMove: Double,
    )

    data class Preview(
        val size: Long,
        val notional: Long,
        val fill: Long,
        val mark: Long,
        val spot: Long,
        val fee: Long,
        val priceImpactBps: Long,
        val targetSpot: Long,
        val pnlAtTarget: Long,
        /** Oracle price at which this world's equity hits maintenance; null if it can't. */
        val liqSpot: Double?,
        val liqDistance: Double?,
        val equityAfter: Long,
        val imAfter: Long,
        val available: Long,
        val otherWorldBalance: Long?,
        val problem: String?,
    ) {
        val ok get() = problem == null
    }

    fun available(s: Snapshot, e: Event, w: World, acct: WorldAccount?): Long {
        if (acct == null) return 0
        val legs = legs(s, e, w, acct)
        return (Perp.equity(acct.bal[w.index], legs) - Perp.requirement(legs, s.config.im(e.isReality))).coerceAtLeast(0)
    }

    fun legs(s: Snapshot, e: Event, w: World, acct: WorldAccount): List<Perp.Leg> = e.markets.mapIndexed { m, mk ->
        val p = acct.positions(w).getOrNull(m) ?: Perp.Position()
        Perp.Leg(p.size, p.entry, mk.mark(s.spot(mk.asset), w))
    }

    fun preview(s: Snapshot, input: Input): Preview? {
        val e = s.event(input.eventId) ?: return null
        val mk = e.markets.getOrNull(input.marketIdx) ?: return null
        val w = input.world
        val spot = s.spot(mk.asset)
        if (spot <= 0) return null
        val acct = s.accounts[e.id]
        val mark = mk.mark(spot, w)
        val notional = (input.margin * input.leverage).roundToLong()
        val sign = if (input.side == Side.Long) 1 else -1
        val size = sign * Perp.sizeFor(notional, mark)
        val fill = mk.fill(spot, w, size)
        val fee = Perp.bpsOf(Perp.notional(size, fill), s.config.takerFeeBps)
        val impact = if (mark > 0) abs(fill - mark) * 10_000 / mark else 0

        // The world after the trade.
        val bal = (acct?.bal?.get(w.index) ?: 0L) - fee
        val existing = acct?.positions(w) ?: emptyList()
        val legs = e.markets.mapIndexed { m, x ->
            val p = existing.getOrNull(m) ?: Perp.Position()
            val sk = x.skew[w.index] + if (m == input.marketIdx) size else 0
            val pos = if (m == input.marketIdx) Perp.apply(p, size, fill).position else p
            Perp.Leg(pos.size, pos.entry, Perp.mark(s.spot(x.asset), sk, x.skewScale))
        }
        val realized = if (existing.getOrNull(input.marketIdx) != null) Perp.apply(existing[input.marketIdx], size, fill).realized else 0
        val eq = Perp.equity(bal + realized, legs)
        val im = Perp.requirement(legs, s.config.im(e.isReality))
        val avail = if (acct != null) available(s, e, w, acct) else 0

        val newSkew = mk.skew[w.index] + size
        val liqMark = Perp.liquidationMark(bal + realized, legs, input.marketIdx, s.config.mm(e.isReality))
        val liqSpot = liqMark?.let { Perp.oracleForMark(it, newSkew, mk.skewScale) / 1e6 }
        val liqDistance = liqSpot?.let { (it - spot / 1e6) / (spot / 1e6) }

        val targetSpot = (spot * (1 + input.targetMove)).roundToLong()
        val targetMark = Perp.mark(targetSpot, newSkew, mk.skewScale)
        val pnl = Perp.pnl(size, fill, targetMark)

        val problem = when {
            input.margin <= 0 -> "Enter an amount."
            !e.isReality && !e.tradingOpen(s.now) && e.isOpen -> "Trading in this event's worlds has closed."
            !e.isReality && e.outcome != null && e.outcome != w -> "The ${w.label} world didn't happen."
            !e.isReality && e.outcome != null -> "This event resolved. Land your positions to keep trading."
            !e.isReality && input.leverage > s.config.maxLeverage + 1e-9 -> "Leverage is capped at ${Fmt.lev(s.config.maxLeverage)} before the event."
            input.leverage > s.config.maxLeverageReality + 1e-9 -> "Leverage is capped at ${Fmt.lev(s.config.maxLeverageReality)}."
            abs(newSkew) > abs(mk.skew[w.index]) &&
                abs(newSkew).toBigInteger() * 10_000.toBigInteger() > mk.skewScale.toBigInteger() * s.config.maxPremiumBps.toBigInteger() ->
                "That size moves this world's price too far. Try a smaller size."
            eq < im -> "Not enough ${if (e.isReality) "dollars" else w.dollar}. You need ${Fmt.usd(im - eq)} more."
            else -> null
        }
        return Preview(
            size = size, notional = Perp.notional(size, fill), fill = fill, mark = mark, spot = spot, fee = fee,
            priceImpactBps = impact, targetSpot = targetSpot, pnlAtTarget = pnl, liqSpot = liqSpot, liqDistance = liqDistance,
            equityAfter = eq, imAfter = im, available = avail,
            otherWorldBalance = if (e.isReality) null else acct?.bal?.get(w.other.index) ?: 0,
            problem = problem,
        )
    }

    /** pm-AMM quote for "Buy odds": spend [amountIn] of one world's dollars for the other's. */
    fun swapQuote(s: Snapshot, e: Event, dir: PmAmm.Dir, amountIn: Long): PmAmm.Quote? {
        val pool = e.pool ?: return null
        if (amountIn <= 0 || !e.tradingOpen(s.now)) return null
        return runCatching { PmAmm.quote(pool, dir, amountIn, s.config.swapFeeBps, s.now) }.getOrNull()
    }

    /** Value of a world for a portfolio row: balance plus unrealized P&L. */
    fun worldEquity(s: Snapshot, e: Event, w: World, acct: WorldAccount): Long =
        Perp.equity(acct.bal[w.index], legs(s, e, w, acct))

    data class LegView(val marketIdx: Int, val world: World, val size: Long, val entry: Long, val mark: Long, val pnl: Long, val liqSpot: Double?, val liqDistance: Double?)

    fun legViews(s: Snapshot, e: Event, acct: WorldAccount): List<LegView> {
        val worlds = if (e.isReality) listOf(World.Yes) else World.entries
        return worlds.flatMap { w ->
            val legs = legs(s, e, w, acct)
            legs.mapIndexedNotNull { m, l ->
                if (l.size == 0L) return@mapIndexedNotNull null
                val mk = e.markets[m]
                val liqMark = Perp.liquidationMark(acct.bal[w.index], legs, m, s.config.mm(e.isReality))
                val liq = liqMark?.let { Perp.oracleForMark(it, mk.skew[w.index], mk.skewScale) / 1e6 }
                val spot = s.spot(mk.asset) / 1e6
                LegView(m, w, l.size, l.entry, l.mark, Perp.pnl(l.size, l.entry, l.mark), liq, liq?.let { (it - spot) / spot })
            }
        }
    }
}
