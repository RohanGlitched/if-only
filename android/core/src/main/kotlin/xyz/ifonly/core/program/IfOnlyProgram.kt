package xyz.ifonly.core.program

import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.EventKind
import xyz.ifonly.core.model.EventStatus
import xyz.ifonly.core.model.Market
import xyz.ifonly.core.model.Oracle
import xyz.ifonly.core.model.PriceSample
import xyz.ifonly.core.model.ProgramConfig
import xyz.ifonly.core.model.World
import xyz.ifonly.core.model.WorldAccount
import xyz.ifonly.core.solana.AccountMeta
import xyz.ifonly.core.solana.Anchor
import xyz.ifonly.core.solana.BorshReader
import xyz.ifonly.core.solana.BorshWriter
import xyz.ifonly.core.solana.Instruction
import xyz.ifonly.core.solana.Programs
import xyz.ifonly.core.solana.Pubkey
import java.math.BigInteger

/**
 * The If Only Anchor program (programs/if_only): PDAs, account decoders and the instructions the app
 * sends. Layouts follow state.rs field by field (Borsh, after the 8-byte discriminator); the IDL test
 * cross-checks discriminators and argument order once sdk/idl/if_only.json exists.
 */
class IfOnlyProgram(val id: Pubkey) {

    // ------------------------------------------------------------------ PDAs

    private fun pda(vararg seeds: ByteArray) = Pubkey.findProgramAddress(seeds.toList(), id).first
    private fun le64(v: Long) = BorshWriter().u64(v).bytes()

    val config get() = pda("config".toByteArray())
    val vault get() = pda("vault".toByteArray())
    val vaultUsdc get() = pda("vault_usdc".toByteArray())
    fun oracle(asset: Int) = pda("oracle".toByteArray(), byteArrayOf(asset.toByte()))
    fun event(id: Long) = pda("event".toByteArray(), le64(id))
    fun escrow(id: Long) = pda("escrow".toByteArray(), le64(id))
    fun acct(eventId: Long, owner: Pubkey) = pda("acct".toByteArray(), le64(eventId), owner.bytes())
    fun lp(owner: Pubkey) = pda("lp".toByteArray(), owner.bytes())

    // ------------------------------------------------------------------ decoders

    data class ConfigAccount(
        val admin: Pubkey,
        val keeper: Pubkey,
        val protocol: Pubkey,
        val usdcMint: Pubkey,
        val tokenProgram: Pubkey,
        val vaultUsdc: Pubkey,
        val params: ProgramConfig,
        val maxStaleness: Long,
        val nextEventId: Long,
        val paused: Boolean,
    )

    data class OracleAccount(
        val assetId: Int,
        val source: Int,
        val symbol: String,
        val feedId: ByteArray,
        val pythAccount: Pubkey,
        val price: Long,
        val conf: Long,
        val publishTs: Long,
        val history: List<PriceSample>,
    )

    data class VaultAccount(val totalShares: BigInteger, val freeUsdc: Long, val allocated: Long, val pendingPnl: Long, val donated: Long)

    fun decodeVault(data: ByteArray): VaultAccount {
        val r = reader("Vault", data)
        r.u8(); r.u8()
        val shares = r.u128(); val free = r.u64(); val alloc = r.u64()
        r.u64(); r.u64(); r.u64(); r.i64(); r.u64(); r.u64() // bonds_held, fees yes/no, pnl_realized, deposited, withdrawn
        val pending = r.i64()
        val donated = r.u64()
        return VaultAccount(shares, free, alloc, pending, donated)
    }

    data class EventAccount(val model: Event, val escrow: Pubkey, val creator: Pubkey, val resolver: Pubkey, val nOpen: Int)

    data class WorldAccountData(val model: WorldAccount, val createdTs: Long)

    private fun reader(name: String, data: ByteArray): BorshReader {
        require(data.size >= 8 && data.copyOf(8).contentEquals(Anchor.accountDiscriminator(name))) { "Not a $name account" }
        return BorshReader(data, 8)
    }

