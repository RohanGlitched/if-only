package xyz.ifonly.core

import kotlinx.coroutines.runBlocking
import org.junit.Assume
import org.junit.Before
import org.junit.Test
import xyz.ifonly.core.data.Api
import xyz.ifonly.core.data.ChainRepository
import xyz.ifonly.core.data.Rpc
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.World
import xyz.ifonly.core.program.IfOnlyProgram
import xyz.ifonly.core.solana.Anchor
import xyz.ifonly.core.solana.Base58
import xyz.ifonly.core.solana.Message
import xyz.ifonly.core.solana.Pubkey
import kotlin.math.abs
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Reads the live program on devnet and checks our decoders and instruction builders against it.
 * Off by default (needs the network): ./gw.sh :core:test -Pdevnet=true --tests '*DevnetSmoke*'
 */
class DevnetSmokeTest {
    private val rpc = Rpc(System.getProperty("rpc") ?: "https://api.devnet.solana.com")
    private val program = IfOnlyProgram(Pubkey(IfOnlyProgram.DEVNET_ID))
    private val admin = Pubkey("7md5ecBazJtGoHEkRvQaVSdNz7pyJrbmrHgx1L5NVJb4")

    @Before fun gate() = Assume.assumeTrue("set -Pdevnet=true", System.getProperty("devnet") == "true")

    private fun log(s: String) = println("[devnet] $s")

    @Test fun configOraclesAndPyth() = runBlocking {
        val cfg = program.decodeConfig(rpc.account(program.config.toBase58())!!.data)
        log("config admin=${cfg.admin} mint=${cfg.usdcMint} tokenProgram=${cfg.tokenProgram} staleness=${cfg.maxStaleness} params=${cfg.params}")
        assertEquals("ACSyQ1j6MWxKKt37e1rt8yY97XR9bk8v3rZDgirFwC76", cfg.usdcMint.toBase58())
        assertEquals("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb", cfg.tokenProgram.toBase58())
        assertEquals(admin, cfg.admin)
        assertEquals(1000, cfg.params.imBps); assertEquals(500, cfg.params.imBpsReality)
        log("v4 flags: legacy_trade_off=${cfg.params.legacyTradeOff} liq_ema_secs=${cfg.params.liqEmaSecs} reprice_max_bps=${cfg.params.repriceMaxBps}")
        val vault = program.decodeVault(rpc.account(program.vault.toBase58())!!.data)
        log("vault: free=${vault.freeUsdc / 1e6} allocated=${vault.allocated / 1e6} pending=${vault.pendingPnl / 1e6} donated=${vault.donated / 1e6}")
        assertTrue(vault.freeUsdc > 0)
        Asset.entries.forEach { a ->
            assertEquals(
                mapOf(Asset.SOL to "2BrLVnZeJqVY3oEbM3pMBwjK3ctZ3puJw4Dhu5T45MWa", Asset.BTC to "BXNzkH1ywm382uxtvhs9U2d4LSjNM1JQcW5rz8dPs4oY", Asset.ETH to "DaRitAhKNUyAKaJ8UGvLumiAbZg4LLKNYaN5zsdsqCeG")[a],
                program.oracle(a.id).toBase58(),
            )
            val o = program.decodeOracle(rpc.account(program.oracle(a.id).toBase58())!!.data)
            val pyth = IfOnlyProgram.parsePyth(rpc.account(o.pythAccount.toBase58())!!.data)
            log("${a.symbol}: oracle price=${o.price / 1e6} ts=${o.publishTs} samples=${o.history.size} symbol=${o.symbol} pyth=${pyth?.first?.div(1e6)} pythTs=${pyth?.third}")
            assertEquals(a.id, o.assetId)
            assertEquals(a.symbol, o.symbol)
            assertEquals(IfOnlyProgram.PYTH_DEVNET[a], o.pythAccount)
            assertNotNull(pyth)
            assertTrue(o.price > 0 && abs(pyth.first - o.price).toDouble() / o.price < 0.05, "oracle and Pyth agree within 5%")
            if (o.history.size > 1) assertTrue(o.history.zipWithNext().all { (x, y) -> y.ts >= x.ts }, "history oldest first")
        }
    }

