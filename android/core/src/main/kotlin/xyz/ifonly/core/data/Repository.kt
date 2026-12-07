package xyz.ifonly.core.data

import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.DataSource
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.solana.Instruction

/** Signs and submits instructions for the current wallet; returns the transaction signature. */
interface TxSender {
    suspend fun send(label: String, instructions: List<Instruction>): String

    /** Who pays fees (and can pay rent for program inits): the relayer for practice wallets, else null (the owner). */
    suspend fun feePayer(): String? = null
}

/** Who is acting: the wallet address and how to get its signature. */
data class Actor(val owner: String, val sender: TxSender?)

data class TxResult(val summary: String, val signature: String? = null)

/**
 * Everything the app reads and does. [FakeRepository] simulates the program deterministically on the
 * phone; [ChainRepository] reads devnet accounts and sends Anchor instructions.
 */
interface Repository {
    val source: DataSource

    /** Reads oracles, events and the owner's accounts. [owner] may be null before a wallet is chosen. */
    suspend fun snapshot(owner: String?): Snapshot

    /** Test USDC (and a little SOL for fees) from the faucet. */
    suspend fun faucet(actor: Actor): TxResult

    /** Deposits USDC into an event: +1 in each world (or the winning world once resolved). */
    suspend fun split(actor: Actor, eventId: Long, usdc: Long): TxResult

    /** −1 in each world for 1 USDC back (or a withdrawal from the winning world once resolved). */
    suspend fun merge(actor: Actor, eventId: Long, usdc: Long): TxResult

    /** pm-AMM swap between YES$ and NO$. */
    suspend fun swap(actor: Actor, eventId: Long, dir: PmAmm.Dir, amountIn: Long, minOut: Long): TxResult

    /** Opens, adds to, reduces or flips a branch perp position. */
    suspend fun trade(actor: Actor, eventId: Long, world: World, marketIdx: Int, sizeDelta: Long, maxSlippageBps: Int): TxResult

    /** Moves the winning world's balance and positions into Reality at their entry prices. */
    suspend fun land(actor: Actor, eventId: Long): TxResult
}
