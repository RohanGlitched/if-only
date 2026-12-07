package xyz.ifonly.core

import org.junit.Assume
import org.junit.Test
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.World
import xyz.ifonly.core.program.IfOnlyProgram
import xyz.ifonly.core.program.ProgramErrors
import xyz.ifonly.core.solana.AccountMeta
import xyz.ifonly.core.solana.Anchor
import xyz.ifonly.core.solana.Base58
import xyz.ifonly.core.solana.BorshReader
import xyz.ifonly.core.solana.BorshWriter
import xyz.ifonly.core.solana.Idl
import xyz.ifonly.core.solana.Instruction
import xyz.ifonly.core.solana.Message
import xyz.ifonly.core.solana.Programs
import xyz.ifonly.core.solana.Pubkey
import java.io.File
import java.math.BigInteger
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class SolanaTest {
    @Test fun base58RoundTripsAndKeepsLeadingZeros() {
        assertEquals("11111111111111111111111111111111", Base58.encode(ByteArray(32)))
        val b = byteArrayOf(0, 0, 1, 2, 3, -1, 127)
        assertContentEquals(b, Base58.decode(Base58.encode(b)))
        assertEquals("StV1DL6CwTryKyV", Base58.encode("hello world".toByteArray()))
    }

    @Test fun anchorDiscriminators() {
        assertContentEquals(byteArrayOf(175.toByte(), 175.toByte(), 109, 31, 13, 152.toByte(), 155.toByte(), 237.toByte()), Anchor.ixDiscriminator("initialize"))
        // oracle.rs hard-codes sha256("account:PriceUpdateV2")[..8].
        assertContentEquals(byteArrayOf(34, 241.toByte(), 35, 99, 157.toByte(), 126, 244.toByte(), 205.toByte()), Anchor.accountDiscriminator("PriceUpdateV2"))
    }

    @Test fun pdasMatchSol4k() {
        val owner = Pubkey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE")
        val mint = Pubkey("4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo")
        val ours = Pubkey.ata(owner, mint)
        val theirs = org.sol4k.PublicKey.findProgramDerivedAddress(org.sol4k.PublicKey(owner.toBase58()), org.sol4k.PublicKey(mint.toBase58()))
        assertEquals(theirs.publicKey.toBase58(), ours.toBase58())
        repeat(20) { i ->
            val seed = Pubkey(ByteArray(32) { (it * 7 + i).toByte() })
            val a = Pubkey.findProgramAddress(listOf(seed.bytes()), Programs.ATA)
            val b = org.sol4k.PublicKey.findProgramAddress(listOf(org.sol4k.PublicKey(seed.toBase58())), org.sol4k.PublicKey(Programs.ATA.toBase58()))
            assertEquals(b.publicKey.toBase58(), a.first.toBase58())
            assertEquals(b.nonce, a.second)
        }
    }

    @Test fun realKeysAreOnCurve() {
        // A wallet key is a curve point; a PDA is not.
        val wallet = org.sol4k.Keypair.generate().publicKey.bytes()
        val pda = Pubkey.ata(Pubkey(wallet), Programs.SYSTEM)
        assertFalse(isOnCurve(pda.bytes()))
        assertTrue(isOnCurve(wallet))
    }

    private fun isOnCurve(b: ByteArray) = xyz.ifonly.core.solana.Ed25519.isOnCurve(b)

    @Test fun borshRoundTrip() {
        val w = BorshWriter().u8(7).u16(65_000).u32(4_000_000_000).i64(-5).u128(BigInteger("340282366920938463463374607431768211455"))
            .i128(BigInteger.valueOf(-2)).f64(0.62).string("If Only").bool(true)
        val r = BorshReader(w.bytes())
        assertEquals(7, r.u8()); assertEquals(65_000, r.u16()); assertEquals(4_000_000_000, r.u32()); assertEquals(-5, r.i64())
        assertEquals(BigInteger("340282366920938463463374607431768211455"), r.u128())
        assertEquals(BigInteger.valueOf(-2), r.i128())
        assertEquals(0.62, r.f64(), 0.0)
        assertEquals("If Only", r.string()); assertTrue(r.bool()); assertEquals(0, r.remaining)
    }

    @Test fun messageOrdersSignersFirst() {
        val payer = Pubkey(ByteArray(32) { 1 })
        val user = Pubkey(ByteArray(32) { 2 })
        val w = Pubkey(ByteArray(32) { 3 })
        val r = Pubkey(ByteArray(32) { 4 })
        val prog = Pubkey(ByteArray(32) { 5 })
        val ix = Instruction(prog, listOf(AccountMeta.r(r), AccountMeta.w(w), AccountMeta.rs(user)), byteArrayOf(9))
        val m = Message.compile(payer, Base58.encode(ByteArray(32) { 6 }), listOf(ix))
        assertEquals(listOf(payer, user, w, r, prog), m.accountKeys)
        assertEquals(2, m.numSigners)
        assertContentEquals(byteArrayOf(2, 1, 2), m.bytes.copyOf(3))
        val tx = m.tx(mapOf(user to ByteArray(64) { 8 }))
        assertEquals(1 + 128 + m.bytes.size, tx.size)
        assertEquals(8, tx[1 + 64].toInt())
        assertContentEquals(byteArrayOf(0x80.toByte(), 0x01), Message.shortVec(128))
    }
}

