package xyz.ifonly.core.sim

import xyz.ifonly.core.math.Normal
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.EventKind
import xyz.ifonly.core.model.PriceSample
import xyz.ifonly.core.model.World
import kotlin.math.PI
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.roundToLong
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The deterministic "rest of the market" for the simulator: oracle prices, other traders' skew and the
 * pool's drift are pure functions of time, so every phone (and every test) sees the same market.
 */
object Background {
    const val FLASH_SLOT = 600L
    const val FLASH_BASE_ID = 1_000_000L
    const val HISTORY_STEP = 30L
    const val HISTORY_LEN = 128

    private val base = mapOf(Asset.SOL to 186.40, Asset.BTC to 97_250.0, Asset.ETH to 3_480.0)
    private val phase = mapOf(Asset.SOL to 0.3, Asset.BTC to 1.7, Asset.ETH to 2.9)

    /** splitmix64 hash to [-1, 1]. */
    fun noise(seed: Long, n: Long): Double {
        var z = seed * -0x61c8864680b583ebL + n * 0x2545F4914F6CDD1DL
        z = (z xor (z ushr 30)) * -0x40a7b892e31b1a47L
        z = (z xor (z ushr 27)) * -0x6b2fb644ecceee15L
        z = z xor (z ushr 31)
        return (z ushr 11).toDouble() / (1L shl 53) * 2 - 1
    }

    /** Smooth value noise: cosine interpolation between hashed knots. */
    private fun smooth(seed: Long, x: Double): Double {
        val i = floor(x).toLong()
        val f = x - i
        val w = (1 - kotlin.math.cos(f * PI)) / 2
        return noise(seed, i) * (1 - w) + noise(seed, i + 1) * w
    }

    /** Oracle price in 6dp USD at time t (seconds). */
    fun price(a: Asset, t: Long): Long {
        val h = t / 3600.0
        val p = phase[a]!!
        val s = a.id.toLong() + 11
        val x = 0.021 * sin(2 * PI * h / 31.0 + p) +
            0.012 * sin(2 * PI * h / 7.3 + 2 * p) +
            0.006 * sin(2 * PI * h / 2.1 + 3 * p) +
            0.0035 * smooth(s, t / 900.0) +
            0.0018 * smooth(s * 7, t / 120.0) +
            0.0007 * smooth(s * 13, t / 20.0)
        return (base[a]!! * (1 + x) * 1e6).roundToLong()
    }

    fun history(a: Asset, now: Long): List<PriceSample> {
        val last = now - now % HISTORY_STEP
        return (HISTORY_LEN - 1 downTo 0).map { k -> val ts = last - k * HISTORY_STEP; PriceSample(ts, price(a, ts)) } +
            PriceSample(now, price(a, now))
    }

    /** One event in the simulated catalogue. */
    data class Spec(
        val id: Long,
        val question: String,
        val category: String,
        val source: String,
        val kind: EventKind,
        val asset: Asset?,
        val cmp: Int,
        val threshold: Long,
        val createdTs: Long,
        val closeTs: Long,
        val resolveTs: Long,
        val p0: Double,
        val l0: Double,
        val markets: List<Asset>,
        /** Impact (C_yes − C_no)/S per market. */
        val impact: List<Double>,
        /** Scale for skew, per market (asset units, 6dp). */
        val skewScale: List<Long>,
    ) {
        val isFlash get() = id >= FLASH_BASE_ID
    }

    fun skewScale(a: Asset): Long = when (a) {
        Asset.SOL -> 200_000L * 1_000_000
        Asset.BTC -> 1_000L * 1_000_000
        Asset.ETH -> 40_000L * 1_000_000
    }

    private fun utc(y: Int, m: Int, d: Int, hh: Int, mm: Int = 0): Long =
        java.time.LocalDateTime.of(y, m, d, hh, mm).toEpochSecond(java.time.ZoneOffset.UTC)

    private const val L0 = 400_000.0 * 1_000_000

    /** Long-running events. Times are fixed dates, so the catalogue is the same on every phone. */
    val fixed: List<Spec> = listOf(
        Spec(
            1, "Will the Fed cut rates at its December meeting?", "Macro", "federalreserve.gov",
            EventKind.Manual, null, 0, 0,
            utc(2026, 11, 20, 0), utc(2026, 12, 16, 18), utc(2026, 12, 16, 19), 0.62, L0,
            listOf(Asset.SOL, Asset.BTC), listOf(0.061, 0.034), listOf(skewScale(Asset.SOL), skewScale(Asset.BTC)),
        ),
        Spec(
            2, "Will SOL close the year above $200?", "Crypto", "Pyth SOL/USD",
            EventKind.Oracle, Asset.SOL, 0, 200_000_000,
            utc(2026, 11, 28, 0), utc(2026, 12, 31, 23, 0), utc(2026, 12, 31, 23, 59), 0.38, L0,
            listOf(Asset.SOL, Asset.ETH), listOf(0.118, 0.041), listOf(skewScale(Asset.SOL), skewScale(Asset.ETH)),
        ),
        Spec(
            3, "Will BTC trade above $100,000 on December 20?", "Crypto", "Pyth BTC/USD",
            EventKind.Oracle, Asset.BTC, 0, 100_000_000_000,
            utc(2026, 12, 1, 0), utc(2026, 12, 20, 11), utc(2026, 12, 20, 12), 0.33, L0,
            listOf(Asset.BTC, Asset.SOL), listOf(0.052, 0.047), listOf(skewScale(Asset.BTC), skewScale(Asset.SOL)),
        ),
        Spec(
            4, "Will US CPI for November print below 2.8%?", "Macro", "bls.gov",
            EventKind.Manual, null, 0, 0,
            utc(2026, 11, 25, 0), utc(2026, 12, 10, 13), utc(2026, 12, 10, 13, 30), 0.47, L0,
            listOf(Asset.ETH, Asset.SOL), listOf(0.038, 0.044), listOf(skewScale(Asset.ETH), skewScale(Asset.SOL)),
        ),
        Spec(
            5, "Will ETH outperform BTC over the week to December 14?", "Crypto", "Pyth ETH/USD, BTC/USD",
            EventKind.Manual, null, 0, 0,
            utc(2026, 12, 7, 0), utc(2026, 12, 14, 23), utc(2026, 12, 14, 23, 59), 0.51, L0,
            listOf(Asset.ETH), listOf(0.072), listOf(skewScale(Asset.ETH)),
        ),
    )

