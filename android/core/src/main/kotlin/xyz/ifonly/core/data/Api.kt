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
class Api(private val base: String) {
    private val json = Json { ignoreUnknownKeys = true }

    private suspend fun request(path: String, body: JsonObject?): JsonObject = withContext(Dispatchers.IO) {
        val conn = (URI(base.trimEnd('/') + path).toURL().openConnection() as HttpURLConnection).apply {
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
                val msg = o?.get("error")?.jsonPrimitive?.contentOrNull ?: "The If Only service answered $code."
                throw IOException(msg)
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

    suspend fun faucet(owner: String): String? =
        request("/api/faucet", buildJsonObject { put("owner", owner) })["signature"]?.jsonPrimitive?.contentOrNull
}
