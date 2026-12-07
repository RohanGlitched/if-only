package xyz.ifonly.core.solana

import java.io.ByteArrayOutputStream

data class AccountMeta(val pubkey: Pubkey, val signer: Boolean, val writable: Boolean) {
    companion object {
        fun w(p: Pubkey) = AccountMeta(p, signer = false, writable = true)
        fun r(p: Pubkey) = AccountMeta(p, signer = false, writable = false)
        fun ws(p: Pubkey) = AccountMeta(p, signer = true, writable = true)
        fun rs(p: Pubkey) = AccountMeta(p, signer = true, writable = false)
    }
}

data class Instruction(val program: Pubkey, val accounts: List<AccountMeta>, val data: ByteArray) {
    override fun equals(other: Any?) = other is Instruction && other.program == program && other.accounts == accounts && other.data.contentEquals(data)
    override fun hashCode() = program.hashCode() * 31 + data.contentHashCode()
}

/**
 * A compiled legacy message. [signers] are the required signers in signature order; the fee payer is first.
 */
class Message(val accountKeys: List<Pubkey>, val numSigners: Int, val bytes: ByteArray) {
    val signers: List<Pubkey> get() = accountKeys.take(numSigners)

    /** Unsigned wire transaction: one zeroed 64-byte slot per signer, then the message. */
    fun unsignedTx(): ByteArray = shortVec(numSigners) + ByteArray(64 * numSigners) + bytes

    /** Wire transaction with the given signatures placed in their signer slots (missing ones stay zero). */
    fun tx(signatures: Map<Pubkey, ByteArray>): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(shortVec(numSigners))
        signers.forEach { s -> out.write(signatures[s]?.also { require(it.size == 64) } ?: ByteArray(64)) }
        out.write(bytes)
        return out.toByteArray()
    }

    companion object {
        fun compile(feePayer: Pubkey, recentBlockhash: String, instructions: List<Instruction>): Message {
            // Merge every key's flags; fee payer is a writable signer.
            val flags = LinkedHashMap<Pubkey, BooleanArray>() // [signer, writable]
            flags[feePayer] = booleanArrayOf(true, true)
            instructions.forEach { ix ->
                ix.accounts.forEach { m ->
                    val f = flags.getOrPut(m.pubkey) { booleanArrayOf(false, false) }
                    f[0] = f[0] || m.signer
                    f[1] = f[1] || m.writable
                }
                flags.getOrPut(ix.program) { booleanArrayOf(false, false) }
            }
            val others = flags.keys.filter { it != feePayer }
            fun group(s: Boolean, w: Boolean) = others.filter { flags[it]!![0] == s && flags[it]!![1] == w }
            val ordered = listOf(feePayer) + group(true, true) + group(true, false) + group(false, true) + group(false, false)
            val numSigners = 1 + group(true, true).size + group(true, false).size
            val numReadonlySigned = group(true, false).size
            val numReadonlyUnsigned = group(false, false).size
            val index = ordered.withIndex().associate { it.value to it.index }

            val out = ByteArrayOutputStream()
            out.write(numSigners)
            out.write(numReadonlySigned)
            out.write(numReadonlyUnsigned)
            out.write(shortVec(ordered.size))
            ordered.forEach { out.write(it.bytes()) }
            val bh = Base58.decode(recentBlockhash)
            require(bh.size == 32) { "Bad blockhash" }
            out.write(bh)
            out.write(shortVec(instructions.size))
            instructions.forEach { ix ->
                out.write(index[ix.program]!!)
                out.write(shortVec(ix.accounts.size))
                ix.accounts.forEach { out.write(index[it.pubkey]!!) }
                out.write(shortVec(ix.data.size))
                out.write(ix.data)
            }
            return Message(ordered, numSigners, out.toByteArray())
        }

        fun shortVec(n: Int): ByteArray {
            val out = ByteArrayOutputStream()
            var v = n
            while (true) {
                var b = v and 0x7F
                v = v ushr 7
                if (v == 0) { out.write(b); break }
                b = b or 0x80
                out.write(b)
            }
            return out.toByteArray()
        }
    }
}
