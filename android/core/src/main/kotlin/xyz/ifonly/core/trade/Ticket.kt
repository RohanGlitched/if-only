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

/**
 * What a trade does in each world, before it is sent, using the program's v2 margin rules
 * (perp.rs world_risk / margin_ok, mirrored in sdk/src/perp.ts). Shared by the app's ticket and the tests.
 */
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
        /** Oracle price at which this world becomes liquidatable; null if it can't. */
        val liqSpot: Double?,
        val liqDistance: Double?,
        val risk: Perp.WorldRisk,
        val available: Long,
        val otherWorldBalance: Long?,
        val problem: String?,
    ) {
        val ok get() = problem == null
        val equityAfter get() = risk.equity
    }

    /** The account's holdings in world [w], optionally with market [m] replaced by [replace] at skew [skewDelta] more. */
    fun holdings(s: Snapshot, e: Event, w: World, acct: WorldAccount?, m: Int = -1, replace: Perp.Position? = null, skewDelta: Long = 0): List<Perp.Holding> =
        e.markets.mapIndexed { k, mk ->
            val p = if (k == m && replace != null) replace else acct?.positions(w)?.getOrNull(k) ?: Perp.Position()
            // The program updates the EMA with the pre-trade skew before the trade moves it.
            val ema = e.emaSkewAt(w, k, s.now, s.config.emaTau)
            Perp.Holding(p.size, p.entry, s.spot(mk.asset), mk.skew[w.index] + if (k == m) skewDelta else 0, mk.skewScale, ema, e.conditionBounds(w, k))
        }

    fun risk(s: Snapshot, e: Event, w: World, acct: WorldAccount): Perp.WorldRisk =
        Perp.worldRisk(acct.bal[w.index], holdings(s, e, w, acct), s.config.im(e.isReality), s.config.mm(e.isReality))

    /** Margin headroom for new risk (the program's free = min of the exit and oracle tests). */
    fun available(s: Snapshot, e: Event, w: World, acct: WorldAccount?): Long =
        if (acct == null) 0 else risk(s, e, w, acct).free.coerceAtLeast(0)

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
        val impactBps = if (mark > 0) abs(fill - mark) * 10_000 / mark else 0

        val old = acct?.positions(w)?.getOrNull(input.marketIdx) ?: Perp.Position()
        val applied = Perp.apply(old, size, fill)
        val reducing = Perp.isReducing(old.size, applied.position.size)
        val balAfter = (acct?.bal?.get(w.index) ?: 0L) + applied.realized - fee
        val after = holdings(s, e, w, acct, input.marketIdx, applied.position, size)
        val im = s.config.im(e.isReality)
        val mm = s.config.mm(e.isReality)
        val risk = Perp.worldRisk(balAfter, after, im, mm)
        val avail = available(s, e, w, acct)

        val liqSpot = Perp.liquidationSpot(balAfter, after, input.marketIdx, mm)?.let { it / 1e6 }
        val liqDistance = liqSpot?.let { (it - spot / 1e6) / (spot / 1e6) }

        // P&L at the target: oracle moves, the position closes at its exit price there.
        val targetSpot = (spot * (1 + input.targetMove)).roundToLong()
        val newSkew = mk.skew[w.index] + size
        val pnl = Perp.pnl(size, fill, Perp.exitPrice(targetSpot, newSkew, size, mk.skewScale))

        val oracle = s.oracles[mk.asset]
        val overCap = abs(newSkew) > abs(mk.skew[w.index]) &&
            abs(newSkew).toBigInteger() * 10_000.toBigInteger() > mk.skewScale.toBigInteger() * s.config.maxPremiumBps.toBigInteger()
        val problem = when {
            input.margin <= 0 -> "Enter an amount."
            !e.isReality && e.outcome != null && e.outcome != w -> "The ${w.label} world didn't happen."
            !e.isReality && e.outcome != null && !reducing -> "This event resolved. Land your positions to keep trading."
            !e.isReality && e.isOpen && s.now >= e.closeTs && !reducing -> "Trading in this event's worlds has closed. You can still reduce positions."
            !reducing && oracle != null && !oracle.freshForRisk(s.now, s.config) ->
                "${mk.asset.symbol}'s price feed is ${oracle.age(s.now)} s old, so ${mk.asset.symbol} positions can only be reduced until it updates (limit ${s.config.stalenessRisk} s)."
            !e.isReality && input.leverage > s.config.maxLeverage + 1e-9 -> "Leverage is capped at ${Fmt.lev(s.config.maxLeverage)} before the event."
            input.leverage > s.config.maxLeverageReality + 1e-9 -> "Leverage is capped at ${Fmt.lev(s.config.maxLeverageReality)}."
            !reducing && Perp.notional(size, fill) < Perp.MIN_NOTIONAL -> "The smallest new position is $1."
            overCap -> "That size moves this world's price too far. Try a smaller size."
            !reducing && !risk.marginOk ->
                "Not enough ${if (e.isReality) "dollars" else w.dollar}. You need ${Fmt.usd(-risk.free)} more margin at this size."
            else -> null
        }
        return Preview(
            size = size, notional = Perp.notional(size, fill), fill = fill, mark = mark, spot = spot, fee = fee,
            priceImpactBps = impactBps, targetSpot = targetSpot, pnlAtTarget = pnl, liqSpot = liqSpot, liqDistance = liqDistance,
            risk = risk, available = avail,
            otherWorldBalance = if (e.isReality) null else acct?.bal?.get(w.other.index) ?: 0,
            problem = problem,
        )
    }

    /** pm-AMM quote for "Buy odds": spend [amountIn] of one world's dollars for the other's. */
    fun swapQuote(s: Snapshot, e: Event, dir: PmAmm.Dir, amountIn: Long): PmAmm.Quote? {
        val pool = e.pool ?: return null
        if (amountIn <= 0 || !e.swapsOpen(s.now, s.config.swapCutoffMin)) return null
        return runCatching { PmAmm.quote(pool, dir, amountIn, e.swapFeeAt(s.config, s.now), s.now) }.getOrNull()
    }

    /** Value of a world for a portfolio row: balance plus P&L at exit prices. */
    fun worldEquity(s: Snapshot, e: Event, w: World, acct: WorldAccount): Long = risk(s, e, w, acct).equity

    /**
     * One position. [mark] is the exit price (the fill that closes it now) and [pnl] the P&L there;
     * [closeNet] is what closing now pays after the taker fee; [markPnl] is the P&L at the plain mark.
     */
    data class LegView(
        val marketIdx: Int, val world: World, val size: Long, val entry: Long, val mark: Long, val pnl: Long,
        val liqSpot: Double?, val liqDistance: Double?,
        val closeFee: Long = 0, val closeNet: Long = pnl, val markPnl: Long = pnl,
    )

    fun legViews(s: Snapshot, e: Event, acct: WorldAccount): List<LegView> {
        val worlds = if (e.isReality) listOf(World.Yes) else World.entries
        return worlds.flatMap { w ->
            val hs = holdings(s, e, w, acct)
            hs.mapIndexedNotNull { m, h ->
                if (h.size == 0L) return@mapIndexedNotNull null
                val exit = Perp.exitPrice(h.spot, h.skew, h.size, h.skewScale)
                val liq = Perp.liquidationSpot(acct.bal[w.index], hs, m, s.config.mm(e.isReality))?.let { it / 1e6 }
                val spot = h.spot / 1e6
                val pnl = Perp.pnl(h.size, h.entry, exit)
                val fee = Perp.bpsOf(Perp.notional(h.size, exit), s.config.takerFeeBps)
                val markPnl = Perp.pnl(h.size, h.entry, Perp.mark(h.spot, h.skew, h.skewScale))
                LegView(m, w, h.size, h.entry, exit, pnl, liq, liq?.let { (it - spot) / spot }, fee, pnl - fee, markPnl)
            }
        }
    }
}
