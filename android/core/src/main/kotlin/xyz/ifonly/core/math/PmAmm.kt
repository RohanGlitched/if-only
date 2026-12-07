package xyz.ifonly.core.math

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.sqrt

/**
 * Paradigm's pm-AMM (Moallemi and Robinson, 2024), dynamic version, as specified in PROGRAM-SPEC.md.
 *
 * Reserves x = YES$, y = NO$ (6dp integer units), liquidity L in the same units.
 * Invariant: (y−x)·Φ((y−x)/L) + L·φ((y−x)/L) − y = 0. P(YES) = Φ((y−x)/L).
 */
object PmAmm {
    const val MAX_ITERS = 60
    const val TOL = 1e-12
    const val L_FLOOR = 0.01
    const val MAX_SWAP_RESERVE_MULT = 4L

    /**
     * When swaps stop (program Event::swap_cutoff): close_ts, and for oracle events also the last quarter
     * of the pool's life, between 60 s and 2 h before resolve_ts.
     */
    fun swapCutoff(oracleEvent: Boolean, closeTs: Long, resolveTs: Long, poolT0: Long, minLead: Long = 0): Long {
        if (!oracleEvent) return closeTs
        val life = (resolveTs - poolT0).coerceAtLeast(0)
        val lead = maxOf((life / 4).coerceIn(60, 7_200), 60, minLead)
        return minOf(closeTs, resolveTs - lead)
    }

    /**
     * v3 swap fee in bps at [now] (Config::swap_fee_at): the base fee rises linearly over the pool's life by
     * [rampPct] percent of itself, capped at [maxBps]; the ramp is off when either is 0.
     */
    fun swapFeeAt(baseBps: Int, rampPct: Int, maxBps: Int, poolT0: Long, resolveTs: Long, now: Long): Int {
        if (rampPct == 0 || maxBps == 0) return baseBps
        val life = (resolveTs - poolT0).let { if (it > 0) it else 1 }
        val elapsed = (now - poolT0).coerceIn(0, life)
        val f = baseBps + (baseBps.toLong() * rampPct * elapsed / (100L * life)).toInt()
        val cap = maxOf(maxBps, baseBps)
        return minOf(f, cap)
    }

    enum class Dir(val code: Int) { BuyYes(0), BuyNo(1) }

    /** L_t = L0·sqrt((T − t)/(T − t0)), floored at 1% of L0; L0 before t0. Mirrors pmamm.rs. */
    fun liquidityAt(l0: Double, t0: Long, resolveTs: Long, now: Long): Double {
        val floor = l0 * L_FLOOR
        if (now <= t0) return l0
        if (now >= resolveTs || resolveTs <= t0) return floor
        val l = l0 * sqrt((resolveTs - now).toDouble() / (resolveTs - t0).toDouble())
        return if (l < floor) floor else l
    }

    fun g(u: Double) = u * Normal.cdf(u) + Normal.pdf(u)
    fun h(u: Double) = Normal.pdf(u) - u * Normal.cdf(-u)

    /** Reserves (x, y) that price the pool at p0 with liquidity L. */
    fun init(p0: Double, l: Double): Pair<Double, Double> {
        val u = Normal.inv(p0)
        val y = l * g(u)
        return (y - l * u) to y
    }

    fun price(x: Double, y: Double, l: Double): Double = if (l > 0) Normal.cdf((y - x) / l) else 0.5

    /** Invariant residual; zero for a valid pool. */
    fun invariant(x: Double, y: Double, l: Double): Double {
        val z = (y - x) / l
        return (y - x) * Normal.cdf(z) + l * Normal.pdf(z) - y
    }

    data class Decayed(val x: Double, val y: Double, val l: Double, val releasedX: Double, val releasedY: Double)

    /** Scales reserves from L_old to L_new at the same u (same price); the release goes back to the LP. */
    fun decay(x: Double, y: Double, lOld: Double, lNew: Double): Decayed {
        if (!(lNew < lOld) || !(lOld > 0)) return Decayed(x, y, lOld, 0.0, 0.0)
        val k = lNew / lOld
        val nx = x * k
        val ny = y * k
        return Decayed(nx, ny, lNew, x - nx, y - ny)
    }

    /** Integer decay exactly as the program does it (truncating casts). */
    data class IntDecay(val x: Long, val y: Long, val l: Double, val releasedX: Long, val releasedY: Long)

    fun decayInt(x: Long, y: Long, lLast: Double, lT: Double): IntDecay {
        if (!(lT < lLast) || !(lLast > 0)) return IntDecay(x, y, lLast, 0, 0)
        val r = lT / lLast
        val nx = minOf((x.toDouble() * r).toLong(), x)
        val ny = minOf((y.toDouble() * r).toLong(), y)
        return IntDecay(nx, ny, lT, x - nx, y - ny)
    }

    /** Solves g(z) = target by Newton with a bisection safeguard (same steps as pmamm.rs). */
    fun solveG(target: Double, start: Double): Double? {
        if (!(target > 0) || !target.isFinite()) return null
        var lo = -40.0
        var hi = target + 1.0
        var z = if (start > lo && start < hi) start else 0.5 * (lo + hi)
        repeat(MAX_ITERS) {
            val f = g(z) - target
            if (f == 0.0) return z
            if (f < 0) lo = z else hi = z
            val d = Normal.cdf(z)
            var next = if (d > 0) z - f / d else Double.NaN
            if (!(next > lo && next < hi)) next = 0.5 * (lo + hi)
            val step = next - z
            z = next
            if (abs(step) <= TOL * max(1.0, abs(z))) return z
        }
        return null
    }

