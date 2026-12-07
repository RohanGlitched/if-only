package xyz.ifonly.core.solana

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.math.BigInteger

/**
 * A small Anchor (0.30+ format) IDL client: parses the IDL, encodes instruction args with Borsh,
 * decodes accounts into maps, and resolves instruction accounts (fixed addresses and PDA seeds).
 * Everything is driven by the IDL, so a program change only needs the new IDL file.
 */
class Idl private constructor(root: JsonObject) {
    val address: String? = root["address"]?.jsonPrimitive?.contentOrNull
    val name: String = root["metadata"]?.jsonObject?.get("name")?.jsonPrimitive?.contentOrNull ?: root["name"]?.jsonPrimitive?.contentOrNull ?: "program"
    val instructions: Map<String, IxDef>
    val accounts: Map<String, ByteArray>
    val types: Map<String, JsonObject>
    val errors: Map<Int, Pair<String, String>>

    data class AccountDef(
        val name: String,
        val writable: Boolean,
        val signer: Boolean,
        val optional: Boolean,
        val address: String?,
        val pda: JsonObject?,
    )

    data class ArgDef(val name: String, val type: JsonElement)
    data class IxDef(val name: String, val discriminator: ByteArray, val accounts: List<AccountDef>, val args: List<ArgDef>)

    init {
        types = root["types"]?.jsonArray?.associate { t -> t.jsonObject["name"]!!.jsonPrimitive.content to t.jsonObject } ?: emptyMap()
        accounts = root["accounts"]?.jsonArray?.associate { a ->
            val n = a.jsonObject["name"]!!.jsonPrimitive.content
            n to (a.jsonObject["discriminator"]?.let { bytes(it) } ?: Anchor.accountDiscriminator(n))
        } ?: emptyMap()
        instructions = root["instructions"]!!.jsonArray.associate { e ->
            val o = e.jsonObject
            val n = o["name"]!!.jsonPrimitive.content
            n to IxDef(
                n,
                o["discriminator"]?.let { bytes(it) } ?: Anchor.ixDiscriminator(n),
                flattenAccounts(o["accounts"]?.jsonArray ?: JsonArray(emptyList())),
                o["args"]?.jsonArray?.map { a -> ArgDef(a.jsonObject["name"]!!.jsonPrimitive.content, a.jsonObject["type"]!!) } ?: emptyList(),
            )
        }
        errors = root["errors"]?.jsonArray?.associate { e ->
            val o = e.jsonObject
            o["code"]!!.jsonPrimitive.int to (o["name"]!!.jsonPrimitive.content to (o["msg"]?.jsonPrimitive?.contentOrNull ?: ""))
        } ?: emptyMap()
    }

    private fun flattenAccounts(arr: JsonArray): List<AccountDef> = arr.flatMap { e ->
        val o = e.jsonObject
        val nested = o["accounts"]
        if (nested != null) flattenAccounts(nested.jsonArray)
        else listOf(
            AccountDef(
                name = o["name"]!!.jsonPrimitive.content,
                writable = o["writable"]?.jsonPrimitive?.content == "true" || o["isMut"]?.jsonPrimitive?.content == "true",
                signer = o["signer"]?.jsonPrimitive?.content == "true" || o["isSigner"]?.jsonPrimitive?.content == "true",
                optional = o["optional"]?.jsonPrimitive?.content == "true",
                address = o["address"]?.jsonPrimitive?.contentOrNull,
                pda = o["pda"]?.jsonObject,
            ),
        )
    }

    // ---------------------------------------------------------------- encode

    fun encodeArgs(ix: String, args: Map<String, Any?>): ByteArray {
        val def = instructions[ix] ?: error("The program has no instruction '$ix'")
        val w = BorshWriter().raw(def.discriminator)
        def.args.forEach { a ->
            require(args.containsKey(a.name)) { "Missing argument '${a.name}' for $ix" }
            encode(w, a.type, args[a.name])
        }
        return w.bytes()
    }