    fun decodeConfig(data: ByteArray): ConfigAccount {
        val r = reader("Config", data)
        r.u8(); r.u8(); r.u8() // version, bump, vault_usdc_bump
        val admin = r.pubkey(); val keeper = r.pubkey(); val protocol = r.pubkey()
        val mint = r.pubkey(); val tokenProgram = r.pubkey(); val vaultUsdc = r.pubkey()
        val taker = r.u16(); val swap = r.u16(); val land = r.u16()
        val fv = r.u8(); val fp = r.u8(); val fc = r.u8()
        val im = r.u16(); val mm = r.u16(); val imR = r.u16(); val mmR = r.u16()
        val liqPen = r.u16(); r.u8() // liq_caller_pct
        val maxPrem = r.u16()
        val staleness = r.i64()
        r.u64(); r.u64() // bond_usdc, max_alloc_public
        val next = r.u64()
        r.bool() // allow_manual_oracle
        val paused = r.bool()
        // v2 fields carved out of the padding; zero means the default.
        val stalenessRiskRaw = r.i64()
        val confBpsRaw = r.u16()
        r.u64(); r.pubkey() // max_alloc_keeper, resolver_allow
        r.u16() // min_free_bps
        val rampPct = r.u16(); val feeMax = r.u16(); val cutoffMin = r.u16()
        val legacyOff = r.bool(); val liqEma = r.u16(); val repriceMax = r.u16()
        val stalenessRisk = (if (stalenessRiskRaw > 0) stalenessRiskRaw else 120L).coerceAtMost(staleness)
        return ConfigAccount(
            admin, keeper, protocol, mint, tokenProgram, vaultUsdc,
            ProgramConfig(
                takerFeeBps = taker, swapFeeBps = swap, landFeeBps = land, imBps = im, mmBps = mm, imBpsReality = imR, mmBpsReality = mmR,
                feeVaultPct = fv, feeProtocolPct = fp, feeCreatorPct = fc, liqPenaltyBps = liqPen, maxPremiumBps = maxPrem,
                usdcMint = mint.toBase58(), maxStaleness = staleness, stalenessRisk = stalenessRisk,
                maxConfBps = if (confBpsRaw > 0) confBpsRaw else 200,
                swapFeeRampPct = rampPct, swapFeeMaxBps = feeMax, swapCutoffMin = cutoffMin.toLong(),
                legacyTradeOff = legacyOff, liqEmaSecs = liqEma, repriceMaxBps = repriceMax,
            ),
            staleness, next, paused,
        )
    }

    /** Oracle is zero-copy (repr C, no padding): fields are ordered for alignment, not as in the spec. */
    fun decodeOracle(data: ByteArray): OracleAccount {
        val r = reader("Oracle", data)
        val pyth = r.pubkey()
        val feed = r.raw(32)
        val symbol = r.fixedString(8)
        val price = r.u64(); val conf = r.u64(); val ts = r.i64()
        val head = r.u16(); val len = r.u16()
        r.u8(); r.u8() // version, bump
        val asset = r.u8(); val source = r.u8()
        r.skip(8) // reserved
        val ring = List(128) { PriceSample(r.i64(), r.u64()) }
        // Oldest first: once the ring is full, the next write slot holds the oldest sample.
        val hist = if (len < 128) ring.take(len) else List(128) { ring[(head + it) % 128] }
        return OracleAccount(asset, source, symbol, feed, pyth, price, conf, ts, hist)
    }

