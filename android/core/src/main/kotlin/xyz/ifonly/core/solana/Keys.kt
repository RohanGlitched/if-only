package xyz.ifonly.core.solana

import java.math.BigInteger
import java.security.MessageDigest

object Base58 {
    private const val ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
    private val INDEX = IntArray(128) { -1 }.also { idx -> ALPHABET.forEachIndexed { i, c -> idx[c.code] = i } }

    fun encode(input: ByteArray): String {
        if (input.isEmpty()) return ""
        var zeros = 0
        while (zeros < input.size && input[zeros] == 0.toByte()) zeros++
        val digits = input.copyOf()
        val out = CharArray(input.size * 2)
        var j = out.size
        var start = zeros
        while (start < digits.size) {
            out[--j] = ALPHABET[divmod(digits, start, 256, 58)]
            if (digits[start] == 0.toByte()) start++
        }
        while (j < out.size && out[j] == ALPHABET[0]) j++
        repeat(zeros) { out[--j] = ALPHABET[0] }
        return String(out, j, out.size - j)
    }

    fun decode(input: String): ByteArray {
        if (input.isEmpty()) return ByteArray(0)
        val input58 = ByteArray(input.length)
        input.forEachIndexed { i, c ->
            val d = if (c.code < 128) INDEX[c.code] else -1
            require(d >= 0) { "Invalid base58 character '$c'" }
            input58[i] = d.toByte()
        }
        var zeros = 0
        while (zeros < input58.size && input58[zeros] == 0.toByte()) zeros++
        val decoded = ByteArray(input.length)
        var outputStart = decoded.size
        var inputStart = zeros
        while (inputStart < input58.size) {
            decoded[--outputStart] = divmod(input58, inputStart, 58, 256).toByte()
            if (input58[inputStart] == 0.toByte()) inputStart++
        }
        while (outputStart < decoded.size && decoded[outputStart] == 0.toByte()) outputStart++
        return ByteArray(zeros) + decoded.copyOfRange(outputStart, decoded.size)
    }

    private fun divmod(number: ByteArray, firstDigit: Int, base: Int, divisor: Int): Int {
        var remainder = 0
        for (i in firstDigit until number.size) {
            val digit = number[i].toInt() and 0xFF
            val temp = remainder * base + digit
            number[i] = (temp / divisor).toByte()
            remainder = temp % divisor
        }
        return remainder
    }
}

/** A 32-byte Solana address. */
class Pubkey(bytes: ByteArray) {
    private val b: ByteArray = bytes.copyOf()

    init {
        require(b.size == 32) { "A public key is 32 bytes, got ${b.size}" }
    }

    constructor(base58: String) : this(Base58.decode(base58))

    fun bytes(): ByteArray = b.copyOf()
    fun toBase58(): String = Base58.encode(b)
    override fun toString() = toBase58()
    override fun equals(other: Any?) = other is Pubkey && other.b.contentEquals(b)
    override fun hashCode() = b.contentHashCode()

    /** Shortened form for the UI: "7UVi…pjLiE". */
    fun short(): String = toBase58().let { if (it.length > 10) it.take(4) + "…" + it.takeLast(4) else it }

    companion object {
        val DEFAULT = Pubkey(ByteArray(32))

        fun isValid(s: String): Boolean = runCatching { Base58.decode(s).size == 32 }.getOrDefault(false)

        /** Program-derived address: the first bump from 255 down whose hash is off the ed25519 curve. */
        fun findProgramAddress(seeds: List<ByteArray>, program: Pubkey): Pair<Pubkey, Int> {
            seeds.forEach { require(it.size <= 32) { "A seed is at most 32 bytes" } }
            for (bump in 255 downTo 0) {
                createProgramAddress(seeds + byteArrayOf(bump.toByte()), program)?.let { return it to bump }
            }
            error("No viable bump for these seeds")
        }

        fun createProgramAddress(seeds: List<ByteArray>, program: Pubkey): Pubkey? {
            val md = MessageDigest.getInstance("SHA-256")
            seeds.forEach { md.update(it) }
            md.update(program.b)
            md.update("ProgramDerivedAddress".toByteArray())
            val h = md.digest()
            return if (Ed25519.isOnCurve(h)) null else Pubkey(h)
        }

        fun ata(owner: Pubkey, mint: Pubkey, tokenProgram: Pubkey = Programs.TOKEN): Pubkey =
            findProgramAddress(listOf(owner.b, tokenProgram.b, mint.b), Programs.ATA).first
    }
}

object Programs {
    val SYSTEM = Pubkey("11111111111111111111111111111111")
    val TOKEN = Pubkey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
    val TOKEN_2022 = Pubkey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb")
    val ATA = Pubkey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
    val RENT = Pubkey("SysvarRent111111111111111111111111111111111")
    val CLOCK = Pubkey("SysvarC1ock11111111111111111111111111111111")
    val COMPUTE_BUDGET = Pubkey("ComputeBudget111111111111111111111111111111")
    /** Pyth Solana receiver; owns the sponsored PriceUpdateV2 accounts. */
    val PYTH_RECEIVER = Pubkey("rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ")
}

/** Decompression check for ed25519 points, used to keep PDAs off the curve. */
internal object Ed25519 {
    private val P: BigInteger = BigInteger.TWO.pow(255) - BigInteger.valueOf(19)
    private val D: BigInteger = BigInteger.valueOf(-121665).mod(P) * BigInteger.valueOf(121666).modInverse(P) % P

    fun isOnCurve(compressed: ByteArray): Boolean {
        if (compressed.size != 32) return false
        val le = compressed.copyOf()
        le[31] = (le[31].toInt() and 0x7F).toByte()
        val y = BigInteger(1, le.reversedArray()).mod(P)
        val y2 = y * y % P
        val u = (y2 - BigInteger.ONE).mod(P)
        val v = (D * y2 + BigInteger.ONE) % P
        // x = u·v³·(u·v⁷)^((p−5)/8)
        val v3 = v.modPow(BigInteger.valueOf(3), P)
        val v7 = v.modPow(BigInteger.valueOf(7), P)
        val x = u * v3 % P * (u * v7 % P).modPow((P - BigInteger.valueOf(5)) / BigInteger.valueOf(8), P) % P
        val vx2 = v * x % P * x % P
        // A square root of u/v exists iff v·x² is u (root x) or −u (root x·sqrt(−1)).
        return vx2 == u || vx2 == (P - u) % P
    }
}