    fun encode(w: BorshWriter, type: JsonElement, v: Any?) {
        if (type is JsonPrimitive) {
            when (val t = type.content) {
                "bool" -> w.bool(v as Boolean)
                "u8", "i8" -> w.u8(num(v).toInt())
                "u16", "i16" -> w.u16(num(v).toInt())
                "u32", "i32" -> w.u32(num(v).toLong())
                "u64", "i64" -> w.u64(num(v).toLong())
                "u128", "i128" -> w.u128(big(v))
                "f32" -> w.f32(num(v).toFloat())
                "f64" -> w.f64(num(v).toDouble())
                "pubkey", "publicKey" -> w.pubkey(v as? Pubkey ?: Pubkey(v as String))
                "string" -> w.string(v as String)
                "bytes" -> w.vecBytes(v as ByteArray)
                else -> error("Unsupported IDL type $t")
            }
            return
        }
        val o = type.jsonObject
        when {
            "option" in o -> w.option(v) { encode(this, o["option"]!!, it) }
            "vec" in o -> {
                val list = asList(v)
                w.u32(list.size.toLong())
                list.forEach { encode(w, o["vec"]!!, it) }
            }
            "array" in o -> {
                val (inner, n) = arrayOf(o)
                val list = asList(v)
                require(list.size == n) { "Array needs $n items, got ${list.size}" }
                list.forEach { encode(w, inner, it) }
            }
            "defined" in o -> {
                val def = types[definedName(o)] ?: error("Unknown type ${definedName(o)}")
                val body = def["type"]!!.jsonObject
                when (body["kind"]!!.jsonPrimitive.content) {
                    "struct" -> {
                        @Suppress("UNCHECKED_CAST") val m = v as Map<String, Any?>
                        body["fields"]!!.jsonArray.forEach { f ->
                            val fo = f.jsonObject
                            encode(w, fo["type"]!!, m[fo["name"]!!.jsonPrimitive.content])
                        }
                    }
                    "enum" -> {
                        val variants = body["variants"]!!.jsonArray.map { it.jsonObject["name"]!!.jsonPrimitive.content }
                        val name = if (v is Map<*, *>) v["variant"] as String else v.toString()
                        val i = variants.indexOfFirst { it.equals(name, ignoreCase = true) }
                        require(i >= 0) { "Unknown variant $name" }
                        w.u8(i)
                    }
                    else -> error("Unsupported type kind")
                }
            }
            else -> error("Unsupported IDL type $o")
        }
    }

    // ---------------------------------------------------------------- decode

    /** Decodes an account by its IDL name, checking the discriminator. */
    fun decodeAccount(name: String, data: ByteArray): Map<String, Any?> {
        val disc = accounts[name] ?: Anchor.accountDiscriminator(name)
        require(data.size >= 8 && data.copyOf(8).contentEquals(disc)) { "Not a $name account" }
        @Suppress("UNCHECKED_CAST")
        return decode(BorshReader(data, 8), JsonObject(mapOf("defined" to JsonPrimitive(name)))) as Map<String, Any?>
    }

    fun isAccount(name: String, data: ByteArray): Boolean {
        val disc = accounts[name] ?: return false
        return data.size >= 8 && data.copyOf(8).contentEquals(disc)
    }

    fun decode(r: BorshReader, type: JsonElement): Any? {
        if (type is JsonPrimitive) {
            return when (val t = type.content) {
                "bool" -> r.bool()
                "u8" -> r.u8().toLong()
                "i8" -> r.i8().toLong()
                "u16" -> r.u16().toLong()
                "i16" -> r.i16().toLong()
                "u32" -> r.u32()
                "i32" -> r.i32().toLong()
                "u64", "i64" -> r.u64()
                "u128" -> r.u128()
                "i128" -> r.i128()
                "f32" -> r.f32().toDouble()
                "f64" -> r.f64()
                "pubkey", "publicKey" -> r.pubkey()
                "string" -> r.string()
                "bytes" -> r.bytesVec()
                else -> error("Unsupported IDL type $t")
            }
        }
        val o = type.jsonObject
        return when {
            "option" in o -> if (r.u8() == 0) null else decode(r, o["option"]!!)
            "vec" in o -> List(r.u32().toInt()) { decode(r, o["vec"]!!) }
            "array" in o -> {
                val (inner, n) = arrayOf(o)
                if (inner is JsonPrimitive && inner.content == "u8") r.raw(n) else List(n) { decode(r, inner) }
            }
            "defined" in o -> {
                val def = types[definedName(o)] ?: error("Unknown type ${definedName(o)}")
                val body = def["type"]!!.jsonObject
                when (body["kind"]!!.jsonPrimitive.content) {
                    "struct" -> {
                        val fields = body["fields"]?.jsonArray ?: JsonArray(emptyList())
                        val m = LinkedHashMap<String, Any?>()
                        fields.forEachIndexed { i, f ->
                            if (f is JsonObject && "name" in f) m[f["name"]!!.jsonPrimitive.content] = decode(r, f["type"]!!)
                            else m["$i"] = decode(r, f) // tuple struct
                        }
                        m
                    }
                    "enum" -> {
                        val variants = body["variants"]!!.jsonArray
                        val idx = r.u8()
                        val vo = variants[idx].jsonObject
                        val vname = vo["name"]!!.jsonPrimitive.content
                        val vf = vo["fields"]?.jsonArray
                        if (vf == null) vname
                        else mapOf("variant" to vname) + vf.mapIndexed { i, f ->
                            if (f is JsonObject && "name" in f) f["name"]!!.jsonPrimitive.content to decode(r, f["type"]!!)
                            else "$i" to decode(r, f)
                        }
                    }
                    else -> error("Unsupported type kind")
                }
            }
            else -> error("Unsupported IDL type $o")
        }
    }

    // ---------------------------------------------------------------- accounts