    @Test fun eventsDecodeAndQuoteMatchesProgram() = runBlocking {
        val raw = rpc.programAccounts(program.id.toBase58(), listOf(0 to Base58.encode(Anchor.accountDiscriminator("Event"))))
        val events = raw.map { (addr, d) -> program.decodeEvent(addr, d) }
        // v4 tail: our hand decoder and the IDL's generic decoder agree on ema_prem / ema_ts for every live event.
        val idlFile = listOf("../../sdk/idl/if_only.json").map { java.io.File(it) }.firstOrNull { it.exists() }
        if (idlFile != null) {
            val idl = xyz.ifonly.core.solana.Idl.parse(idlFile.readText())
            raw.forEach { (addr, d) ->
                val g = idl.decodeAccount("Event", d)
                val ours = events.first { it.model.address == addr }.model
                @Suppress("UNCHECKED_CAST") val ema = (g["ema_prem"] as List<List<Long>>).map { row -> row.map { it.toInt() } }
                assertEquals(ema, ours.emaPrem, "ema_prem of ${ours.id}")
                assertEquals(g["ema_ts"], ours.emaTs, "ema_ts of ${ours.id}")
            }
            log("v4 tail (ema_prem, ema_ts) matches the IDL decoder on ${raw.size} events; e.g. ${events.firstOrNull { it.model.emaTs > 0 }?.model?.let { "event ${it.id} ema=${it.emaPrem} ts=${it.emaTs}" }}")
        }
        events.sortedBy { it.model.id }.forEach { e ->
            val m = e.model
            log("event ${m.id} ${m.status} kind=${m.kind} markets=${m.markets.map { it.asset }} p=${m.pool?.let { "%.4f".format(it.price(0)) }} pPerp=${m.pPerp()} split=${m.totalSplit / 1e6} traders=${m.traders} \"${m.question}\"")
            assertEquals(program.event(m.id).toBase58(), m.address, "event PDA")
            assertEquals(program.escrow(m.id), e.escrow, "escrow PDA")
        }
        val reality = events.first { it.model.id == 0L }.model
        assertTrue(reality.isReality)
        assertEquals(listOf(Asset.SOL, Asset.BTC, Asset.ETH), reality.markets.map { it.asset })
        assertEquals(listOf(408000000000L, 525000000L, 16900000000L), reality.markets.map { it.skewScale })

        // The program's own quote_swap vs our pm-AMM on the decoded pool.
        val open = events.map { it.model }.filter { it.isOpen && !it.isReality && it.tradingOpen(System.currentTimeMillis() / 1000) }
        Assume.assumeTrue("no open event to quote", open.isNotEmpty())
        val cfg = program.decodeConfig(rpc.account(program.config.toBase58())!!.data)
        open.forEach { e ->
            listOf(PmAmm.Dir.BuyYes to 25_000_000L, PmAmm.Dir.BuyNo to 1_000_000_000L).forEach { (dir, amt) ->
                var msg = Message.compile(admin, rpc.latestBlockhash(), listOf(IfOnlyProgram.computeUnitLimit(400_000), program.quoteSwap(e.id, dir, amt)))
                var sim = rpc.simulateDetailed(msg.unsignedTx())
                if (sim.err?.contains("ProgramFailedToComplete") == true) {
                    // Some pools near the extremes need more than 400k CU in the solver; the app asks for 1.4M on swaps.
                    msg = Message.compile(admin, rpc.latestBlockhash(), listOf(IfOnlyProgram.computeUnitLimit(1_400_000), program.quoteSwap(e.id, dir, amt)))
                    sim = rpc.simulateDetailed(msg.unsignedTx())
                    log("event ${e.id} $dir ${amt / 1e6}: over 400k CU; at 1.4M: err=${sim.err} CU=${sim.unitsConsumed} p=${e.pool?.price(0)}")
                }
                if (!e.swapsOpen(System.currentTimeMillis() / 1000, cfg.params.swapCutoffMin)) {
                    // Past our swapCutoff the program must refuse too (SwapsClosed).
                    log("event ${e.id} past swap cut-off ${e.swapCutoff(cfg.params.swapCutoffMin)}: ${sim.err}")
                    assertTrue(sim.err?.contains("6080") == true, "expected SwapsClosed, got ${sim.err}")
                    return@forEach
                }
                val predicted = PmAmm.quote(e.pool!!, dir, amt, e.swapFeeAt(cfg.params, System.currentTimeMillis() / 1000), System.currentTimeMillis() / 1000)
                if (predicted == null) {
                    // Our model says the program refuses this size (4x reserve cap or solver bounds): check it does.
                    log("event ${e.id} $dir ${amt / 1e6}: predicted SwapTooLarge, chain ${sim.err}")
                    assertTrue(sim.err?.contains("6056") == true, "expected SwapTooLarge, got ${sim.err}")
                    return@forEach
                }
                assertNull(sim.err, "quote_swap failed: ${sim.logs.takeLast(5)}")
                val onChain = program.decodeSwapQuote(sim.returnData!!)
                // L decays with the clock; take the bank's L from the quote, then our decay + solver must match exactly.
                // Rebuild the decayed reserves the program swapped against from its own answer (bots may re-price the
                // pool between our read and this simulation), then our solver must give the same output exactly.
                val net = amt - onChain.fee
                val d = if (dir == PmAmm.Dir.BuyYes) PmAmm.IntDecay(onChain.poolX + onChain.amountOut, onChain.poolY - net, onChain.poolL, 0, 0)
                else PmAmm.IntDecay(onChain.poolX - net, onChain.poolY + onChain.amountOut, onChain.poolL, 0, 0)
                // v3 fee ramp: our swapFeeAt at our clock must agree with the bank's fee to within 1 bp.
                val bps = e.swapFeeAt(cfg.params, System.currentTimeMillis() / 1000)
                assertTrue(abs(onChain.fee - amt * bps / 10_000) <= amt / 10_000, "fee: chain ${onChain.fee}, ours at $bps bps")
                val fee = onChain.fee
                val ours = PmAmm.swapInt(d.x, d.y, d.l, dir, amt - fee)!!
                log("event ${e.id} $dir ${amt / 1e6}: chain out=${onChain.amountOut} fee=${onChain.fee} ($bps bps ours) x'=${onChain.poolX} | ours out=${ours.out} x'=${ours.x} | ${sim.unitsConsumed} CU")
                assertEquals(onChain.amountOut, ours.out, "out at the bank's L")
                assertEquals(onChain.poolX, ours.x); assertEquals(onChain.poolY, ours.y)
            }
        }
    }

