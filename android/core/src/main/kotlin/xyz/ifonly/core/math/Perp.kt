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
}
