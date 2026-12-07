package xyz.ifonly.core.data

import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.DataSource
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.PriceSample
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.UserFacingException
import xyz.ifonly.core.model.World
import xyz.ifonly.core.program.IfOnlyProgram
import xyz.ifonly.core.program.ProgramErrors
import xyz.ifonly.core.solana.Anchor
import xyz.ifonly.core.solana.Base58
import xyz.ifonly.core.solana.Instruction
import xyz.ifonly.core.solana.Pubkey
import xyz.ifonly.core.util.Fmt

/**
 * Reads the If Only program on devnet and sends its instructions through the actor's [TxSender].
 */
class ChainRepository(
    private val rpc: Rpc,
    private val api: Api,
    programId: String = IfOnlyProgram.DEVNET_ID,
    private val clock: () -> Long = { System.currentTimeMillis() / 1000 },
) : Repository {
    override val source = DataSource.Devnet
    val program = IfOnlyProgram(Pubkey(programId))

    private var cachedConfig: IfOnlyProgram.ConfigAccount? = null
    private val escrows = HashMap<Long, Pubkey>()
    private val pythAccounts = HashMap<Asset, Pubkey>()
    private var lastEvents: List<Event> = emptyList()
    private var lastSpot: Map<Asset, Long> = emptyMap()

    private suspend fun config(): IfOnlyProgram.ConfigAccount =
        cachedConfig ?: (rpc.account(program.config.toBase58())?.data?.let { program.decodeConfig(it) }
            ?: throw UserFacingException("The If Only program isn't set up on devnet yet. Switch to simulated markets in Settings."))
            .also { cachedConfig = it }

    /**
     * One getMultipleAccounts call per refresh: config, oracles, Pyth updates, every event (ids come
     * from config.next_event_id) and the owner's world account in each (PDAs), the owner's USDC account
     * and the owner's own lamports. No getProgramAccounts, so public devnet RPC does not throttle it.
     */
    override suspend fun snapshot(owner: String?): Snapshot {
        val known = config()
        val now = clock()
        val nEvents = known.nextEventId.coerceIn(1, 40)
        val ownerKey = owner?.let { Pubkey(it) }
        val keys = ArrayList<String>()
        keys += program.config.toBase58()
        Asset.entries.forEach { keys += program.oracle(it.id).toBase58() }
        Asset.entries.forEach { keys += pyth(it).toBase58() }
        val eventIds = (0 until nEvents).toList()
        eventIds.forEach { keys += program.event(it).toBase58() }
        if (ownerKey != null) {
            eventIds.forEach { keys += program.acct(it, ownerKey).toBase58() }
            keys += Pubkey.ata(ownerKey, known.usdcMint, known.tokenProgram).toBase58()
            keys += ownerKey.toBase58()
        }
        val infos = rpc.accounts(keys)
        var i = 0
        val cfg = infos[i++]?.data?.let { program.decodeConfig(it) }?.also { cachedConfig = it } ?: known
        val oracleAccts = Asset.entries.map { infos[i++]?.data?.let { d -> runCatching { program.decodeOracle(d) }.getOrNull() } }
        val pythInfos = Asset.entries.map { infos[i++] }
        oracleAccts.filterNotNull().forEach { pythAccounts[Asset.of(it.assetId)] = it.pythAccount }

        // A fresh Pyth read beats the oracle's cache when the keeper hasn't sampled recently.
        val oracles = Asset.entries.mapNotNull { a ->
            val cached = oracleAccts[a.id]?.let { program.toOracle(it) }
            val live = pythInfos[a.id]?.takeIf { it.owner == xyz.ifonly.core.solana.Programs.PYTH_RECEIVER.toBase58() }?.data?.let { IfOnlyProgram.parsePyth(it) }
            when {
                cached == null && live == null -> null
                cached == null -> a to xyz.ifonly.core.model.Oracle(a, live!!.first, live.second, live.third, emptyList())
                live != null && live.third > cached.publishTs ->
                    a to cached.copy(price = live.first, conf = live.second, publishTs = live.third, history = cached.history + PriceSample(live.third, live.first))
                else -> a to cached
            }
        }.toMap()

        val events = eventIds.mapNotNull { id ->
            val info = infos[i++] ?: return@mapNotNull null
            runCatching { program.decodeEvent(program.event(id).toBase58(), info.data) }.getOrNull()
        }.onEach { escrows[it.model.id] = it.escrow }
            .map { it.model }
            .sortedWith(compareBy<Event> { if (it.isReality) 0 else 1 }.thenBy { if (it.isOpen) 0 else 1 }.thenBy { it.resolveTs })
        lastEvents = events
        lastSpot = oracles.mapValues { it.value.price }

        var accounts = emptyMap<Long, xyz.ifonly.core.model.WorldAccount>()
        var usdc = 0L
        var lamports = 0L
        if (ownerKey != null) {
            accounts = eventIds.mapNotNull { infos[i++]?.data?.let { d -> runCatching { program.decodeWorldAccount(d).model }.getOrNull() } }
                .associateBy { it.eventId }
            // SPL / Token-2022 account: mint 32, owner 32, then amount u64.
            usdc = infos[i++]?.data?.takeIf { it.size >= 72 }?.let { xyz.ifonly.core.solana.BorshReader(it, 64).u64() } ?: 0L
            lamports = infos[i++]?.lamports ?: 0L
        }
        return Snapshot(now, cfg.params, oracles, events, accounts, usdc, lamports, source)
    }

    // ------------------------------------------------------------------ writes

    private fun pyth(a: Asset) = pythAccounts[a] ?: IfOnlyProgram.PYTH_DEVNET[a]!!

    private suspend fun event(id: Long): Event =
        lastEvents.firstOrNull { it.id == id }
            ?: rpc.account(program.event(id).toBase58())?.data?.let { program.decodeEvent(program.event(id).toBase58(), it).also { e -> escrows[id] = e.escrow }.model }
            ?: throw UserFacingException("That event isn't on devnet.")

    private suspend fun hasAccount(eventId: Long, owner: Pubkey) = rpc.account(program.acct(eventId, owner).toBase58()) != null

    /** [cu]: compute limit; swaps get the relay's cap (600k) because the solver can run long near p ≈ 0 or 1. */
    private suspend fun send(actor: Actor, label: String, ixs: List<Instruction>, cu: Int = 400_000): String {
        val sender = actor.sender ?: throw UserFacingException("Connect a wallet first.")
        return try {
            sender.send(label, listOf(IfOnlyProgram.computeUnitLimit(cu)) + ixs)
        } catch (e: RpcException) {
            throw UserFacingException(explain(e))
        }
    }

    /** Turns "custom program error: 0x1772" into the program's own message. */
    fun explain(e: RpcException): String {
        val hex = Regex("custom program error: 0x([0-9a-fA-F]+)").find(e.message + " " + e.logs.joinToString(" "))?.groupValues?.get(1)
        val code = hex?.toInt(16) ?: Regex("\"Custom\":(\\d+)").find(e.message ?: "")?.groupValues?.get(1)?.toInt()
        val msg = code?.let { ProgramErrors.message(it) }
        return msg?.let { "$it." } ?: (e.message ?: "The transaction failed.")
    }

    override suspend fun faucet(actor: Actor): TxResult {
        // Program v3: the relayer pays world-account rent (open_account_v2, land_v2), so no SOL is needed.
        val sig = api.faucet(actor.owner, rent = false)
        return TxResult("Added 1,000 practice dollars", sig)
    }

    /** The owner's USDC account, plus a create instruction if it doesn't exist yet (the faucet usually made it). */
    private suspend fun usdcIxs(actor: Actor, owner: Pubkey): Pair<Pubkey, List<Instruction>> {
        val cfg = config()
        val payer = actor.sender?.feePayer()?.let { Pubkey(it) } ?: owner
        val (ata, ix) = IfOnlyProgram.createAtaIdempotent(payer, owner, cfg.usdcMint, cfg.tokenProgram)
        return ata to if (rpc.account(ata.toBase58()) == null) listOf(ix) else emptyList()
    }

    private suspend fun escrow(id: Long): Pubkey = escrows[id] ?: run { event(id); escrows[id] ?: program.escrow(id) }

    /** open_account_v2 with the relayer as rent payer (practice and phone wallets alike); the owner if no relayer. */
    private suspend fun openIfNeeded(actor: Actor, eventId: Long, owner: Pubkey): List<Instruction> {
        if (hasAccount(eventId, owner)) return emptyList()
        val payer = actor.sender?.feePayer()?.let { Pubkey(it) } ?: owner
        return listOf(program.openAccountV2(owner, payer, eventId))
    }

    override suspend fun split(actor: Actor, eventId: Long, usdc: Long): TxResult {
        val owner = Pubkey(actor.owner)
        val cfg = config()
        val (ata, pre) = usdcIxs(actor, owner)
        val ixs = pre + openIfNeeded(actor, eventId, owner) +
            program.split(owner, eventId, escrow(eventId), ata, cfg.usdcMint, cfg.tokenProgram, usdc)
        val sig = send(actor, "Split", ixs)
        val e = event(eventId)
        return TxResult(if (e.isOpen && !e.isReality) "Split ${Fmt.usd(usdc)} into YES$ and NO$" else "Deposited ${Fmt.usd(usdc)}", sig)
    }

    override suspend fun merge(actor: Actor, eventId: Long, usdc: Long): TxResult {
        val owner = Pubkey(actor.owner)
        val cfg = config()
        val e = event(eventId)
        val (ata, pre) = usdcIxs(actor, owner)
        val sig = send(
            actor, "Merge",
            pre + program.merge(owner, eventId, escrow(eventId), ata, cfg.usdcMint, cfg.tokenProgram, usdc, program.priceAccounts(e.markets, pyth = ::pyth)),
        )
        return TxResult(if (e.isOpen && !e.isReality) "Merged ${Fmt.usd(usdc)} back into dollars" else "Withdrew ${Fmt.usd(usdc)}", sig)
    }

    override suspend fun swap(actor: Actor, eventId: Long, dir: PmAmm.Dir, amountIn: Long, minOut: Long): TxResult {
        val owner = Pubkey(actor.owner)
        val e = event(eventId)
        val sig = send(actor, "Buy odds", openIfNeeded(actor, eventId, owner) + program.swap(owner, eventId, dir, amountIn, minOut, program.priceAccounts(e.markets, pyth = ::pyth)), cu = 600_000)
        val (inW, outW) = if (dir == PmAmm.Dir.BuyYes) World.No to World.Yes else World.Yes to World.No
        return TxResult("Swapped ${Fmt.usd(amountIn)} ${inW.dollar} for ${outW.dollar}", sig)
    }

    override suspend fun trade(actor: Actor, eventId: Long, world: World, marketIdx: Int, sizeDelta: Long, maxSlippageBps: Int): TxResult {
        val owner = Pubkey(actor.owner)
        val e = event(eventId)
        val sig = send(
            actor, "Trade",
            openIfNeeded(actor, eventId, owner) + program.tradeV2(owner, eventId, world, marketIdx, sizeDelta, worstPrice(e, world, marketIdx, sizeDelta, maxSlippageBps), program.priceAccounts(e.markets, pyth = ::pyth)),
        )
        val side = if (sizeDelta > 0) "long" else "short"
        val where = if (e.isReality) "" else " in the ${world.label} world"
        return TxResult("Opened $side ${Fmt.size(kotlin.math.abs(sizeDelta), e.markets[marketIdx].asset)}$where", sig)
    }

    /** trade_v2's bound: the program's fill at the last read, moved against us by the user's tolerance. */
    private fun worstPrice(e: Event, w: World, m: Int, q: Long, toleranceBps: Int): Long {
        val mk = e.markets[m]
        val spot = lastSpot[mk.asset] ?: throw UserFacingException("Prices are still loading. Try again in a moment.")
        return Perp.worstPrice(mk.fill(spot, w, q), q, toleranceBps)
    }

    override suspend fun land(actor: Actor, eventId: Long): TxResult {
        val owner = Pubkey(actor.owner)
        val cfg = config()
        // land_v2: the owner cranks (only the owner may land in the first 10 minutes) and the relayer pays for a
        // new Reality account. Price accounts: Reality's, or the event's own for creator-funded events (cash-settled).
        val e = event(eventId)
        val win = e.outcome ?: throw UserFacingException("This event hasn't resolved yet.")
        val payer = actor.sender?.feePayer()?.let { Pubkey(it) } ?: owner
        val acct = rpc.account(program.acct(eventId, owner).toBase58())?.data?.let { program.decodeWorldAccount(it).model }
            ?: throw UserFacingException("You have nothing in this event.")
        val noPositions = acct.positions(win).none { it.isOpen }
        // v4: with no winning positions, pass the owner's USDC account as remaining account 0 and the balance
        // (less the land fee) is paid straight to the wallet; no Reality account is created.
        val remaining = if (noPositions && acct.bal[win.index] > 0) {
            listOf(xyz.ifonly.core.solana.AccountMeta.w(Pubkey.ata(owner, cfg.usdcMint, cfg.tokenProgram)))
        } else {
            program.priceAccounts(if (e.creatorFunded) e.markets else event(0).markets, pyth = ::pyth)
        }
        val sig = send(actor, "Land", listOf(program.landV2(owner, payer, owner, eventId, escrow(eventId), escrow(0), cfg.usdcMint, cfg.tokenProgram, remaining)))
        if (noPositions && acct.bal[win.index] > 0) {
            val paid = acct.bal[win.index] - Perp.bpsOf(acct.bal[win.index], cachedConfig?.params?.landFeeBps ?: 2)
            return TxResult("Paid ${Fmt.usd(paid)} to your wallet", sig)
        }
        return TxResult("Landed your winning world in Reality", sig)
    }
}
