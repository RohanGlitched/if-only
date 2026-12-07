package xyz.ifonly.core

import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import org.junit.Assume
import org.junit.Test
import xyz.ifonly.core.data.Actor
import xyz.ifonly.core.data.Api
import xyz.ifonly.core.data.ChainRepository
import xyz.ifonly.core.data.Rpc
import xyz.ifonly.core.data.TxSender
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.World
import xyz.ifonly.core.solana.Instruction
import xyz.ifonly.core.solana.Message
import xyz.ifonly.core.solana.Pubkey
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The practice-wallet flow end to end on devnet, exactly as the app runs it: a fresh key, the faucet, then
 * split, trade, swap and merge sent through the fee relayer (the key holds no SOL for fees).
 * Opt-in: ./gw.sh :core:test -Pdevnet=true --tests '*DevnetFlow*'
 */
class DevnetFlowTest {
    private val api = Api("https://ifonlymarkets.xyz", "https://iff-ten.vercel.app")
    private val rpc = Rpc("https://ifonlymarkets.xyz/api/rpc/devnet", "https://iff-ten.vercel.app/api/rpc/devnet", "https://api.devnet.solana.com")
    private fun log(s: String) = println("[flow] $s")

    @Test fun practiceWalletThroughRelayer() = runBlocking {
        Assume.assumeTrue(System.getProperty("devnet") == "true")
        val kp = org.sol4k.Keypair.generate()
        val owner = kp.publicKey.toBase58()
        log("practice key $owner")
        val sender = object : TxSender {
            var payer: Pubkey? = null
            override suspend fun feePayer() = (payer ?: Pubkey(api.relayFeePayer()).also { payer = it }).toBase58()
            override suspend fun send(label: String, instructions: List<Instruction>): String {
                val msg = Message.compile(Pubkey(feePayer()), rpc.latestBlockhash(), instructions)
                val tx = msg.tx(mapOf(Pubkey(owner) to kp.sign(msg.bytes)))
                rpc.simulate(tx)
                val sig = api.relay(tx)
                rpc.confirm(sig)
                log("$label -> $sig")
                return sig
            }
        }
        val me = Actor(owner, sender)
        val repo = ChainRepository(rpc, api)
        log("api ${api.base}, rpc ${rpc.url}")

        repo.faucet(me).also { log("faucet: ${it.summary} ${it.signature}") }
        var s = repo.snapshot(owner)
        repeat(10) { if (s.usdc == 0L) { delay(2_000); s = repo.snapshot(owner) } }
        log("USDC ${s.usdc / 1e6}, SOL ${s.lamports / 1e9}")
        assertEquals(1_000_000_000L, s.usdc)
        // Program v3: the faucet sends no SOL (rent: false) and the relayer pays account rent.
        assertEquals(0L, s.lamports, "a v3 practice key holds no SOL")

        val now = System.currentTimeMillis() / 1000
        val e = s.events.filter { !it.isReality && it.swapsOpen(now, s.config.swapCutoffMin) && it.closeTs - now > 600 }
            .firstOrNull { ev -> ev.markets.any { s.oracles[it.asset]?.freshForRisk(now, s.config) == true } }
        Assume.assumeTrue("no open event with a fresh market", e != null)
        e!!
        val m = e.markets.indexOfFirst { s.oracles[it.asset]!!.freshForRisk(now, s.config) }
        log("event ${e.id} \"${e.question}\" market ${e.markets[m].asset}")

        repo.split(me, e.id, 100_000_000)
        val spot = s.spot(e.markets[m].asset)
        repo.trade(me, e.id, World.Yes, m, Perp.sizeFor(150_000_000, spot), 300)
        val tNow = System.currentTimeMillis() / 1000
        val q = PmAmm.quote(e.pool!!, PmAmm.Dir.BuyYes, 10_000_000, e.swapFeeAt(s.config, tNow), tNow)!!
        repo.swap(me, e.id, PmAmm.Dir.BuyYes, 10_000_000, q.out * 98 / 100)
        repo.merge(me, e.id, 20_000_000)

        s = repo.snapshot(owner)
        val a = s.accounts[e.id]!!
        val after = repo.snapshot(owner)
        log("rent payer of the world account: ${after.accounts[e.id]?.rentPayer} (relayer ${sender.payer}); owner SOL ${after.lamports / 1e9}")
        assertEquals(sender.payer!!.toBase58(), after.accounts[e.id]!!.rentPayer)
        assertEquals(0L, after.lamports)
        log("after: USDC ${s.usdc / 1e6}, YES$ ${a.bal[0] / 1e6}, NO$ ${a.bal[1] / 1e6}, YES pos ${a.pos[0][m]}")
        assertEquals(920_000_000L, s.usdc)
        assertTrue(a.pos[0][m].size > 0)
        assertTrue(a.bal[1] in 60_000_000..70_000_000) // 100 split − 10 swapped − 20 merged
        File("build/devnet-owner.txt").writeText("$owner\n${e.id}\n")
    }
}