    /** Solves h(z) = target (h decreasing, h' = −Φ(−z)). */
    fun solveH(target: Double, start: Double): Double? {
        if (!(target > 0) || !target.isFinite()) return null
        var lo = -target - 1.0
        var hi = 40.0
        var z = if (start > lo && start < hi) start else 0.5 * (lo + hi)
        repeat(MAX_ITERS) {
            val f = h(z) - target
            if (f == 0.0) return z
            if (f > 0) lo = z else hi = z
            val d = Normal.cdf(-z)
            var next = if (d > 0) z + f / d else Double.NaN
            if (!(next > lo && next < hi)) next = 0.5 * (lo + hi)
            val step = next - z
            z = next
            if (abs(step) <= TOL * max(1.0, abs(z))) return z
        }
        return null
    }

    /** Integer swap result as the program computes it; null where the program would reject. */
    data class IntSwap(val out: Long, val x: Long, val y: Long)

    fun swapInt(x: Long, y: Long, l: Double, dir: Dir, delta: Long): IntSwap? {
        if (!(l > 0) || x == 0L || y == 0L) return null
        if (!(delta.toDouble() / l <= 50.0)) return null
        val u0 = (y.toDouble() - x.toDouble()) / l
        return if (dir == Dir.BuyYes) {
            val y2 = Math.addExact(y, delta)
            val z = solveG(y2.toDouble() / l, u0) ?: return null
            val x2 = y2.toDouble() - l * z
            if (!(x2 >= 1.0)) return null
            val raw = x.toDouble() - x2
            val out = if (raw > 0) raw.toLong() else 0
            if (out >= x) return null
            IntSwap(out, x - out, y2)
        } else {
            val x2 = Math.addExact(x, delta)
            val z = solveH(x2.toDouble() / l, u0) ?: return null
            val y2 = x2.toDouble() + l * z
            if (!(y2 >= 1.0)) return null
            val raw = y.toDouble() - y2
            val out = if (raw > 0) raw.toLong() else 0
            if (out >= y) return null
            IntSwap(out, x2, y - out)
        }
    }

    /** Integer pool as the program stores it (pool_x, pool_y, pool_l0, pool_t0, pool_l_last). */
    data class Pool(val x: Long, val y: Long, val l0: Double, val t0: Long, val lastL: Double, val resolveTs: Long) {
        fun lAt(now: Long) = liquidityAt(l0, t0, resolveTs, now)

        /** Decay keeps u, so the price is Φ((y − x)/L_last) at any time. */
        fun price(@Suppress("UNUSED_PARAMETER") now: Long): Double = price(x.toDouble(), y.toDouble(), lastL)
        val u: Double get() = (y - x) / lastL
        val isEmpty get() = x == 0L || y == 0L
    }

    data class Quote(
        val dir: Dir,
        val amountIn: Long,
        val fee: Long,
        val out: Long,
        val priceBefore: Double,
        val priceAfter: Double,
        /** Received per dollar paid. */
        val rate: Double,
        val pool: Pool,
        val releasedX: Long,
        val releasedY: Long,
    )

    /**
     * The swap as the program runs it (calc_swap): time decay, fee off the input, safeguarded Newton,
     * output rounded down. Null where the program would reject (SwapTooLarge, PoolEmpty).
     */
    fun quote(pool: Pool, dir: Dir, amountIn: Long, feeBps: Int, now: Long): Quote? {
        if (amountIn <= 0 || pool.isEmpty) return null
        val d = decayInt(pool.x, pool.y, pool.lastL, pool.lAt(now))
        // The program caps the input at MAX_SWAP_RESERVE_MULT x the decayed reserves (SwapTooLarge).
        if (amountIn.toBigInteger() > MAX_SWAP_RESERVE_MULT.toBigInteger() * (d.x.toBigInteger() + d.y.toBigInteger())) return null
        val fee = amountIn * feeBps / 10_000
        val r = swapInt(d.x, d.y, d.l, dir, amountIn - fee) ?: return null
        return Quote(
            dir, amountIn, fee, r.out,
            priceBefore = price(d.x.toDouble(), d.y.toDouble(), d.l),
            priceAfter = price(r.x.toDouble(), r.y.toDouble(), d.l),
            rate = r.out.toDouble() / amountIn,
            pool = pool.copy(x = r.x, y = r.y, lastL = d.l),
            releasedX = d.releasedX, releasedY = d.releasedY,
        )
    }

    /** Pool seeded at p0 with L0, as create_event does (init_reserves truncates). */
    fun seed(p0: Double, l0: Double, t0: Long, resolveTs: Long): Pool {
        val (x, y) = init(p0, l0)
        return Pool(x.toLong(), y.toLong(), l0, t0, l0, resolveTs)
    }

    /** Probability to 6dp as the program reports it. */
    fun toPpm(p: Double): Long {
        val v = p * 1_000_000.0
        return when {
            v <= 0 -> 0
            v >= 1_000_000.0 -> 1_000_000
            else -> (v + 0.5).toLong()
        }
    }
}
