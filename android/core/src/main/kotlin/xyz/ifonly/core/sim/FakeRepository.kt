package xyz.ifonly.core.sim

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import xyz.ifonly.core.data.Actor
import xyz.ifonly.core.data.Repository
import xyz.ifonly.core.data.TxResult
import xyz.ifonly.core.math.Normal
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.DataSource
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.EventKind
import xyz.ifonly.core.model.EventStatus
import xyz.ifonly.core.model.Market
import xyz.ifonly.core.model.Oracle
import xyz.ifonly.core.model.ProgramConfig
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.UserFacingException
import xyz.ifonly.core.model.World
import xyz.ifonly.core.model.WorldAccount
import xyz.ifonly.core.util.Fmt
import kotlin.math.abs

/** Where the simulator keeps the user's state between launches. */
interface StateStore {
    fun load(): String?
    fun save(json: String)
}

class MemoryStore : StateStore {
    private var s: String? = null
    override fun load() = s
    override fun save(json: String) { s = json }
}

@Serializable
data class SimPos(var size: Long = 0, var entry: Long = 0)

@Serializable
data class SimAccount(
    val eventId: Long,
    val bal: MutableList<Long> = mutableListOf(0, 0),
    val pos: MutableList<MutableList<SimPos>> = mutableListOf(MutableList(3) { SimPos() }, MutableList(3) { SimPos() }),
    var landed: Boolean = false,
    val realized: MutableList<Long> = mutableListOf(0, 0),
    var fees: Long = 0,
)

@Serializable
data class SimWallet(
    var usdc: Long = 0,
    var lamports: Long = 0,
    val accounts: MutableMap<Long, SimAccount> = mutableMapOf(),
)

@Serializable
data class SimState(
    val wallets: MutableMap<String, SimWallet> = mutableMapOf(),
    /** Net size the device's traders added, by "event:world:market". */
    val userSkew: MutableMap<String, Long> = mutableMapOf(),
    /** Shift in the pool's u from the device's swaps, by event. */
    val poolShift: MutableMap<Long, Double> = mutableMapOf(),
)

/**
 * A complete on-device simulation of the If Only program: the same pm-AMM, skew pricing, margin,
 * liquidation and landing rules, over a deterministic background market (see [Background]).
 */
