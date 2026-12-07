package xyz.ifonly.core.math

import java.math.BigInteger
import kotlin.math.abs
import kotlin.math.sign

/**
 * Branch-perp math in the program's fixed point (USD and sizes 6dp, prices 6dp per whole unit).
 * Products go through BigInteger, as the program uses i128. Division truncates toward zero like Rust.
 */
object Perp {
    const val ONE = 1_000_000L
    const val BPS = 10_000L

    private fun b(v: Long) = BigInteger.valueOf(v)

    /** mark = S·(skew_scale + skew)/skew_scale, truncated (perp.rs `mark`). */
    fun mark(spot: Long, skew: Long, skewScale: Long): Long =
        (b(spot) * (b(skewScale) + b(skew)) / b(skewScale)).toLong()

    /** Fill for signed size q: S·(2·ss + 2·skew + q)/(2·ss), truncated (perp.rs `fill_price`). */
    fun fill(spot: Long, skew: Long, skewScale: Long, q: Long): Long {
        val ss2 = b(2) * b(skewScale)
        return (b(spot) * (ss2 + b(2) * b(skew) + b(q)) / ss2).toLong()
    }

    /** Floor division toward −∞ (perp.rs `div_floor`). */
    fun divFloor(a: BigInteger, d: BigInteger): BigInteger {
        val (q, r) = a.divideAndRemainder(d)
        return if (r.signum() != 0 && (a.signum() < 0) != (d.signum() < 0)) q - BigInteger.ONE else q
    }

    /** Premium π = skew/skew_scale as a fraction. */
    fun premiumPpm(skew: Long, skewScale: Long): Long = (b(skew) * b(ONE) / b(skewScale)).toLong()

    fun premium(skew: Long, skewScale: Long): Double = skew.toDouble() / skewScale

    fun premiumBps(skew: Long, skewScale: Long): Long = (b(skew) * b(BPS) / b(skewScale)).toLong()

    /** pnl = ⌊size·(price − entry)/1e6⌋ (signed size), as the program floors it. */
    fun pnl(size: Long, entry: Long, price: Long): Long = divFloor(b(size) * (b(price) - b(entry)), b(ONE)).toLong()

    fun notional(size: Long, price: Long): Long = (b(abs(size)) * b(price) / b(ONE)).toLong()

    fun bpsOf(amount: Long, bps: Int): Long = (b(amount) * b(bps.toLong()) / b(BPS)).toLong()

    /** Size (6dp asset units) whose notional at [price] is [usd]. */
    fun sizeFor(usd: Long, price: Long): Long = (b(usd) * b(ONE) / b(price)).toLong()

    data class Position(val size: Long = 0, val entry: Long = 0) {
        val isOpen get() = size != 0L
        val isLong get() = size > 0
    }

    data class TradeResult(val position: Position, val realized: Long, val closedSize: Long)

    /**
     * Same direction: weighted entry. Reduce: realize pnl on the closed part. Flip: close, open the rest at fill.
     */
    fun apply(pos: Position, q: Long, fill: Long): TradeResult {
        if (q == 0L) return TradeResult(pos, 0, 0)
        if (pos.size == 0L || pos.size.sign == q.sign) {
            val newSize = pos.size + q
            val entry = ((b(abs(pos.size)) * b(pos.entry) + b(abs(q)) * b(fill)) / b(abs(newSize))).toLong()
            return TradeResult(Position(newSize, entry), 0, 0)
        }
        val closed = minOf(abs(q), abs(pos.size))
        val signedClosed = closed * pos.size.sign
        val realized = pnl(signedClosed, pos.entry, fill)
        val remaining = pos.size + q
        val next = when {
            remaining == 0L -> Position()
            remaining.sign == pos.size.sign -> Position(remaining, pos.entry)
            else -> Position(remaining, fill)
        }
        return TradeResult(next, realized, closed)
    }

    /** One position in one world with the mark it is valued at. */
    data class Leg(val size: Long, val entry: Long, val mark: Long)

    fun upnl(legs: List<Leg>): Long = legs.sumOf { pnl(it.size, it.entry, it.mark) }

    fun equity(balance: Long, legs: List<Leg>): Long = balance + upnl(legs)

    fun requirement(legs: List<Leg>, bps: Int): Long = legs.sumOf { bpsOf(notional(it.size, it.mark), bps) }

