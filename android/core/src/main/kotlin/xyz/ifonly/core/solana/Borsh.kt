package xyz.ifonly.core.solana

import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest

/** Little-endian Borsh writer. */
class BorshWriter {
    private val out = ByteArrayOutputStream()

    fun bytes(): ByteArray = out.toByteArray()
    val size get() = out.size()

    fun raw(b: ByteArray) = apply { out.write(b) }
    fun u8(v: Int) = apply { out.write(v and 0xFF) }
    fun bool(v: Boolean) = u8(if (v) 1 else 0)
    fun u16(v: Int) = apply { le(2) { it.putShort(v.toShort()) } }
    fun u32(v: Long) = apply { le(4) { it.putInt(v.toInt()) } }
    fun i32(v: Int) = apply { le(4) { it.putInt(v) } }
    fun u64(v: Long) = apply { le(8) { it.putLong(v) } }
    fun i64(v: Long) = u64(v)
    fun f32(v: Float) = apply { le(4) { it.putFloat(v) } }
    fun f64(v: Double) = apply { le(8) { it.putDouble(v) } }
    fun u128(v: BigInteger) = apply { raw(int128(v)) }
    fun i128(v: BigInteger) = u128(v)
    fun pubkey(p: Pubkey) = raw(p.bytes())
    fun string(s: String) = apply { val b = s.toByteArray(); u32(b.size.toLong()); raw(b) }
    fun vecBytes(b: ByteArray) = apply { u32(b.size.toLong()); raw(b) }
    fun <T> option(v: T?, write: BorshWriter.(T) -> Unit) = apply { if (v == null) u8(0) else { u8(1); write(v) } }

    private inline fun le(n: Int, f: (ByteBuffer) -> Unit) {
        val bb = ByteBuffer.allocate(n).order(ByteOrder.LITTLE_ENDIAN)
        f(bb)
        out.write(bb.array())
    }

    companion object {
        /** Two's complement, 16 bytes, little-endian. */
        fun int128(v: BigInteger): ByteArray {
            val be = v.toByteArray()
            val fill: Byte = if (v.signum() < 0) -1 else 0
            val r = ByteArray(16) { fill }
            for (i in be.indices.reversed()) {
                val pos = be.size - 1 - i
                if (pos < 16) r[pos] = be[i]
            }
            return r
        }
    }
}

/** Little-endian Borsh reader over a byte array. */
class BorshReader(private val data: ByteArray, var pos: Int = 0) {
    val remaining get() = data.size - pos

    private fun bb(n: Int): ByteBuffer {
        if (pos + n > data.size) throw IndexOutOfBoundsException("Account data ended at $pos (needed $n more bytes)")
        val b = ByteBuffer.wrap(data, pos, n).order(ByteOrder.LITTLE_ENDIAN)
        pos += n
        return b
    }

    fun skip(n: Int) = apply { bb(n) }
    fun align(a: Int) = apply { val m = pos % a; if (m != 0) skip(a - m) }
    fun raw(n: Int): ByteArray = data.copyOfRange(pos, pos + n).also { bb(n) }
    fun u8(): Int = bb(1).get().toInt() and 0xFF
    fun i8(): Int = bb(1).get().toInt()
    fun bool(): Boolean = u8() != 0
    fun u16(): Int = bb(2).short.toInt() and 0xFFFF
    fun i16(): Int = bb(2).short.toInt()
    fun u32(): Long = bb(4).int.toLong() and 0xFFFFFFFFL
    fun i32(): Int = bb(4).int
    fun u64(): Long = bb(8).long
    fun i64(): Long = bb(8).long
    fun f32(): Float = bb(4).float
    fun f64(): Double = bb(8).double
    fun i128(): BigInteger = BigInteger(raw(16).reversedArray())
    fun u128(): BigInteger = BigInteger(1, raw(16).reversedArray())
    fun pubkey(): Pubkey = Pubkey(raw(32))
    fun string(): String = String(raw(u32().toInt()))
    fun bytesVec(): ByteArray = raw(u32().toInt())

    /** A fixed [u8; n] text field, NUL-padded. */
    fun fixedString(n: Int): String = raw(n).let { b -> String(b, 0, b.indexOfFirst { it == 0.toByte() }.let { if (it < 0) n else it }).trim() }
}

object Anchor {
    private fun sha8(s: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).copyOf(8)

    /** Instruction discriminator: sha256("global:<snake_name>")[..8]. */
    fun ixDiscriminator(name: String): ByteArray = sha8("global:$name")

    /** Account discriminator: sha256("account:<PascalName>")[..8]. */
    fun accountDiscriminator(name: String): ByteArray = sha8("account:$name")

    /** Event discriminator: sha256("event:<PascalName>")[..8]. */
    fun eventDiscriminator(name: String): ByteArray = sha8("event:$name")
}