    fun decodeEvent(address: String, data: ByteArray): EventAccount {
        val r = reader("Event", data)
        r.u8(); r.u8(); r.u8()
        val id = r.u64()
        val creator = r.pubkey()
        val question = r.fixedString(160)
        val category = r.u8()
        val sourceUrl = r.fixedString(96)
        val kind = r.u8(); val condAsset = r.u8(); val condCmp = r.u8(); val condThreshold = r.u64()
        val resolver = r.pubkey()
        val closeTs = r.i64(); val resolveTs = r.i64(); val createdTs = r.i64()
        val resolvedTs = r.i64(); r.u64() // resolved_price
        val status = r.u8(); val outcome = r.u8()
        val escrow = r.pubkey()
        val totalSplit = r.u64()
        r.u64(); r.u64() // bond, vault_alloc
        val nMarkets = r.u8()
        val markets = List(3) {
            val asset = r.u8()
            val scale = r.u64()
            val worlds = List(2) { MarketWorld(r.i64(), r.u64(), r.u64(), r.u64(), r.i128()) }
            asset to (scale to worlds)
        }.take(nMarkets).map { (asset, rest) ->
            val (scale, ws) = rest
            Market(Asset.of(asset), scale, ws.map { it.skew }, ws.map { it.oiLong }, ws.map { it.oiShort }, ws.map { it.volume })
        }
        val vaultBal = listOf(r.i64(), r.i64())
        r.i64(); r.i64(); r.i64(); r.i64() // protocol_bal, creator_bal
        val poolX = r.u64(); val poolY = r.u64()
        val l0 = r.f64(); val lLast = r.f64(); val t0 = r.i64()
        val poolVolume = r.u64()
        r.u64(); r.u64() // pool fees
        val nAccounts = r.u32().toInt(); val nOpen = r.u32().toInt()
        val fees = listOf(r.u64(), r.u64())
        val trades = r.u64()
        val creatorFunded = r.bool()
        r.u64(); r.i64() // creator_alloc, res_vault_pnl
        repeat(3) { r.u32() } // last_risk_slot (low 32 bits)
        val emaPrem = List(2) { List(3) { r.i32() } }
        val emaTs = r.u32()
        val k = when (kind) { 0 -> EventKind.Oracle; 1 -> EventKind.Manual; else -> EventKind.Reality }
        val st = when (status) { 0 -> EventStatus.Open; 1 -> EventStatus.Resolved; else -> EventStatus.Landed }
        val model = Event(
            id = id, address = address, question = question, category = categoryName(category), sourceUrl = sourceUrl,
            kind = k, condAsset = if (k == EventKind.Oracle) Asset.of(condAsset) else null, condCmp = condCmp, condThreshold = condThreshold,
            closeTs = closeTs, resolveTs = resolveTs, createdTs = createdTs, status = st,
            outcome = if (st == EventStatus.Open) null else World.of(outcome),
            markets = markets, vaultBal = vaultBal,
            pool = if (k == EventKind.Reality) null else PmAmm.Pool(poolX, poolY, l0, t0, lLast, resolveTs),
            totalSplit = totalSplit, poolVolume = poolVolume, traders = nAccounts, trades = trades, feesTotal = fees,
            resolvedTs = resolvedTs, creatorFunded = creatorFunded, emaPrem = emaPrem, emaTs = emaTs,
        )
        return EventAccount(model, escrow, creator, resolver, nOpen)
    }

    private data class MarketWorld(val skew: Long, val oiLong: Long, val oiShort: Long, val volume: Long, val entrySum: BigInteger)

    fun decodeWorldAccount(data: ByteArray): WorldAccountData {
        val r = reader("WorldAccount", data)
        r.u8(); r.u8()
        val owner = r.pubkey()
        val eventId = r.u64()
        val bal = listOf(r.i64(), r.i64())
        val pos = List(2) { List(3) { Perp.Position(r.i64(), r.u64()) } }
        val landed = r.bool()
        val realized = listOf(r.i64(), r.i64())
        val fees = r.u64()
        val created = r.i64()
        r.bool() // idle
        val rentPayer = r.pubkey().takeIf { it != Pubkey.DEFAULT }?.toBase58()
        return WorldAccountData(WorldAccount(eventId, owner.toBase58(), bal, pos, landed, realized, fees, rentPayer), created)
    }

    fun toOracle(o: OracleAccount) = Oracle(Asset.of(o.assetId), o.price, o.conf, o.publishTs, o.history)

    // ------------------------------------------------------------------ instructions

    private fun data(name: String, args: BorshWriter.() -> Unit = {}) = BorshWriter().raw(Anchor.ixDiscriminator(name)).apply(args).bytes()

    /**
     * [oracle, pyth] per market, in market order. Oracles go read-only by default (v2): the program uses
     * the newer of the cache and the Pyth account without writing, so trades don't write-lock shared PDAs.
     */
    fun priceAccounts(markets: List<Market>, writable: Boolean = false, pyth: (Asset) -> Pubkey): List<AccountMeta> =
        markets.flatMap { listOf(if (writable) AccountMeta.w(oracle(it.asset.id)) else AccountMeta.r(oracle(it.asset.id)), AccountMeta.r(pyth(it.asset))) }

    fun openAccount(owner: Pubkey, eventId: Long) = Instruction(
        id,
        listOf(AccountMeta.ws(owner), AccountMeta.w(event(eventId)), AccountMeta.w(acct(eventId, owner)), AccountMeta.r(Programs.SYSTEM)),
        data("open_account"),
    )

