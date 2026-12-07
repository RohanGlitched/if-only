package xyz.ifonly.core

import kotlinx.coroutines.runBlocking
import org.junit.Assume
import org.junit.Test
import xyz.ifonly.core.data.Rpc
import xyz.ifonly.core.program.IfOnlyProgram
import xyz.ifonly.core.solana.AccountMeta
import xyz.ifonly.core.solana.Anchor
import xyz.ifonly.core.solana.Base58
import xyz.ifonly.core.solana.Message
import xyz.ifonly.core.solana.Pubkey
import kotlin.test.assertNull

/**
 * v4 land_v2 as the app builds it, simulated on a live resolved account: with no winning positions the owner's
 * USDC account goes as remaining account 0 and the balance is paid to the wallet. Opt-in (-Pdevnet=true).
 */
class DevnetLandTest {
    private val rpc = Rpc("https://ifonlymarkets.xyz/api/rpc/devnet", "https://api.devnet.solana.com")
    private val program = IfOnlyProgram(Pubkey(IfOnlyProgram.DEVNET_ID))
    private val relayer = Pubkey("BZdSF6gtBiopkracGsQdyvPsbcyQXBE9ngbi4VqM3cU4")

    @Test fun landV2PaysWallet() = runBlocking {
        Assume.assumeTrue(System.getProperty("devnet") == "true")
        val cfg = program.decodeConfig(rpc.account(program.config.toBase58())!!.data)
        val events = rpc.accounts((0 until cfg.nextEventId).map { program.event(it).toBase58() })
            .mapIndexedNotNull { i, a -> a?.let { program.decodeEvent(program.event(i.toLong()).toBase58(), it.data) } }
            .filter { it.model.outcome != null && !it.model.isReality }.associateBy { it.model.id }
        val accts = rpc.programAccounts(program.id.toBase58(), listOf(0 to Base58.encode(Anchor.accountDiscriminator("WorldAccount"))))
            .map { program.decodeWorldAccount(it.second).model }
        val pick = accts.firstOrNull { a ->
            val e = events[a.eventId]?.model ?: return@firstOrNull false
            val w = e.outcome!!
            !a.landed && a.bal[w.index] > 0 && a.positions(w).none { it.isOpen }
        }
        Assume.assumeTrue("no resolved, unlanded, position-free account on devnet right now", pick != null)
        val e = events[pick!!.eventId]!!
        val owner = Pubkey(pick.owner)
        val ata = Pubkey.ata(owner, cfg.usdcMint, cfg.tokenProgram)
        val ix = program.landV2(owner, relayer, owner, e.model.id, e.escrow, program.escrow(0), cfg.usdcMint, cfg.tokenProgram, listOf(AccountMeta.w(ata)))
        val sim = rpc.simulateDetailed(Message.compile(relayer, rpc.latestBlockhash(), listOf(IfOnlyProgram.computeUnitLimit(400_000), ix)).unsignedTx())
        println("[land] event ${e.model.id} owner ${owner.short()} bal ${pick.bal[e.model.outcome!!.index] / 1e6}: err=${sim.err} CU=${sim.unitsConsumed}")
        sim.logs.takeLast(4).forEach { println("[land]   $it") }
        assertNull(sim.err, "land_v2 paid-to-wallet simulation failed")
    }
}