class FakeRepository(
    private val store: StateStore = MemoryStore(),
    private val clock: () -> Long = { System.currentTimeMillis() / 1000 },
) : Repository {
    override val source = DataSource.Simulated
    val config = ProgramConfig()

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }
    private val mutex = Mutex()
    private val state: SimState = store.load()?.let { runCatching { json.decodeFromString(SimState.serializer(), it) }.getOrNull() } ?: SimState()

    private fun persist() = store.save(json.encodeToString(SimState.serializer(), state))

    // ------------------------------------------------------------ catalogue

    private fun specs(now: Long, owner: String?): List<Background.Spec> {
        val slot = Background.flashSlot(now)
        val flashIds = mutableSetOf(slot, slot - 1, slot - 2)
        state.wallets.values.forEach { w -> w.accounts.keys.filter { it >= Background.FLASH_BASE_ID }.forEach { flashIds += it - Background.FLASH_BASE_ID } }
        return Background.fixed + flashIds.sortedDescending().map { Background.flash(it) }
    }

    private fun spec(id: Long, now: Long): Background.Spec? = when {
        id >= Background.FLASH_BASE_ID -> Background.flash(id - Background.FLASH_BASE_ID).takeIf { it.createdTs <= now }
        else -> Background.fixed.firstOrNull { it.id == id }
    }

    private fun key(e: Long, w: Int, m: Int) = "$e:$w:$m"
    private fun user(e: Long, w: Int, m: Int) = state.userSkew[key(e, w, m)] ?: 0L

    private fun realityMarkets(now: Long) = Asset.entries.map { a ->
        val sc = Background.skewScale(a)
        Market(
            a, sc,
            listOf(Background.realitySkew(a, now) + user(0, 0, a.id), 0L),
            listOf(Background.oi(a.id * 7L + 1, now, sc), 0), listOf(Background.oi(a.id * 7L + 2, now, sc), 0),
            listOf(Background.oi(a.id * 7L + 3, now, sc) * 40, 0),
        )
    }

    private fun realityEvent(now: Long) = Event(
        id = 0, address = "reality", question = "Reality", category = "Perps", sourceUrl = "Pyth",
        kind = EventKind.Reality, condAsset = null, condCmp = 0, condThreshold = 0,
        closeTs = Long.MAX_VALUE, resolveTs = 0, createdTs = 0,
        status = EventStatus.Resolved, outcome = World.Yes,
        markets = realityMarkets(now), vaultBal = listOf(2_500_000L * 1_000_000, 0), pool = null,
        totalSplit = 2_500_000L * 1_000_000, poolVolume = 0, traders = 412, trades = 18_204, feesTotal = listOf(9_120L * 1_000_000, 0),
    )

    private fun event(s: Background.Spec, now: Long): Event {
        val resolved = now >= s.resolveTs
        val t = minOf(now, s.resolveTs)
        val outcome = if (resolved) Background.outcome(s) else null
        val markets = s.markets.mapIndexed { m, a ->
            val sc = s.skewScale[m]
            val skew = World.entries.map { w ->
                // After resolution the losing world freezes; the winner keeps trading (reduce-only).
                val bt = if (resolved && w != outcome) s.resolveTs else t
                Background.skew(s, m, w, bt) + user(s.id, w.index, m)
            }
            Market(
                a, sc, skew,
                World.entries.map { w -> Background.oi(s.id * 31 + m * 2 + w.index, t, sc) },
                World.entries.map { w -> Background.oi(s.id * 37 + m * 2 + w.index, t, sc) },
                World.entries.map { w -> Background.oi(s.id * 41 + m * 2 + w.index, t, sc) * 25 },
            )
        }
        val age = ((t - s.createdTs).coerceAtLeast(0) / 60).toInt()
        val traders = if (s.isFlash) 6 + age / 2 else 40 + (age / 90)
        return Event(
            id = s.id, address = "sim-${s.id}", question = s.question, category = s.category, sourceUrl = s.source,
            kind = s.kind, condAsset = s.asset, condCmp = s.cmp, condThreshold = s.threshold,
            closeTs = s.closeTs, resolveTs = s.resolveTs, createdTs = s.createdTs,
            status = if (resolved) EventStatus.Resolved else EventStatus.Open, outcome = outcome,
            markets = markets, vaultBal = listOf((s.l0 * 2).toLong(), (s.l0 * 2).toLong()),
            pool = Background.pool(s, t, state.poolShift[s.id] ?: 0.0),
            totalSplit = (s.l0 * 2.4).toLong() + traders * 180_000_000L,
            poolVolume = traders * 260_000_000L, traders = traders, trades = traders * 7L,
            feesTotal = listOf(traders * 1_400_000L, traders * 1_100_000L),
        )
    }

    private fun oracles(now: Long) = Asset.entries.associateWith { a ->
        val p = Background.price(a, now)
        Oracle(a, p, p / 2500, now - now % 2, Background.history(a, now))
    }

    // ------------------------------------------------------------ reads

    override suspend fun snapshot(owner: String?): Snapshot = mutex.withLock {
        val now = clock()
        val oracles = oracles(now)
        val events = listOf(realityEvent(now)) + specs(now, owner).map { event(it, now) }
        val byId = events.associateBy { it.id }
        val wallet = owner?.let { state.wallets[it] }
        if (wallet != null && liquidate(wallet, byId, oracles)) persist()
        Snapshot(
            now = now, config = config, oracles = oracles, events = events,
            accounts = wallet?.accounts?.mapValues { (_, a) -> a.toModel(owner) } ?: emptyMap(),
            usdc = wallet?.usdc ?: 0, lamports = wallet?.lamports ?: 0, source = source,
        )
    }

    private fun SimAccount.toModel(owner: String) = WorldAccount(
        eventId, owner, bal.toList(), pos.map { row -> row.map { Perp.Position(it.size, it.entry) } }, landed, realized.toList(), fees,
    )

    private fun holdings(a: SimAccount, e: Event, w: World, oracles: Map<Asset, Oracle>, m: Int = -1, replace: Perp.Position? = null, skewDelta: Long = 0) =
        e.markets.mapIndexed { k, mk ->
            val p = if (k == m && replace != null) replace else a.pos[w.index][k].let { Perp.Position(it.size, it.entry) }
            Perp.Holding(p.size, p.entry, oracles[mk.asset]!!.price, mk.skew[w.index] + if (k == m) skewDelta else 0, mk.skewScale)
        }

    private fun risk(bal: Long, hs: List<Perp.Holding>, e: Event) = Perp.worldRisk(bal, hs, config.im(e.isReality), config.mm(e.isReality))

    /** Closes any world whose equity fell below maintenance, as the keeper would. */
    private fun liquidate(wallet: SimWallet, events: Map<Long, Event>, oracles: Map<Asset, Oracle>): Boolean {
        var changed = false
        wallet.accounts.values.forEach { a ->
            val e = events[a.eventId] ?: return@forEach
            if (a.landed) return@forEach
            World.entries.forEach { w ->
                if (e.outcome != null && w != e.outcome) return@forEach
                if (e.isReality && w == World.No) return@forEach
                val hs = holdings(a, e, w, oracles)
                // v2: liquidatable when oracle equity < MM + closing impact; positions close at fill.
                if (!risk(a.bal[w.index], hs, e).liquidatable) return@forEach
                hs.forEachIndexed { m, l ->
                    if (l.size == 0L) return@forEachIndexed
                    val exit = Perp.exitPrice(l.spot, l.skew, l.size, l.skewScale)
                    val pnl = Perp.pnl(l.size, l.entry, exit)
                    val penalty = Perp.bpsOf(Perp.notional(l.size, exit), config.liqPenaltyBps)
                    a.bal[w.index] += pnl - penalty
                    a.realized[w.index] += pnl
                    state.userSkew.merge(key(a.eventId, w.index, m), -l.size, Long::plus)
                    a.pos[w.index][m] = SimPos()
                }
                a.bal[w.index] = a.bal[w.index].coerceAtLeast(0)
                changed = true
            }
        }
        return changed
    }

    // ------------------------------------------------------------ writes

    private fun wallet(owner: String) = state.wallets.getOrPut(owner) { SimWallet() }
    private fun fail(msg: String): Nothing = throw UserFacingException(msg)

    private suspend fun <T> write(owner: String, block: (SimWallet, Long) -> T): T = mutex.withLock {
        val r = block(wallet(owner), clock())
        persist()
        r
    }

    private fun account(w: SimWallet, eventId: Long) = w.accounts.getOrPut(eventId) { SimAccount(eventId) }

    override suspend fun faucet(actor: Actor): TxResult = write(actor.owner) { w, _ ->
        if (w.usdc >= 50_000L * 1_000_000) fail("You already hold plenty of practice dollars. Spend some first.")
        w.usdc += 1_000L * 1_000_000
        w.lamports = maxOf(w.lamports, 50_000_000)
        TxResult("Added 1,000 practice dollars")
    }

    override suspend fun split(actor: Actor, eventId: Long, usdc: Long): TxResult = write(actor.owner) { w, now ->
        if (usdc <= 0) fail("Enter an amount above zero.")
        if (w.usdc < usdc) fail("You have ${Fmt.usd(w.usdc)} in your wallet. Get practice dollars from the faucet, or split less.")
        val e = eventModel(eventId, now)
        val a = account(w, eventId)
        if (a.landed) fail("This event already landed. Deposit into Reality instead.")
        w.usdc -= usdc
        if (e.isOpen && !e.isReality) {
            a.bal[0] += usdc; a.bal[1] += usdc
            TxResult("Split ${Fmt.usd(usdc)} into ${Fmt.usd(usdc)} YES$ and ${Fmt.usd(usdc)} NO$")
        } else {
            val win = e.outcome ?: World.Yes
            a.bal[win.index] += usdc
            TxResult("Deposited ${Fmt.usd(usdc)}")
        }
    }

    override suspend fun merge(actor: Actor, eventId: Long, usdc: Long): TxResult = write(actor.owner) { w, now ->
        if (usdc <= 0) fail("Enter an amount above zero.")
        val e = eventModel(eventId, now)
        val a = w.accounts[eventId] ?: fail("You have nothing in this event yet.")
        val oracles = oracles(now)
        val worlds = if (e.isOpen && !e.isReality) World.entries else listOf(e.outcome ?: World.Yes)
        worlds.forEach { wd ->
            if (a.bal[wd.index] < usdc) fail("You have ${Fmt.usd(a.bal[wd.index])} ${wd.dollar}. Merge at most that.")
            val r = risk(a.bal[wd.index] - usdc, holdings(a, e, wd, oracles), e)
            val free = risk(a.bal[wd.index], holdings(a, e, wd, oracles), e).free
            if (!r.marginOk) fail("Your ${wd.label} world positions need that margin. Free: ${Fmt.usd(free.coerceAtLeast(0))}.")
        }
        worlds.forEach { a.bal[it.index] -= usdc }
        w.usdc += usdc
        TxResult(if (worlds.size == 2) "Merged ${Fmt.usd(usdc)} back into dollars" else "Withdrew ${Fmt.usd(usdc)}")
    }

    override suspend fun swap(actor: Actor, eventId: Long, dir: PmAmm.Dir, amountIn: Long, minOut: Long): TxResult = write(actor.owner) { w, now ->
        val s = spec(eventId, now) ?: fail("That event isn't listed.")
        val ev = eventModel(eventId, now)
        if (!ev.swapsOpen(now)) fail("Odds trading closed for this event. Oracle events stop swaps in the last quarter of their life.")
        if (amountIn <= 0) fail("Enter an amount above zero.")
        val a = account(w, eventId)
        val inW = if (dir == PmAmm.Dir.BuyYes) World.No else World.Yes
        if (a.bal[inW.index] < amountIn) fail("You have ${Fmt.usd(a.bal[inW.index])} ${inW.dollar}. Split more dollars first.")
        val pool = Background.pool(s, now, state.poolShift[eventId] ?: 0.0)
        val q = PmAmm.quote(pool, dir, amountIn, config.swapFeeBps, now) ?: fail("That swap is too large for the pool. Try a smaller amount.")
        if (q.out < minOut) fail("The odds moved. Check the new price and try again.")
        val e = eventModel(eventId, now)
        if (!risk(a.bal[inW.index] - amountIn, holdings(a, e, inW, oracles(now)), e).marginOk) fail("Your ${inW.label} world positions need that margin. Close some first.")
        a.bal[inW.index] -= amountIn
        a.bal[inW.other.index] += q.out
        val uNew = (q.pool.y - q.pool.x) / q.pool.lastL
        val uBg = Normal.inv(Background.pBackground(s, now))
        state.poolShift[eventId] = uNew - uBg
        TxResult("Swapped ${Fmt.usd(amountIn)} ${inW.dollar} for ${Fmt.usd(q.out)} ${inW.other.dollar}")
    }

    override suspend fun trade(actor: Actor, eventId: Long, world: World, marketIdx: Int, sizeDelta: Long, maxSlippageBps: Int): TxResult =
        write(actor.owner) { w, now ->
            if (sizeDelta == 0L) fail("Enter a size above zero.")
            val e = eventModel(eventId, now)
            val a = account(w, eventId)
            val cur = a.pos[world.index][marketIdx]
            val reducing = Perp.isReducing(cur.size, cur.size + sizeDelta)
            when {
                e.isReality -> if (world != World.Yes) fail("Reality has one world.")
                e.isOpen -> if (now >= e.closeTs && !reducing) fail("Trading in this event's worlds has closed. You can still reduce positions.")
                else -> {
                    if (world != e.outcome) fail("The ${world.label} world didn't happen; its positions are void.")
                    if (a.landed) fail("Your positions already landed. Trade them in Reality.")
                    if (!reducing) fail("This event resolved. Land your positions to keep trading them.")
                }
            }
            val mk = e.markets.getOrNull(marketIdx) ?: fail("That market isn't in this event.")
            val spot = Background.price(mk.asset, now)
            val skew = mk.skew[world.index]
            val newSkew = skew + sizeDelta
            val overCap = abs(newSkew).toBigInteger() * 10_000.toBigInteger() > mk.skewScale.toBigInteger() * config.maxPremiumBps.toBigInteger()
            if (overCap && abs(newSkew) > abs(skew)) {
                fail("That size moves this world's price too far. Try a smaller size.")
            }
            val fill = Perp.fill(spot, skew, mk.skewScale, sizeDelta)
            val mark = Perp.mark(spot, skew, mk.skewScale)
            if (abs(fill - mark) * 10_000 / mark > maxSlippageBps) fail("The price moved past your slippage limit. Try again.")
            val res = Perp.apply(Perp.Position(cur.size, cur.entry), sizeDelta, fill)
            val fee = Perp.bpsOf(Perp.notional(sizeDelta, fill), config.takerFeeBps)
            val newBal = a.bal[world.index] + res.realized - fee
            // Margin check after the trade, at the new marks, unless it only reduces risk.
            if (!reducing) {
                if (Perp.notional(sizeDelta, fill) < Perp.MIN_NOTIONAL) fail("The smallest new position is $1.")
                val r = risk(newBal, holdings(a, e, world, oracles(now), marketIdx, res.position, sizeDelta), e)
                if (!r.marginOk) {
                    val what = if (e.isReality) "dollars" else world.dollar
                    fail("Not enough $what for this size. You need ${Fmt.usd(-r.free)} more margin. ${if (e.isReality) "Deposit more" else "Split or buy $what"} first.")
                }
            }
            a.bal[world.index] = newBal
            a.realized[world.index] += res.realized
            a.fees += fee
            a.pos[world.index][marketIdx] = SimPos(res.position.size, res.position.entry)
            state.userSkew.merge(key(eventId, world.index, marketIdx), sizeDelta, Long::plus)
            val side = if (sizeDelta > 0) "long" else "short"
            val where = if (e.isReality) "" else " in the ${world.label} world"
            TxResult("Filled $side ${Fmt.size(abs(sizeDelta), mk.asset)} at ${Fmt.price(fill, mk.asset)}$where")
        }

    override suspend fun land(actor: Actor, eventId: Long): TxResult = write(actor.owner) { w, now ->
        val e = eventModel(eventId, now)
        val win = e.outcome ?: fail("This event hasn't resolved yet.")
        if (e.isReality) fail("Reality positions are already real.")
        val a = w.accounts[eventId] ?: fail("You have nothing in this event.")
        if (a.landed) fail("Already landed.")
        val real = account(w, 0)
        val moved = a.bal[win.index]
        val fee = Perp.bpsOf(moved, config.landFeeBps)
        real.bal[0] += moved - fee
        var n = 0
        e.markets.forEachIndexed { m, mk ->
            val p = a.pos[win.index][m]
            if (p.size == 0L) return@forEachIndexed
            val r = real.pos[0][mk.asset.id]
            val res = Perp.apply(Perp.Position(r.size, r.entry), p.size, p.entry)
            real.pos[0][mk.asset.id] = SimPos(res.position.size, res.position.entry)
            real.bal[0] += res.realized
            state.userSkew.merge(key(eventId, win.index, m), -p.size, Long::plus)
            state.userSkew.merge(key(0, 0, mk.asset.id), p.size, Long::plus)
            n++
        }
        a.bal[0] = 0; a.bal[1] = 0
        a.pos.forEach { row -> row.indices.forEach { row[it] = SimPos() } }
        a.landed = true
        a.fees += fee
        TxResult(if (n > 0) "Landed ${Fmt.usd(moved - fee)} and $n position${if (n > 1) "s" else ""} in Reality" else "Landed ${Fmt.usd(moved - fee)} in Reality")
    }

    private fun eventModel(id: Long, now: Long): Event =
        if (id == 0L) realityEvent(now) else event(spec(id, now) ?: fail("That event isn't listed."), now)
}