    private fun moveUsdc(name: String, owner: Pubkey, eventId: Long, escrow: Pubkey, ownerUsdc: Pubkey, mint: Pubkey, tokenProgram: Pubkey, usdc: Long, remaining: List<AccountMeta>) =
        Instruction(
            id,
            listOf(
                AccountMeta.rs(owner), AccountMeta.r(config), AccountMeta.w(event(eventId)), AccountMeta.w(acct(eventId, owner)),
                AccountMeta.w(escrow), AccountMeta.w(ownerUsdc), AccountMeta.r(mint), AccountMeta.r(tokenProgram),
            ) + remaining,
            data(name) { u64(usdc) },
        )

    fun split(owner: Pubkey, eventId: Long, escrow: Pubkey, ownerUsdc: Pubkey, mint: Pubkey, tokenProgram: Pubkey, usdc: Long) =
        moveUsdc("split", owner, eventId, escrow, ownerUsdc, mint, tokenProgram, usdc, emptyList())

    fun merge(owner: Pubkey, eventId: Long, escrow: Pubkey, ownerUsdc: Pubkey, mint: Pubkey, tokenProgram: Pubkey, usdc: Long, prices: List<AccountMeta>) =
        moveUsdc("merge", owner, eventId, escrow, ownerUsdc, mint, tokenProgram, usdc, prices)

    private fun userAction(owner: Pubkey, eventId: Long) =
        listOf(AccountMeta.rs(owner), AccountMeta.r(config), AccountMeta.w(event(eventId)), AccountMeta.w(acct(eventId, owner)))

    fun swap(owner: Pubkey, eventId: Long, dir: PmAmm.Dir, amountIn: Long, minOut: Long, prices: List<AccountMeta>) =
        Instruction(id, userAction(owner, eventId) + prices, data("swap") { u8(dir.code); u64(amountIn); u64(minOut) })

    // The legacy `trade` (slippage from the pre-trade mark) is not built: v4 disables it. Use [tradeV2].

    /** Read-only quote; simulate it and read SwapQuote from the return data. */
    fun quoteSwap(eventId: Long, dir: PmAmm.Dir, amountIn: Long) =
        Instruction(id, listOf(AccountMeta.r(config), AccountMeta.r(event(eventId))), data("quote_swap") { u8(dir.code); u64(amountIn) })

    data class SwapQuoteData(val amountOut: Long, val fee: Long, val pYesAfterPpm: Long, val poolX: Long, val poolY: Long, val poolL: Double)

    fun decodeSwapQuote(b: ByteArray) = BorshReader(b).let { r -> SwapQuoteData(r.u64(), r.u64(), r.u64(), r.u64(), r.u64(), r.f64()) }

    /** v3: the relayer (or anyone) pays the world account's rent; recorded as its rent_payer. */
    fun openAccountV2(owner: Pubkey, payer: Pubkey, eventId: Long) = Instruction(
        id,
        listOf(AccountMeta.rs(owner), AccountMeta.ws(payer), AccountMeta.w(event(eventId)), AccountMeta.w(acct(eventId, owner)), AccountMeta.r(Programs.SYSTEM)),
        data("open_account_v2"),
    )

    /** v3 trade with a worst acceptable fill price (highest for a buy, lowest for a sell). */
    fun tradeV2(owner: Pubkey, eventId: Long, world: World, marketIdx: Int, sizeDelta: Long, worstPrice: Long, prices: List<AccountMeta>) =
        Instruction(id, userAction(owner, eventId) + prices, data("trade_v2") { u8(world.index); u8(marketIdx); i64(sizeDelta); u64(worstPrice) })

    /**
     * Closes an empty or landed world account. The rent goes back to whoever paid it: [rentPayer] is appended
     * (writable) when it isn't the owner.
     */
    fun closeAccount(owner: Pubkey, eventId: Long, rentPayer: Pubkey? = null) = Instruction(
        id,
        listOf(AccountMeta.ws(owner), AccountMeta.w(event(eventId)), AccountMeta.w(acct(eventId, owner))) +
            (rentPayer?.takeIf { it != owner && it != Pubkey.DEFAULT }?.let { listOf(AccountMeta.w(it)) } ?: emptyList()),
        data("close_account"),
    )