    /**
     * The mark at which leg [i] liquidates (equity = maintenance), holding the other legs' marks fixed.
     * Null if the position can't be liquidated by this leg's price alone (e.g. fully covered short? no: any).
     */
    fun liquidationMark(balance: Long, legs: List<Leg>, i: Int, mmBps: Int): Double? {
        val leg = legs[i]
        if (leg.size == 0L) return null
        val others = legs.filterIndexed { j, _ -> j != i }
        val m = mmBps.toDouble() / BPS
        val s = leg.size.toDouble() / ONE
        val e = leg.entry.toDouble()
        val rest = balance.toDouble() + upnl(others) - requirement(others, mmBps)
        val denom = s - abs(s) * m
        if (denom == 0.0) return null
        val p = (s * e - rest) / denom
        return if (p <= 0) null else p
    }

    /** Converts a branch mark back to the oracle price that produces it at the current premium. */
    fun oracleForMark(mark: Double, skew: Long, skewScale: Long): Double = mark / (1 + premium(skew, skewScale))

    /**
     * Probability implied by the branch premiums: p = −π_no/(π_yes − π_no), valid only when the signs differ.
     */
    fun impliedP(piYes: Double, piNo: Double): Double? {
        // Undefined until both worlds carry a premium, and only meaningful when they point opposite ways.
        if (piYes == 0.0 || piNo == 0.0 || piYes.sign == piNo.sign) return null
        val p = -piNo / (piYes - piNo)
        return if (p in 0.0..1.0) p else null
    }

    /** Event impact: C_yes − C_no in dollars (6dp), and as a fraction of spot. */
    fun impact(spot: Long, skewYes: Long, skewNo: Long, skewScale: Long): Pair<Long, Double> {
        val d = mark(spot, skewYes, skewScale) - mark(spot, skewNo, skewScale)
        return d to d.toDouble() / spot
    }

    // ------------------------------------------------------------------ v2 margin (perp.rs world_risk)

    /**
     * One position valued against the oracle and its market's skew. v4: [emaSkew] is the time-weighted skew
     * the liquidation trigger uses, and [bounds] the condition clamp of old events (null = none).
     */
    data class Holding(
        val size: Long, val entry: Long, val spot: Long, val skew: Long, val skewScale: Long,
        val emaSkew: Long = skew, val bounds: LongRange? = null,
    ) {
        fun clamp(px: Long) = bounds?.let { px.coerceIn(it.first, it.last) } ?: px
    }

    const val EMA_SCALE = 100_000_000L

    private fun i32(v: BigInteger): BigInteger = v.max(b(Int.MIN_VALUE.toLong())).min(b(Int.MAX_VALUE.toLong()))

    /** skew/skew_scale in EMA_SCALE fixed point (the program's ema_target). */
    fun emaTarget(skew: Long, skewScale: Long): Long = if (skewScale == 0L) 0 else i32(b(skew) * b(EMA_SCALE) / b(skewScale)).toLong()

    /** v4 sdk emaSkewAt: the stored EMA advanced to [now] by dt/(dt+τ) toward the current skew, as a skew. */
    fun emaSkewAt(skew: Long, skewScale: Long, emaPrem: Int?, emaTs: Long, now: Long, tau: Long): Long {
        if (emaPrem == null || emaTs == 0L) return skew
        var ema = b(emaPrem.toLong())
        if (now > emaTs) {
            val dt = b(now - emaTs)
            val t = b(maxOf(1L, tau))
            val cur = b(emaTarget(skew, skewScale))
            ema = i32(ema + (cur - ema) * dt / (dt + t))
        }
        return (ema * b(skewScale) / b(EMA_SCALE)).toLong()
    }

    /** v4: a liquidation's fill: the worse, for the account, of the live curve exit and the EMA curve exit. */
    fun liquidationFill(h: Holding): Long {
        val live = h.clamp(exitPrice(h.spot, h.skew, h.size, h.skewScale))
        val ema = h.clamp(exitPrice(h.spot, h.emaSkew, h.size, h.skewScale))
        return if (h.size > 0) minOf(live, ema) else maxOf(live, ema)
    }

    /** Exit price of a position: the fill for −size at the current skew. */
    fun exitPrice(spot: Long, skew: Long, size: Long, skewScale: Long): Long = fill(spot, skew, skewScale, -size)

    data class WorldRisk(
        /** Equity at the price that closes each position now. */
        val equity: Long,
        /** Equity at the oracle price. */
        val equityOracle: Long,
        /** v4: equity on the curve at the time-weighted skew; liquidation triggers when this is below [mmEma]. */
        val equityEma: Long,
        val mmEma: Long,
        val im: Long,
        val mm: Long,
        /** Impact of closing everything from zero skew: Σ notional·|size|/(2·skew_scale). */
        val impact: Long,
        val bal: Long,
        val upnl: Long,
        val notional: Long,
        /** min(equity − IM, equityOracle − impact − IM, equityEma − IM), or the balance when flat. */
        val free: Long,
        val liquidatable: Boolean,
    ) {
        val hasPositions get() = notional > 0
        val leverage get() = if (hasPositions && equity > 0) notional.toDouble() / equity else 0.0
        /** The program's margin_ok for a risk-increasing action. */
        val marginOk get() = !hasPositions || free >= 0
    }