class ProgramTest {
    private val p = IfOnlyProgram(Pubkey(IfOnlyProgram.DEVNET_ID))
    private val owner = Pubkey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE")

    @Test fun tradeInstructionLayout() {
        val ix = p.trade(owner, 3, World.No, 1, -2_500_000, 50, emptyList())
        val r = BorshReader(ix.data)
        assertContentEquals(Anchor.ixDiscriminator("trade"), r.raw(8))
        assertEquals(1, r.u8()); assertEquals(1, r.u8()); assertEquals(-2_500_000, r.i64()); assertEquals(50, r.u16())
        assertEquals(0, r.remaining)
        assertEquals(listOf(owner, p.config, p.event(3), p.acct(3, owner)), ix.accounts.map { it.pubkey })
        assertTrue(ix.accounts[0].signer && !ix.accounts[0].writable)
    }

    @Test fun swapUsesProgramDirectionCodes() {
        val ix = p.swap(owner, 1, PmAmm.Dir.BuyYes, 10, 9, emptyList())
        assertEquals(0, ix.data[8].toInt()) // dir 0: pay NO$, receive YES$
        assertEquals(1, p.swap(owner, 1, PmAmm.Dir.BuyNo, 10, 9, emptyList()).data[8].toInt())
    }

    private fun worldAccountBytes(): ByteArray {
        val w = BorshWriter().raw(Anchor.accountDiscriminator("WorldAccount")).u8(1).u8(254).pubkey(owner).u64(7)
            .i64(5_000_000).i64(-1)
        repeat(6) { i -> w.i64(i * 1_000_000L - 2_000_000).u64(100_000_000L + i) }
        w.bool(true).i64(11).i64(-12).u64(99).i64(1_765_000_000).raw(ByteArray(64))
        return w.bytes()
    }

    @Test fun decodesWorldAccount() {
        val a = p.decodeWorldAccount(worldAccountBytes()).model
        assertEquals(7, a.eventId); assertEquals(owner.toBase58(), a.owner)
        assertEquals(listOf(5_000_000L, -1L), a.bal)
        assertEquals(Perp.Position(-2_000_000, 100_000_000), a.pos[0][0])
        assertEquals(Perp.Position(3_000_000, 100_000_005), a.pos[1][2])
        assertTrue(a.landed); assertEquals(listOf(11L, -12L), a.realizedPnl); assertEquals(99, a.feesPaid)
    }

    private fun eventBytes(): ByteArray {
        val w = BorshWriter().raw(Anchor.accountDiscriminator("Event")).u8(1).u8(255).u8(254).u64(3).pubkey(owner)
            .raw("Will SOL close the year above $200?".toByteArray().copyOf(160)).u8(0).raw("pyth".toByteArray().copyOf(96))
            .u8(0).u8(0).u8(0).u64(200_000_000).pubkey(owner)
            .i64(1_800_000_000).i64(1_800_000_060).i64(1_700_000_000).i64(0).u64(0)
            .u8(0).u8(0).pubkey(owner).u64(10_000_000).u64(0).u64(0).u8(1)
        repeat(3) { m ->
            w.u8(m).u64(200_000_000_000)
            repeat(2) { ww -> w.i64(if (ww == 0) 7_000_000_000 else -4_000_000_000).u64(1).u64(2).u64(3).i128(BigInteger.ONE) }
        }
        repeat(6) { w.i64(1) }
        w.u64(1_000).u64(2_000).f64(4e11).f64(3e11).i64(1_700_000_000).u64(5).u64(6).u64(7).u32(42).u32(40).u64(8).u64(9).u64(77).raw(ByteArray(64))
        return w.bytes()
    }