    /** v3 land: [payer] (the relayer) pays the owner's Reality account rent; the owner cranks. */
    fun landV2(
        cranker: Pubkey, payer: Pubkey, owner: Pubkey, eventId: Long, escrow: Pubkey, realityEscrow: Pubkey, mint: Pubkey, tokenProgram: Pubkey,
        prices: List<AccountMeta>,
    ) = Instruction(
        id,
        listOf(
            AccountMeta.rs(cranker), AccountMeta.ws(payer), AccountMeta.r(config), AccountMeta.w(event(eventId)), AccountMeta.w(acct(eventId, owner)),
            AccountMeta.r(owner), AccountMeta.w(event(0)), AccountMeta.w(acct(0, owner)), AccountMeta.w(escrow), AccountMeta.w(realityEscrow),
            AccountMeta.r(mint), AccountMeta.r(tokenProgram), AccountMeta.r(Programs.SYSTEM),
        ) + prices,
        data("land_v2"),
    )

    /**
     * Land: [realityPrices] are Reality's price accounts (read-only), needed when winning-world positions move.
     * Only the owner may land during the first 10 minutes after resolution.
     */
    fun land(
        cranker: Pubkey, owner: Pubkey, eventId: Long, escrow: Pubkey, realityEscrow: Pubkey, mint: Pubkey, tokenProgram: Pubkey,
        realityPrices: List<AccountMeta> = emptyList(),
    ) = Instruction(
        id,
        listOf(
            AccountMeta.ws(cranker), AccountMeta.r(config), AccountMeta.w(event(eventId)), AccountMeta.w(acct(eventId, owner)),
            AccountMeta.r(owner), AccountMeta.w(event(0)), AccountMeta.w(acct(0, owner)), AccountMeta.w(escrow), AccountMeta.w(realityEscrow),
            AccountMeta.r(mint), AccountMeta.r(tokenProgram), AccountMeta.r(Programs.SYSTEM),
        ) + realityPrices,
        data("land"),
    )

    companion object {
        /** Program id from Anchor.toml (devnet). */
        const val DEVNET_ID = "HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt"

        /** Pyth sponsored PriceUpdateV2 accounts on devnet (PROGRAM-SPEC.md). */
        val PYTH_DEVNET = mapOf(
            Asset.SOL to Pubkey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE"),
            Asset.BTC to Pubkey("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo"),
            Asset.ETH to Pubkey("42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC"),
        )

        fun categoryName(c: Int) = when (c) {
            0 -> "Crypto"
            1 -> "Macro"
            2 -> "Sports"
            3 -> "Politics"
            else -> "Other" // sdk/src/pda.ts CATEGORY

        }

        /** SPL associated-token-account "create idempotent" instruction. */
        fun createAtaIdempotent(payer: Pubkey, owner: Pubkey, mint: Pubkey, tokenProgram: Pubkey): Pair<Pubkey, Instruction> {
            val ata = Pubkey.ata(owner, mint, tokenProgram)
            return ata to Instruction(
                Programs.ATA,
                listOf(
                    AccountMeta.ws(payer), AccountMeta.w(ata), AccountMeta.r(owner), AccountMeta.r(mint),
                    AccountMeta.r(Programs.SYSTEM), AccountMeta.r(tokenProgram),
                ),
                byteArrayOf(1),
            )
        }

        /** Compute budget: set the unit limit (the pm-AMM's Newton solve runs in soft-float). */
        fun computeUnitLimit(units: Int) = Instruction(Programs.COMPUTE_BUDGET, emptyList(), BorshWriter().u8(2).u32(units.toLong()).bytes())

        /** Parses a Pyth PriceUpdateV2 account to (price 6dp, conf 6dp, publish_ts), as oracle.rs does. */
        fun parsePyth(data: ByteArray): Triple<Long, Long, Long>? {
            if (data.size < 8 + 32 + 1 + 32 + 28) return null
            if (!data.copyOf(8).contentEquals(byteArrayOf(34, 241.toByte(), 35, 99, 157.toByte(), 126, 244.toByte(), 205.toByte()))) return null
            val r = BorshReader(data, 8 + 32)
            when (r.u8()) {
                1 -> {}
                0 -> r.u8()
                else -> return null
            }
            r.skip(32)
            val price = r.i64(); val conf = r.u64(); val expo = r.i32(); val ts = r.i64()
            if (price <= 0) return null
            fun to6(v: Long): Long {
                val shift = expo + 6
                return if (shift >= 0) v * BigInteger.TEN.pow(shift).toLong() else v / BigInteger.TEN.pow(-shift).toLong()
            }
            return Triple(to6(price), to6(conf), ts)
        }
    }
}
