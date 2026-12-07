package xyz.ifonly.core.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.util.Base64

/**
 * The web API the app uses (base URL = BuildConfig.API_BASE).
 *
 *   GET  /api/relay            → { "feePayer": "<pubkey>" }
 *   POST /api/relay  { tx }    → { "signature": "<sig>" }
 *        tx = base64 wire transaction whose fee payer is `feePayer`, already signed by the user;
 *        the server checks it only calls the If Only program (plus ATA/compute budget), co-signs and sends.
 *   POST /api/faucet { owner } → { "signature": "<sig>", "usdc": <6dp>, "sol": <lamports> }
 *        mints test USDC to the owner's token account and tops up a little SOL for account rent.
 */
class Api(vararg bases: String) {
    private val json = Json { ignoreUnknownKeys = true }
    private val bases = bases.filter { it.isNotBlank() }.map { it.trimEnd('/') }.distinct()
    @Volatile private var current = 0

    /** The base URL in use (the primary until it fails to resolve or answer, then the next one). */
    val base: String get() = bases[current]

    /** Thrown for answers that came from the service itself (4xx with a message): no failover for those. */
    private class ServiceError(message: String) : IOException(message)

    private suspend fun request(path: String, body: JsonObject?): JsonObject {
        var last: IOException? = null
        for (attempt in bases.indices) {
            try {
                return requestOnce(bases[current], path, body)
            } catch (e: ServiceError) {
                throw IOException(e.message)
            } catch (e: IOException) {
                // DNS, connect, TLS, 5xx or a non-JSON page: try the next base and keep using it.
                last = e
                if (current < bases.size - 1) current++ else break
            }
        }
        throw last ?: IOException("The If Only service is unavailable right now.")
    }

    private suspend fun requestOnce(base: String, path: String, body: JsonObject?): JsonObject = withContext(Dispatchers.IO) {
        val conn = (URI(base + path).toURL().openConnection() as HttpURLConnection).apply {
            requestMethod = if (body == null) "GET" else "POST"
            connectTimeout = 12_000
            readTimeout = 45_000
            setRequestProperty("Content-Type", "application/json")
            doOutput = body != null
        }
        try {
            body?.let { b -> conn.outputStream.use { it.write(b.toString().toByteArray()) } }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader()?.use { it.readText() } ?: ""
            val o = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull()
            if (code !in 200..299) {
                val msg = o?.get("error")?.jsonPrimitive?.contentOrNull
                // A JSON error from our own API is final; anything else means this host isn't serving the API.
                if (msg != null && code in 400..499) throw ServiceError(msg)
                throw IOException(msg ?: "The If Only service answered $code.")
            }
            o ?: throw IOException("The If Only service sent an unexpected reply.")
        } finally {
            conn.disconnect()
        }
    }

    suspend fun relayFeePayer(): String =
        request("/api/relay", null)["feePayer"]?.jsonPrimitive?.contentOrNull ?: throw IOException("The relayer is unavailable right now.")

    suspend fun relay(tx: ByteArray): String =
        request("/api/relay", buildJsonObject { put("tx", Base64.getEncoder().encodeToString(tx)) })["signature"]!!.jsonPrimitive.content

    /** [rent] false: program v3 client (the relayer pays world-account rent), so the faucet sends no SOL. */
    suspend fun faucet(owner: String, rent: Boolean = false): String? =
        request("/api/faucet", buildJsonObject { put("owner", owner); put("rent", rent) })["signature"]?.jsonPrimitive?.contentOrNull
}