    @Test fun decodesEvent() {
        val e = p.decodeEvent("addr", eventBytes()).model
        assertEquals(3, e.id); assertEquals("Will SOL close the year above $200?", e.question)
        assertEquals(1, e.markets.size); assertEquals(listOf(7_000_000_000L, -4_000_000_000L), e.markets[0].skew)
        assertEquals(1_000, e.pool!!.x); assertEquals(3e11, e.pool!!.lastL, 0.0); assertEquals(42, e.traders); assertEquals(77, e.trades)
        assertTrue(e.isOpen)
        assertEquals(4_000.0 / 11_000.0, e.pPerp()!!, 1e-9)
    }

    @Test fun errorTableMatchesProgram() {
        assertEquals("NotAdmin", ProgramErrors.name(6000))
        assertTrue(ProgramErrors.messages.size > 40)
    }

    /** Once the program builder publishes sdk/idl/if_only.json, check our hand-written encoders against it. */
    @Test fun agreesWithIdlWhenPresent() {
        val f = listOf("../../sdk/idl/if_only.json", "../../target/idl/if_only.json").map { File(it) }.firstOrNull { it.exists() }
        Assume.assumeTrue("IDL not published yet", f != null)
        val idl = Idl.parse(f!!.readText())
        listOf("split", "merge", "swap", "trade", "open_account", "land").forEach { n ->
            assertContentEquals(Anchor.ixDiscriminator(n), idl.instructions[n]!!.discriminator, n)
        }
        assertEquals(listOf("world", "market_idx", "size_delta", "max_slippage_bps"), idl.instructions["trade"]!!.args.map { it.name })
        assertEquals(listOf("dir", "amount_in", "min_out"), idl.instructions["swap"]!!.args.map { it.name })
        assertEquals(
            p.trade(owner, 3, World.No, 1, -2_500_000, 50, emptyList()).data.toList(),
            idl.encodeArgs("trade", mapOf("world" to 1, "market_idx" to 1, "size_delta" to -2_500_000L, "max_slippage_bps" to 50)).toList(),
        )
        val names = idl.instructions["land"]!!.accounts.map { it.name }
        assertEquals(listOf("cranker", "config", "event", "acct", "owner", "reality", "reality_acct", "escrow", "reality_escrow", "usdc_mint", "token_program", "system_program"), names)
        assertEquals(listOf("owner", "config", "event", "acct", "escrow", "owner_usdc", "usdc_mint", "token_program"), idl.instructions["split"]!!.accounts.map { it.name })
        assertEquals(listOf("owner", "config", "event", "acct"), idl.instructions["trade"]!!.accounts.map { it.name })
        assertEquals(listOf("owner", "event", "acct", "system_program"), idl.instructions["open_account"]!!.accounts.map { it.name })
        // Program v3 instructions: accounts in IDL order with the same signer/writable flags, args encoded alike.
        val payer = Pubkey("BZdSF6gtBiopkracGsQdyvPsbcyQXBE9ngbi4VqM3cU4")
        fun flags(n: String) = idl.instructions[n]!!.accounts.map { it.signer to it.writable }
        assertEquals(listOf("owner", "payer", "event", "acct", "system_program"), idl.instructions["open_account_v2"]!!.accounts.map { it.name })
        assertEquals(flags("open_account_v2"), p.openAccountV2(owner, payer, 3).accounts.map { it.signer to it.writable })
        assertContentEquals(idl.instructions["open_account_v2"]!!.discriminator, p.openAccountV2(owner, payer, 3).data)
        assertEquals(listOf("world", "market_idx", "size_delta", "worst_price"), idl.instructions["trade_v2"]!!.args.map { it.name })
        assertEquals(
            idl.encodeArgs("trade_v2", mapOf("world" to 0, "market_idx" to 2, "size_delta" to 7_000_000L, "worst_price" to 61_700_000L)).toList(),
            p.tradeV2(owner, 3, World.Yes, 2, 7_000_000, 61_700_000, emptyList()).data.toList(),
        )
        val land = p.landV2(owner, payer, owner, 3, owner, owner, owner, owner, emptyList())
        assertEquals(flags("land_v2").size, land.accounts.size)
        assertEquals(flags("land_v2"), land.accounts.map { it.signer to it.writable })
        assertContentEquals(idl.instructions["land_v2"]!!.discriminator, land.data)
        assertEquals(4, p.closeAccount(owner, 3, payer).accounts.size)
        assertEquals(3, p.closeAccount(owner, 3, owner).accounts.size)

        // The IDL's own layouts decode the same bytes our hand decoders read, to the same values.
        val wa = idl.decodeAccount("WorldAccount", worldAccountBytes())
        assertEquals(7L, wa["event_id"]); assertEquals(listOf(5_000_000L, -1L), wa["bal"]); assertEquals(true, wa["landed"]); assertEquals(99L, wa["fees_paid"])
        val ev = idl.decodeAccount("Event", eventBytes())
        assertEquals(3L, ev["id"]); assertEquals(1_000L, ev["pool_x"]); assertEquals(3e11, ev["pool_l_last"]); assertEquals(42L, ev["n_accounts"]); assertEquals(77L, ev["trades"])
    }
}

