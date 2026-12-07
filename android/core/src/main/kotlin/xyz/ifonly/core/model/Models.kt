package xyz.ifonly.core.model

import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm

/** World index: YES = 0, NO = 1, as on chain. */
enum class World(val index: Int, val label: String, val dollar: String) {
    Yes(0, "YES", "YES$"),
    No(1, "NO", "NO$");

    val other: World get() = if (this == Yes) No else Yes

    companion object {
        fun of(i: Int) = if (i == 0) Yes else No
    }
}

enum class Asset(val id: Int, val symbol: String, val title: String, val decimals: Int) {
    SOL(0, "SOL", "Solana", 2),
    BTC(1, "BTC", "Bitcoin", 0),
    ETH(2, "ETH", "Ether", 2);

    companion object {
        fun of(id: Int) = entries.firstOrNull { it.id == id } ?: SOL
    }
}

enum class EventKind { Oracle, Manual, Reality }
enum class EventStatus { Open, Resolved, Landed }

data class ProgramConfig(
    val takerFeeBps: Int = 6,
    val swapFeeBps: Int = 30,
    val landFeeBps: Int = 2,
    val imBps: Int = 1000,
    val mmBps: Int = 500,
    val imBpsReality: Int = 500,
    val mmBpsReality: Int = 250,
    val feeVaultPct: Int = 70,
    val feeProtocolPct: Int = 20,
    val feeCreatorPct: Int = 10,
    val liqPenaltyBps: Int = 100,
    val maxPremiumBps: Int = 1500,
    val usdcMint: String? = null,
    /** Price age limit for every read (600 s on devnet). */
    val maxStaleness: Long = 600,
    /** Tighter age limit for risk-increasing actions (default 120 s). */
    val stalenessRisk: Long = 120,
    /** Largest conf/price for risk-increasing actions (default 2%). */
    val maxConfBps: Int = 200,
) {
    val maxLeverage get() = 10_000.0 / imBps
    val maxLeverageReality get() = 10_000.0 / imBpsReality
    fun im(reality: Boolean) = if (reality) imBpsReality else imBps
    fun mm(reality: Boolean) = if (reality) mmBpsReality else mmBps
}

data class PriceSample(val ts: Long, val price: Long)

data class Oracle(
    val asset: Asset,
    val price: Long,
    val conf: Long,
    val publishTs: Long,
    val history: List<PriceSample>,
) {
    fun age(now: Long) = (now - publishTs).coerceAtLeast(0)
    /** Risk-increasing actions need a fresh, tight price (program staleness_risk and conf_bps). */
    fun freshForRisk(now: Long, c: ProgramConfig) = age(now) <= c.stalenessRisk && conf * 10_000 <= price * c.maxConfBps
}

data class Market(
    val asset: Asset,
    val skewScale: Long,
    /** Per world [YES, NO]. */
    val skew: List<Long>,
    val oiLong: List<Long>,
    val oiShort: List<Long>,
    val volume: List<Long>,
) {
    fun mark(spot: Long, w: World) = Perp.mark(spot, skew[w.index], skewScale)
    fun premium(w: World) = Perp.premium(skew[w.index], skewScale)
    fun fill(spot: Long, w: World, q: Long) = Perp.fill(spot, skew[w.index], skewScale, q)
}

data class Event(
    val id: Long,
    val address: String,
    val question: String,
    val category: String,
    val sourceUrl: String,
    val kind: EventKind,
    val condAsset: Asset?,
    /** 0 means price ≥ threshold, 1 means price < threshold. */
    val condCmp: Int,
    val condThreshold: Long,
    val closeTs: Long,
    val resolveTs: Long,
    val createdTs: Long,
    val status: EventStatus,
    val outcome: World?,
    val markets: List<Market>,
    val vaultBal: List<Long>,
    val pool: PmAmm.Pool?,
    val totalSplit: Long,
    val poolVolume: Long,
    val traders: Int,
    val trades: Long,
    val feesTotal: List<Long>,
    /** When the resolution transaction ran (0 while open). */
    val resolvedTs: Long = 0,
) {
    val isReality get() = kind == EventKind.Reality
    val isOpen get() = status == EventStatus.Open
    fun tradingOpen(now: Long) = isOpen && now < closeTs

    /** Swaps stop here: close_ts, and for oracle events the last quarter of the pool's life. */
    val swapCutoff: Long get() = PmAmm.swapCutoff(kind == EventKind.Oracle, closeTs, resolveTs, pool?.t0 ?: createdTs)
    fun swapsOpen(now: Long) = isOpen && !isReality && now < swapCutoff

    /** For this long after resolution only the owner may land (LAND_OWNER_WINDOW). */
    val ownerLandUntil: Long get() = resolvedTs + 600

    /** P(YES) from the pm-AMM, or 1/0 once resolved. */
    fun pAmm(now: Long): Double = when {
        outcome != null -> if (outcome == World.Yes) 1.0 else 0.0
        pool == null -> 0.5
        else -> pool.price(now)
    }

    /** P(YES) implied by the branch perps of the first market, if the premiums disagree in sign. */
    fun pPerp(): Double? = markets.firstOrNull()?.let { Perp.impliedP(it.premium(World.Yes), it.premium(World.No)) }

    /** Event impact C_yes − C_no on the first market's asset. */
    fun impact(spot: Long): Pair<Long, Double>? = markets.firstOrNull()?.let { Perp.impact(spot, it.skew[0], it.skew[1], it.skewScale) }

    val primaryAsset: Asset get() = markets.firstOrNull()?.asset ?: Asset.SOL
}

data class WorldAccount(
    val eventId: Long,
    val owner: String,
    /** Conditional dollars per world (6dp). For Reality, only index 0 is used. */
    val bal: List<Long>,
    /** [world][market]. */
    val pos: List<List<Perp.Position>>,
    val landed: Boolean,
    val realizedPnl: List<Long>,
    val feesPaid: Long,
) {
    fun positions(w: World) = pos.getOrNull(w.index) ?: emptyList()
    val hasPositions get() = pos.any { row -> row.any { it.isOpen } }
    val isEmpty get() = bal.all { it == 0L } && !hasPositions
}

/** Everything the screens need, read at one moment. */
data class Snapshot(
    val now: Long,
    val config: ProgramConfig,
    val oracles: Map<Asset, Oracle>,
    val events: List<Event>,
    val accounts: Map<Long, WorldAccount>,
    /** Wallet's test USDC (6dp). */
    val usdc: Long,
    /** Wallet's SOL in lamports. */
    val lamports: Long,
    val source: DataSource,
) {
    fun event(id: Long) = events.firstOrNull { it.id == id }
    fun spot(a: Asset) = oracles[a]?.price ?: 0L
    val reality get() = events.firstOrNull { it.isReality }
    val realityAccount get() = accounts[0L]
}

enum class DataSource { Simulated, Devnet }

/** Errors the screens show as-is: say what happened and how to fix it. */
class UserFacingException(message: String) : Exception(message)
