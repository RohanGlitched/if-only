package xyz.ifonly.core.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.util.Base64

class RpcException(message: String, val logs: List<String> = emptyList()) : IOException(message)

/**
 * A small Solana JSON-RPC client (pure JVM, so it is testable off-device). Takes a primary URL and
 * fallbacks: if the primary can't be reached (not just rate-limited), later calls use the next one.
 */
class Rpc(vararg urls: String) {
    private val urls = urls.filter { it.isNotBlank() }.distinct()
    @Volatile private var current = 0
    val url: String get() = urls[current]
    private val json = Json { ignoreUnknownKeys = true }
    private var nextId = 1

    private suspend fun call(method: String, params: JsonArray): JsonElement = withContext(Dispatchers.IO) {
        var attempt = 0
        while (true) {
            try {
                return@withContext callOnce(method, params)
            } catch (e: RpcException) {
                throw e
            } catch (e: IOException) {
                // Public devnet RPC rate-limits bursts (HTTP 429); back off and retry.
                val limited = e.message?.contains("429") == true
                if (!limited && current < urls.size - 1) { current++; continue }
                if (++attempt >= if (limited) 6 else 4) throw IOException("Can't reach Solana devnet. Check your connection and try again.", e)
                delay(if (limited) 900L * attempt else 400L * attempt * attempt)
            }
        }
        @Suppress("UNREACHABLE_CODE")
        JsonNull
    }

    private fun callOnce(method: String, params: JsonArray): JsonElement {
        val body = buildJsonObject {
            put("jsonrpc", "2.0"); put("id", nextId++); put("method", method); put("params", params)
        }
        val conn = (URI(urls[current]).toURL().openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 12_000
            readTimeout = 20_000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            if (code == 429 || code !in 200..299) throw IOException("RPC HTTP $code")
            val text = conn.inputStream.bufferedReader().use { it.readText() }
            val o = try { json.parseToJsonElement(text).jsonObject } catch (e: Exception) { throw IOException("RPC answered with something other than JSON", e) }
            o["error"]?.takeIf { it !is JsonNull }?.jsonObject?.let { err ->
                val logs = (err["data"] as? JsonObject)?.get("logs")?.let { l -> (l as? JsonArray)?.map { it.jsonPrimitive.content } } ?: emptyList()
                throw RpcException(err["message"]?.jsonPrimitive?.contentOrNull ?: "RPC error", logs)
            }
            return o["result"] ?: JsonNull
        } finally {
            conn.disconnect()
        }
    }

    private fun cfg(vararg pairs: Pair<String, Any>) = buildJsonObject {
        pairs.forEach { (k, v) ->
            when (v) {
                is String -> put(k, v)
                is Boolean -> put(k, v)
                is Number -> put(k, v)
                is JsonElement -> put(k, v)
            }
        }
    }

    private fun b64(s: String): ByteArray = Base64.getDecoder().decode(s)

    suspend fun latestBlockhash(): String =
        // Finalized: every node behind a load-balanced RPC already knows it.
        call("getLatestBlockhash", buildJsonArray { add(cfg("commitment" to "finalized")) })
            .jsonObject["value"]!!.jsonObject["blockhash"]!!.jsonPrimitive.content

    suspend fun balance(address: String): Long =
        call("getBalance", buildJsonArray { add(JsonPrimitive(address)); add(cfg("commitment" to "confirmed")) }).jsonObject["value"]!!.jsonPrimitive.long

    data class AccountInfo(val owner: String, val data: ByteArray, val lamports: Long)

    private fun info(v: JsonElement?): AccountInfo? {
        if (v == null || v is JsonNull) return null
        val o = v.jsonObject
        return AccountInfo(o["owner"]!!.jsonPrimitive.content, b64(o["data"]!!.jsonArray[0].jsonPrimitive.content), o["lamports"]!!.jsonPrimitive.long)
    }

    suspend fun account(address: String): AccountInfo? =
        info(call("getAccountInfo", buildJsonArray { add(JsonPrimitive(address)); add(cfg("encoding" to "base64", "commitment" to "confirmed")) }).jsonObject["value"])

    suspend fun accounts(addresses: List<String>): List<AccountInfo?> {
        val out = ArrayList<AccountInfo?>()
        addresses.chunked(100).forEach { chunk ->
            val res = call(
                "getMultipleAccounts",
                buildJsonArray { add(JsonArray(chunk.map { JsonPrimitive(it) })); add(cfg("encoding" to "base64", "commitment" to "confirmed")) },
            )
            res.jsonObject["value"]!!.jsonArray.forEach { out += info(it) }
        }
        return out
    }