class IdlTest {
    private val idlJson = """
    {
      "address": "HnUBnTfGvLezvU7VgsZu9y6bb3yhzK8CaMWrCkwh8ngt",
      "metadata": { "name": "if_only", "version": "0.1.0", "spec": "0.1.0" },
      "instructions": [
        { "name": "trade", "discriminator": [1,2,3,4,5,6,7,8],
          "accounts": [
            { "name": "owner", "signer": true },
            { "name": "config", "pda": { "seeds": [ { "kind": "const", "value": [99,111,110,102,105,103] } ] } },
            { "name": "event", "writable": true, "pda": { "seeds": [ { "kind": "const", "value": [101,118,101,110,116] }, { "kind": "arg", "path": "event_id" } ] } },
            { "name": "acct", "writable": true, "pda": { "seeds": [ { "kind": "const", "value": [97,99,99,116] }, { "kind": "account", "path": "event.id", "account": "Event" }, { "kind": "account", "path": "owner" } ] } },
            { "name": "system_program", "address": "11111111111111111111111111111111" }
          ],
          "args": [ { "name": "event_id", "type": "u64" }, { "name": "world", "type": "u8" }, { "name": "pos", "type": { "defined": { "name": "Pos" } } } ]
        }
      ],
      "accounts": [ { "name": "Holder", "discriminator": [9,9,9,9,9,9,9,9] } ],
      "types": [
        { "name": "Pos", "type": { "kind": "struct", "fields": [ { "name": "size", "type": "i64" }, { "name": "entry", "type": "u64" } ] } },
        { "name": "Holder", "type": { "kind": "struct", "fields": [
          { "name": "owner", "type": "pubkey" },
          { "name": "bal", "type": { "array": ["i64", 2] } },
          { "name": "pos", "type": { "array": [ { "array": [ { "defined": { "name": "Pos" } }, 3 ] }, 2 ] } },
          { "name": "note", "type": { "option": "string" } },
          { "name": "tags", "type": { "vec": "u8" } }
        ] } }
      ],
      "errors": [ { "code": 6000, "name": "NotAdmin", "msg": "Only the admin can do this" } ]
    }
    """.trimIndent()

    @Test fun encodesArgsAndResolvesPdas() {
        val idl = Idl.parse(idlJson)
        val program = Pubkey(idl.address!!)
        val owner = Pubkey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE")
        val ix = idl.instruction(
            program, "trade",
            mapOf("event_id" to 3L, "world" to 1, "pos" to mapOf("size" to -5L, "entry" to 7L)),
            known = mapOf("owner" to owner),
            accountFields = mapOf("event" to mapOf("id" to 3L)),
        )
        val p = IfOnlyProgram(program)
        assertEquals(listOf(owner, p.config, p.event(3), p.acct(3, owner), Programs.SYSTEM), ix.accounts.map { it.pubkey })
        val r = BorshReader(ix.data)
        assertContentEquals(byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8), r.raw(8))
        assertEquals(3, r.u64()); assertEquals(1, r.u8()); assertEquals(-5, r.i64()); assertEquals(7, r.u64())
        assertEquals("Only the admin can do this", idl.errorMessage(6000))
    }

    @Test fun decodesNestedAccounts() {
        val idl = Idl.parse(idlJson)
        val owner = Pubkey(ByteArray(32) { 4 })
        val w = BorshWriter().raw(ByteArray(8) { 9 }).pubkey(owner).i64(10).i64(-20)
        repeat(6) { w.i64(it.toLong()).u64(100L + it) }
        w.option("hi") { string(it) }.vecBytes(byteArrayOf(1, 2))
        val m = idl.decodeAccount("Holder", w.bytes())
        assertEquals(owner, m["owner"])
        assertEquals(listOf(10L, -20L), m["bal"])
        @Suppress("UNCHECKED_CAST") val pos = m["pos"] as List<List<Map<String, Any?>>>
        assertEquals(5L, pos[1][2]["size"]); assertEquals(105L, pos[1][2]["entry"])
        assertEquals("hi", m["note"])
        assertEquals(listOf(1L, 2L), m["tags"])
    }
}