    @Test fun worldAccountsDecodeAndTradeSimulates() = runBlocking {
        val raw = rpc.programAccounts(program.id.toBase58(), listOf(0 to Base58.encode(Anchor.accountDiscriminator("WorldAccount"))))
        val accts = raw.map { (addr, d) -> addr to program.decodeWorldAccount(d).model }
        log("${accts.size} world accounts")
        accts.take(6).forEach { (addr, a) -> log("acct $addr event=${a.eventId} owner=${a.owner.take(6)} bal=${a.bal.map { it / 1e6 }} open=${a.hasPositions} landed=${a.landed}") }
        accts.forEach { (addr, a) -> assertEquals(program.acct(a.eventId, Pubkey(a.owner)).toBase58(), addr, "acct PDA") }
        // The owner sits at offset 10, where the app's memcmp filter looks.
        raw.forEach { (_, d) -> assertEquals(program.decodeWorldAccount(d).model.owner, Pubkey(d.copyOfRange(10, 42)).toBase58()) }

        // Events by PDA (one getMultipleAccounts), as the app reads them.
        val now = System.currentTimeMillis() / 1000
        val cfg = program.decodeConfig(rpc.account(program.config.toBase58())!!.data)
        val ids = (0 until cfg.nextEventId).toList()
        val events = rpc.accounts(ids.map { program.event(it).toBase58() }).mapIndexedNotNull { i, info ->
            info?.let { program.decodeEvent(program.event(ids[i]).toBase58(), it.data).model }
        }.associateBy { it.id }
        val pick = accts.map { it.second }.firstOrNull { a -> events[a.eventId]?.let { (it.tradingOpen(now) || it.isReality) && !a.landed } == true && a.bal[0] > 5_000_000 }
        Assume.assumeTrue("no funded account to simulate a trade for", pick != null)
        val e = events[pick!!.eventId]!!
        val o = program.decodeOracle(rpc.account(program.oracle(e.markets[0].asset.id).toBase58())!!.data)
        val size = Perp.sizeFor(10_000_000, o.price) // $10 notional
        val owner = Pubkey(pick.owner)
        val skew = e.markets[0].skew[0]
        val worst = Perp.worstPrice(Perp.fill(o.price, skew, e.markets[0].skewScale, size), size, 300)
        val ix = program.tradeV2(owner, e.id, World.Yes, 0, size, worst, program.priceAccounts(e.markets) { a -> IfOnlyProgram.PYTH_DEVNET[a]!! })
        val msg = Message.compile(owner, rpc.latestBlockhash(), listOf(IfOnlyProgram.computeUnitLimit(400_000), ix))
        val sim = rpc.simulateDetailed(msg.unsignedTx())
        log("trade sim event=${e.id} owner=${owner.short()} size=${size / 1e6} ${e.markets[0].asset}: err=${sim.err} CU=${sim.unitsConsumed}")
        sim.logs.takeLast(4).forEach { log("  $it") }
        assertNull(sim.err, "trade simulation failed")

        // Split $1 from the owner's Token-2022 USDC account, and a swap with price accounts.
        val ata = Pubkey.ata(owner, cfg.usdcMint, cfg.tokenProgram)
        val escrow = program.decodeEvent(e.address, rpc.account(e.address)!!.data).escrow
        val usdcBal = rpc.tokenBalance(ata.toBase58())
        log("owner USDC (Token-2022 ATA ${ata.short()}): ${usdcBal / 1e6}")
        if (usdcBal >= 1_000_000) {
            val split = program.split(owner, e.id, escrow, ata, cfg.usdcMint, cfg.tokenProgram, 1_000_000)
            val sSim = rpc.simulateDetailed(Message.compile(owner, rpc.latestBlockhash(), listOf(split)).unsignedTx())
            log("split sim: err=${sSim.err} CU=${sSim.unitsConsumed}")
            assertNull(sSim.err, "split simulation failed: ${sSim.logs.takeLast(4)}")
        }
        // Pay from a world with no positions (paying out of a margined world is a risk-increasing action).
        val payWorld = World.entries.firstOrNull { w -> pick.positions(w).none { it.isOpen } && pick.bal[w.index] > 2_000_000 }
        if (!e.isReality && e.swapsOpen(now, cfg.params.swapCutoffMin) && payWorld != null) {
            val dir = if (payWorld == World.No) PmAmm.Dir.BuyYes else PmAmm.Dir.BuyNo
            val swap = program.swap(owner, e.id, dir, 1_000_000, 0, program.priceAccounts(e.markets) { a -> IfOnlyProgram.PYTH_DEVNET[a]!! })
            val wSim = rpc.simulateDetailed(Message.compile(owner, rpc.latestBlockhash(), listOf(IfOnlyProgram.computeUnitLimit(400_000), swap)).unsignedTx())
            log("swap sim: err=${wSim.err} CU=${wSim.unitsConsumed}")
            assertNull(wSim.err, "swap simulation failed: ${wSim.logs.takeLast(4)}")
        }
    }

    @Test fun chainRepositorySnapshot() = runBlocking {
        val repo = ChainRepository(rpc, Api("https://ifonlymarkets.xyz"))
        val s = repo.snapshot("7md5ecBazJtGoHEkRvQaVSdNz7pyJrbmrHgx1L5NVJb4")
        log("snapshot: ${s.events.size} events, oracles=${s.oracles.mapValues { it.value.price / 1e6 }}, admin usdc=${s.usdc / 1e6}, sol=${s.lamports / 1e9}, accounts=${s.accounts.keys}")
        assertTrue(s.events.any { it.isReality })
        assertEquals(3, s.oracles.size)
    }
}