    /** getProgramAccounts with memcmp filters (offset to base58 bytes). */
    suspend fun programAccounts(program: String, memcmp: List<Pair<Int, String>>, dataSize: Int? = null): List<Pair<String, ByteArray>> {
        val filters = buildJsonArray {
            dataSize?.let { add(buildJsonObject { put("dataSize", it) }) }
            memcmp.forEach { (o, b) -> add(buildJsonObject { put("memcmp", buildJsonObject { put("offset", o); put("bytes", b) }) }) }
        }
        val arr = call(
            "getProgramAccounts",
            buildJsonArray { add(JsonPrimitive(program)); add(cfg("encoding" to "base64", "commitment" to "confirmed", "filters" to filters)) },
        ).jsonArray
        return arr.map { e ->
            val o = e.jsonObject
            o["pubkey"]!!.jsonPrimitive.content to b64(o["account"]!!.jsonObject["data"]!!.jsonArray[0].jsonPrimitive.content)
        }
    }

    suspend fun requestAirdrop(address: String, lamports: Long): String =
        call("requestAirdrop", buildJsonArray { add(JsonPrimitive(address)); add(JsonPrimitive(lamports)) }).jsonPrimitive.content

    suspend fun tokenBalance(account: String): Long = try {
        call("getTokenAccountBalance", buildJsonArray { add(JsonPrimitive(account)); add(cfg("commitment" to "confirmed")) })
            .jsonObject["value"]!!.jsonObject["amount"]!!.jsonPrimitive.content.toLong()
    } catch (e: RpcException) {
        0L // no token account yet
    }

    data class Simulation(val err: String?, val logs: List<String>, val returnData: ByteArray?, val unitsConsumed: Long?)

    /** Full simulation result, including the program's return data (used by quote_swap). */
    suspend fun simulateDetailed(tx: ByteArray): Simulation {
        val v = call(
            "simulateTransaction",
            buildJsonArray {
                add(JsonPrimitive(Base64.getEncoder().encodeToString(tx)))
                add(cfg("encoding" to "base64", "commitment" to "confirmed", "sigVerify" to false, "replaceRecentBlockhash" to true))
            },
        ).jsonObject["value"]!!.jsonObject
        val err = v["err"]?.takeIf { it !is JsonNull }?.toString()
        val logs = (v["logs"] as? JsonArray)?.map { it.jsonPrimitive.content } ?: emptyList()
        val rd = (v["returnData"] as? JsonObject)?.get("data")?.jsonArray?.get(0)?.jsonPrimitive?.content?.let { b64(it) }
        val units = v["unitsConsumed"]?.takeIf { it !is JsonNull }?.jsonPrimitive?.long
        return Simulation(err, logs, rd, units)
    }

    /** Simulates without signature checks, so failures surface with program logs before any wallet prompt. */
    suspend fun simulate(tx: ByteArray) {
        val res = call(
            "simulateTransaction",
            buildJsonArray {
                add(JsonPrimitive(Base64.getEncoder().encodeToString(tx)))
                add(cfg("encoding" to "base64", "commitment" to "confirmed", "sigVerify" to false, "replaceRecentBlockhash" to true))
            },
        ).jsonObject["value"]!!.jsonObject
        val err = res["err"]
        if (err != null && err !is JsonNull) {
            val logs = (res["logs"] as? JsonArray)?.map { it.jsonPrimitive.content } ?: emptyList()
            throw RpcException("Transaction failed: $err", logs)
        }
    }

    suspend fun send(tx: ByteArray): String {
        simulate(tx)
        return call(
            "sendTransaction",
            buildJsonArray {
                add(JsonPrimitive(Base64.getEncoder().encodeToString(tx)))
                add(cfg("encoding" to "base64", "skipPreflight" to true, "maxRetries" to 5))
            },
        ).jsonPrimitive.content
    }

    /** Waits until the signature is confirmed, or throws after about 45 s. */
    suspend fun confirm(signature: String) {
        repeat(60) {
            val res = call("getSignatureStatuses", buildJsonArray { add(buildJsonArray { add(JsonPrimitive(signature)) }) })
            val st = res.jsonObject["value"]!!.jsonArray.getOrNull(0)
            if (st != null && st !is JsonNull) {
                val o = st.jsonObject
                val err = o["err"]
                if (err != null && err !is JsonNull) throw RpcException("Transaction failed: $err")
                val c = o["confirmationStatus"]?.jsonPrimitive?.contentOrNull
                if (c == "confirmed" || c == "finalized") return
            }
            delay(750)
        }
        throw IOException("Solana devnet is slow to confirm. Your transaction may still land; pull to refresh in a minute.")
    }
}