    /** A ten-minute SOL event, so resolution and landing can be watched live. */
    fun flash(slot: Long): Spec {
        val start = slot * FLASH_SLOT
        val k = (price(Asset.SOL, start) / 10_000) * 10_000 // to the cent
        val end = start + FLASH_SLOT
        val hhmm = java.time.Instant.ofEpochSecond(end).atOffset(java.time.ZoneOffset.UTC).toLocalTime().toString().take(5)
        return Spec(
            FLASH_BASE_ID + slot,
            "Will SOL be above $${"%,.2f".format(k / 1e6)} at $hhmm UTC?", "Ten-minute", "Pyth SOL/USD",
            EventKind.Oracle, Asset.SOL, 0, k,
            start, end - 60, end, 0.5, 60_000.0 * 1_000_000,
            listOf(Asset.SOL), listOf(0.006), listOf(skewScale(Asset.SOL)),
        )
    }

    fun flashSlot(now: Long) = now / FLASH_SLOT

    /** Background probability of YES at time t (before any of the user's swaps). */
    fun pBackground(s: Spec, t: Long): Double {
        val tt = t.coerceIn(s.createdTs, s.resolveTs)
        return when {
            s.kind == EventKind.Oracle && s.asset != null -> {
                val spot = price(s.asset, tt).toDouble()
                val tau = (s.resolveTs - tt).coerceAtLeast(1).toDouble()
                val vol = if (s.isFlash) 0.004 else 0.012 // per sqrt(hour)
                val sigma = vol * sqrt(tau / 3600.0)
                val d = ln(spot / s.threshold) / sigma.coerceAtLeast(1e-6)
                Normal.cdf((if (s.cmp == 0) d else -d).coerceIn(-3.2, 3.2))
            }
            else -> {
                val u0 = Normal.inv(s.p0)
                val drift = 0.22 * sin(2 * PI * tt / 86_400.0 * 1.3 + s.id) + 0.12 * smooth(s.id * 31, tt / 1800.0)
                Normal.cdf(u0 + drift)
            }
        }.coerceIn(0.02, 0.98)
    }

    fun outcome(s: Spec): World {
        if (s.kind == EventKind.Oracle && s.asset != null) {
            val p = price(s.asset, s.resolveTs)
            val yes = if (s.cmp == 0) p >= s.threshold else p < s.threshold
            return if (yes) World.Yes else World.No
        }
        val p = pBackground(s, s.resolveTs - 1)
        return if ((noise(s.id, 99) + 1) / 2 < p) World.Yes else World.No
    }

    /**
     * Other traders' skew in market [m] of event [s], for world [w]. Premiums satisfy p·π_yes + (1−p)·π_no ≈ 0
     * around the background odds, with a small gap so the "odds two ways" disagree a little, as real ones do.
     */
    fun skew(s: Spec, m: Int, w: World, t: Long): Long {
        val p = pBackground(s, t)
        val gap = 0.035 * smooth(s.id * 17 + m, t / 1500.0)
        val pp = (p + gap).coerceIn(0.03, 0.97)
        val impact = s.impact[m] * (1 + 0.08 * smooth(s.id * 5 + m, t / 3000.0))
        val pi = if (w == World.Yes) (1 - pp) * impact else -pp * impact
        return (pi * s.skewScale[m]).roundToLong()
    }

    /** Reality markets' background skew: small and mean-reverting. */
    fun realitySkew(a: Asset, t: Long): Long = (0.0015 * smooth(a.id * 3L + 101, t / 600.0) * skewScale(a)).roundToLong()

    fun oi(seed: Long, t: Long, scale: Long): Long = ((0.06 + 0.02 * smooth(seed, t / 2400.0)) * scale).roundToLong()

    /** Background pool for the event at time t: seeded at p0, reshaped to the background odds, decayed. */
    fun pool(s: Spec, t: Long, userShift: Double): PmAmm.Pool {
        val l = PmAmm.liquidityAt(s.l0, s.createdTs, s.resolveTs, t)
        val u = Normal.inv(pBackground(s, t)) + userShift
        val y = l * (u * Normal.cdf(u) + Normal.pdf(u))
        val x = y - l * u
        return PmAmm.Pool(floor(x).toLong(), floor(y).toLong(), s.l0, s.createdTs, l, s.resolveTs)
    }
}