    fun worldRisk(bal: Long, holdings: List<Holding>, imBps: Int, mmBps: Int): WorldRisk {
        var upExit = BigInteger.ZERO
        var upOr = BigInteger.ZERO
        var upEma = BigInteger.ZERO
        var im = BigInteger.ZERO
        var mm = BigInteger.ZERO
        var mmEma = BigInteger.ZERO
        var impact = BigInteger.ZERO
        var tot = BigInteger.ZERO
        holdings.filter { it.size != 0L }.forEach { h ->
            val ex = h.clamp(exitPrice(h.spot, h.skew, h.size, h.skewScale))
            val so = h.clamp(h.spot)
            val em = h.clamp(exitPrice(h.spot, h.emaSkew, h.size, h.skewScale))
            upExit += divFloor(b(h.size) * (b(ex) - b(h.entry)), b(ONE))
            upOr += divFloor(b(h.size) * (b(so) - b(h.entry)), b(ONE))
            upEma += divFloor(b(h.size) * (b(em) - b(h.entry)), b(ONE))
            val n = b(abs(h.size)) * b(so) / b(ONE)
            tot += n
            im += n * b(imBps.toLong()) / b(BPS)
            mm += n * b(mmBps.toLong()) / b(BPS)
            mmEma += (b(abs(h.size)) * b(em) / b(ONE)) * b(mmBps.toLong()) / b(BPS)
            impact += n * b(abs(h.size)) / (b(2) * b(h.skewScale))
        }
        val equity = b(bal) + upExit
        val equityOracle = b(bal) + upOr
        val equityEma = b(bal) + upEma
        val has = tot.signum() > 0
        val a = equity - im
        val c = equityOracle - impact - im
        val d = equityEma - im
        return WorldRisk(
            equity = equity.toLong(), equityOracle = equityOracle.toLong(), equityEma = equityEma.toLong(), mmEma = mmEma.toLong(),
            im = im.toLong(), mm = mm.toLong(), impact = impact.toLong(), bal = bal, upnl = upExit.toLong(), notional = tot.toLong(),
            free = if (has) minOf(a, minOf(c, d)).toLong() else bal,
            liquidatable = has && equityEma < mmEma,
        )
    }

    /**
     * v4 (sdk liquidationPrice): the oracle price of holding [i] at which the world becomes liquidatable, the
     * other prices and every skew fixed. Liquidation values positions on the curve at the time-weighted skew,
     * so the answer includes the premium. Null if flat or no positive solution.
     */
    fun liquidationSpot(bal: Long, holdings: List<Holding>, i: Int, mmBps: Int): Double? {
        val h = holdings[i]
        if (h.size == 0L) return null
        val mmr = mmBps / 10_000.0
        // Exit price at the EMA skew as a multiple of S: k = 1 + (2·e − size)/(2·ss).
        fun kOf(o: Holding) = 1 + (2.0 * o.emaSkew - o.size) / (2.0 * o.skewScale)
        var other = 0.0
        var otherReq = 0.0
        holdings.forEachIndexed { k, o ->
            if (k == i || o.size == 0L) return@forEachIndexed
            val px = o.spot * kOf(o)
            other += o.size * (px - o.entry) / 1e6
            otherReq += abs(o.size) * px / 1e6 * mmr
        }
        val size = h.size.toDouble()
        val k = kOf(h)
        val denom = k * (size - abs(size) * mmr) / 1e6
        if (denom == 0.0) return null
        val s = (otherReq - bal - other + size * h.entry / 1e6) / denom
        return if (s > 0) s else null
    }

    /**
     * trade_v2's worst acceptable fill: above the quoted fill for a buy, below it for a sell, by [toleranceBps]
     * (sdk perp.worstPrice).
     */
    fun worstPrice(fill: Long, q: Long, toleranceBps: Int): Long {
        val t = b(toleranceBps.coerceAtLeast(0).toLong())
        return if (q > 0) ((b(fill) * (b(BPS) + t) + b(BPS) - BigInteger.ONE) / b(BPS)).toLong()
        else (b(fill) * (b(BPS) - t.min(b(BPS))) / b(BPS)).toLong().coerceAtLeast(0)
    }

    /** Smallest notional of a risk-increasing trade ($1). */
    const val MIN_NOTIONAL = 1_000_000L

    fun isReducing(oldSize: Long, newSize: Long) = newSize == 0L || (newSize > 0 == oldSize > 0 && abs(newSize) <= abs(oldSize))
}