    /**
     * Builds the instruction. Accounts resolve in this order: [known] by name, the IDL's fixed address,
     * then PDA seeds (constants, args, other accounts, and fields of accounts given in [accountFields]).
     * Optional accounts left unresolved are passed as the program id (Anchor's "None").
     */
    fun instruction(
        program: Pubkey,
        ix: String,
        args: Map<String, Any?>,
        known: Map<String, Pubkey>,
        accountFields: Map<String, Map<String, Any?>> = emptyMap(),
        remaining: List<AccountMeta> = emptyList(),
    ): Instruction {
        val def = instructions[ix] ?: error("The program has no instruction '$ix'")
        val resolved = HashMap<String, Pubkey>()
        def.accounts.forEach { a ->
            (known[a.name] ?: a.address?.let { Pubkey(it) })?.let { resolved[a.name] = it }
        }
        var progress = true
        while (progress) {
            progress = false
            def.accounts.filter { it.name !in resolved && it.pda != null }.forEach { a ->
                pda(program, a.pda!!, def, args, resolved, accountFields)?.let { resolved[a.name] = it; progress = true }
            }
        }
        val metas = def.accounts.map { a ->
            val key = resolved[a.name] ?: if (a.optional) program else error("Can't work out account '${a.name}' for $ix")
            AccountMeta(key, signer = a.signer, writable = a.writable && key != program)
        }
        return Instruction(program, metas + remaining, encodeArgs(ix, args))
    }

    private fun pda(
        program: Pubkey,
        pda: JsonObject,
        def: IxDef,
        args: Map<String, Any?>,
        resolved: Map<String, Pubkey>,
        fields: Map<String, Map<String, Any?>>,
    ): Pubkey? {
        val seeds = pda["seeds"]!!.jsonArray.map { seed(it.jsonObject, def, args, resolved, fields) ?: return null }
        val prog = pda["program"]?.let { seed(it.jsonObject, def, args, resolved, fields)?.let { b -> Pubkey(b) } ?: return null } ?: program
        return Pubkey.findProgramAddress(seeds, prog).first
    }

    private fun seed(
        s: JsonObject,
        def: IxDef,
        args: Map<String, Any?>,
        resolved: Map<String, Pubkey>,
        fields: Map<String, Map<String, Any?>>,
    ): ByteArray? = when (s["kind"]!!.jsonPrimitive.content) {
        "const" -> bytes(s["value"]!!)
        "arg" -> {
            val path = s["path"]!!.jsonPrimitive.content
            val root = path.substringBefore('.')
            val argDef = def.args.firstOrNull { it.name == root }
            val v = args[root]
            if (argDef == null || v == null) null
            else BorshWriter().also { encode(it, s["type"] ?: argDef.type, v) }.bytes().let { if (argDef.type.isStringType()) (v as String).toByteArray() else it }
        }
        "account" -> {
            val path = s["path"]!!.jsonPrimitive.content
            val acct = path.substringBefore('.')
            if ('.' !in path) resolved[acct]?.bytes()
            else {
                val field = path.substringAfter('.')
                val v = fields[acct]?.get(field)
                when (v) {
                    null -> null
                    is Pubkey -> v.bytes()
                    is Long -> BorshWriter().u64(v).bytes().let { b ->
                        val t = s["type"]?.jsonPrimitive?.contentOrNull
                        when (t) { "u8" -> b.copyOf(1); "u16" -> b.copyOf(2); "u32" -> b.copyOf(4); else -> b }
                    }
                    is ByteArray -> v
                    else -> null
                }
            }
        }
        else -> null
    }

    private fun JsonElement.isStringType() = this is JsonPrimitive && content == "string"

    fun errorMessage(code: Int): String? = errors[code]?.let { (n, m) -> m.ifBlank { n } }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun parse(text: String): Idl = Idl(json.parseToJsonElement(text).jsonObject)

        private fun bytes(e: JsonElement): ByteArray = e.jsonArray.map { it.jsonPrimitive.int.toByte() }.toByteArray()

        private fun definedName(o: JsonObject): String {
            val d = o["defined"]!!
            return if (d is JsonPrimitive) d.content else d.jsonObject["name"]!!.jsonPrimitive.content
        }

        private fun arrayOf(o: JsonObject): Pair<JsonElement, Int> {
            val a = o["array"]!!.jsonArray
            return a[0] to a[1].jsonPrimitive.int
        }

        private fun num(v: Any?): Number = when (v) {
            is Number -> v
            is Boolean -> if (v) 1 else 0
            is String -> v.toLong()
            else -> error("Expected a number, got $v")
        }

        private fun big(v: Any?): BigInteger = when (v) {
            is BigInteger -> v
            is Number -> BigInteger.valueOf(v.toLong())
            is String -> BigInteger(v)
            else -> error("Expected an integer, got $v")
        }

        @Suppress("UNCHECKED_CAST")
        private fun asList(v: Any?): List<Any?> = when (v) {
            is List<*> -> v
            is ByteArray -> v.map { it.toInt() and 0xFF }
            is LongArray -> v.toList()
            is IntArray -> v.toList()
            else -> error("Expected a list, got $v")
        }
    }
}
