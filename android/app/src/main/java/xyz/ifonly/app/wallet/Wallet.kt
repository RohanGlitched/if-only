package xyz.ifonly.app.wallet

import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.util.Base64
import android.util.Log
import com.solana.mobilewalletadapter.clientlib.ActivityResultSender
import com.solana.mobilewalletadapter.clientlib.AdapterOperations
import com.solana.mobilewalletadapter.clientlib.ConnectionIdentity
import com.solana.mobilewalletadapter.clientlib.MobileWalletAdapter
import com.solana.mobilewalletadapter.clientlib.Solana
import com.solana.mobilewalletadapter.clientlib.TransactionResult
import com.solana.mobilewalletadapter.clientlib.protocol.MobileWalletAdapterClient.AuthorizationResult
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.sol4k.Keypair
import xyz.ifonly.core.data.Api
import xyz.ifonly.core.data.Rpc
import xyz.ifonly.core.data.TxSender
import xyz.ifonly.core.solana.Base58
import xyz.ifonly.core.solana.Instruction
import xyz.ifonly.core.solana.Message
import xyz.ifonly.core.solana.Pubkey
import java.io.IOException

enum class WalletKind { Practice, Phone }

/** Phone wallets we know by name; Solflare first. */
enum class WalletApp(val title: String, val pkg: String, val store: String) {
    Solflare("Solflare", "com.solflare.mobile", "https://play.google.com/store/apps/details?id=com.solflare.mobile"),
    Phantom("Phantom", "app.phantom", "https://play.google.com/store/apps/details?id=app.phantom"),
    Backpack("Backpack", "app.backpack.mobile", "https://play.google.com/store/apps/details?id=app.backpack.mobile");

    fun installed(context: Context): Boolean = try {
        context.packageManager.getPackageInfo(pkg, 0); true
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    /** True if this installed wallet answers Mobile Wallet Adapter (solana-wallet:) intents. */
    fun supportsMwa(context: Context): Boolean {
        val i = android.content.Intent(android.content.Intent.ACTION_VIEW, Uri.parse("solana-wallet:/v1/associate/local?association=x&port=1")).setPackage(pkg)
        return i.resolveActivity(context.packageManager) != null
    }
}

class NoWalletException : IOException("No Solana wallet app found on this phone. Install Solflare, or use a practice wallet.")
class UserDeclinedException(wallet: String? = null) : IOException("Cancelled in ${wallet ?: "your wallet"}. Nothing was sent.")

data class WalletState(val kind: WalletKind?, val address: String?, val label: String?) {
    val connected get() = address != null
}

/**
 * Either a practice keypair sealed by the Android Keystore (fees paid by the If Only relayer), or a
 * phone wallet through Mobile Wallet Adapter (Solflare, Phantom, Backpack, Seed Vault).
 */
class Wallet(context: Context, private val rpc: Rpc, private val api: Api) {
    companion object {
        /** MWA identity: the live site; the wallet loads `icon-512.png` from here. */
        const val IDENTITY_URI = "https://ifonlymarkets.xyz"
    }

    private val prefs = context.getSharedPreferences("ifonly.wallet", Context.MODE_PRIVATE)

    private val adapter = MobileWalletAdapter(
        connectionIdentity = ConnectionIdentity(
            // The icon is resolved relative to the identity URI and must exist (checked: 200, image/png).
            identityUri = Uri.parse(IDENTITY_URI),
            iconUri = Uri.parse("icon-512.png"),
            identityName = "If Only",
        ),
    ).apply {
        // Authorize with chain "solana:devnet", so Solflare and Phantom preview and simulate against devnet.
        blockchain = Solana.Devnet
        authToken = prefs.getString("auth", null)
    }

    /** What the wallet step is doing right now ("Approve in Solflare", "Confirming on Solana"); null when idle. */
    val stage = MutableStateFlow<String?>(null)

    private val _state = MutableStateFlow(read())
    val state: StateFlow<WalletState> = _state

    private fun read() = WalletState(
        prefs.getString("kind", null)?.let { WalletKind.valueOf(it) },
        prefs.getString("address", null),
        prefs.getString("label", null),
    )

    private fun changed() { _state.value = read() }

    /** Re-reads the stored wallet (used after restoring state). */
    fun reload() = changed()

    /** Package of the wallet the user picked; MainActivity points the MWA intent at it. */
    val preferredPackage: String? get() = prefs.getString("pkg", null)

    fun setPreferred(app: WalletApp?) = prefs.edit().putString("pkg", app?.pkg).apply()

    // ---------------------------------------------------------------- practice wallet

    private fun practiceKeypair(): Keypair? =
        prefs.getString("seed_sealed", null)?.let { Keypair.fromSecretKey(KeystoreBox.open(Base64.decode(it, Base64.NO_WRAP))) }

    val hasPracticeKey get() = prefs.contains("seed_sealed")

    fun usePractice(): String {
        val kp = practiceKeypair() ?: Keypair.generate().also { k ->
            prefs.edit().putString("seed_sealed", Base64.encodeToString(KeystoreBox.seal(k.secret.copyOf(32)), Base64.NO_WRAP)).apply()
        }
        prefs.edit()
            .putString("kind", WalletKind.Practice.name)
            .putString("address", kp.publicKey.toBase58())
            .putString("label", "Practice wallet")
            .apply()
        changed()
        return kp.publicKey.toBase58()
    }

    /**
     * The practice key as a 64-byte secret key in base58 (seed then public key), the format Solflare and
     * Phantom import. Only shown behind a confirmation.
     */
    fun exportPracticeKey(): String? {
        val kp = practiceKeypair() ?: return null
        return Base58.encode(kp.secret.copyOf(32) + kp.publicKey.bytes())
    }

    /**
     * Restores a practice key from base58 (64-byte secret key or 32-byte seed) or a JSON byte array, as the web
     * app exports it. Replaces the current practice key. Returns the address.
     */
    fun importPracticeKey(text: String): String {
        val t = text.trim()
        val raw: ByteArray = try {
            if (t.startsWith("[")) t.trim('[', ']').split(',').map { it.trim().toInt().toByte() }.toByteArray() else Base58.decode(t)
        } catch (e: Exception) {
            throw IOException("That isn't a key. Paste the base58 secret key, or the JSON array of numbers.")
        }
        val seed = when (raw.size) {
            64 -> raw.copyOf(32)
            32 -> raw
            else -> throw IOException("A key is 64 bytes (or a 32-byte seed); this is ${raw.size}.")
        }
        val kp = Keypair.fromSecretKey(seed)
        if (raw.size == 64 && !kp.publicKey.bytes().contentEquals(raw.copyOfRange(32, 64))) throw IOException("That key's two halves don't match. Copy it again.")
        prefs.edit()
            .putString("seed_sealed", Base64.encodeToString(KeystoreBox.seal(seed), Base64.NO_WRAP))
            .putString("kind", WalletKind.Practice.name)
            .putString("address", kp.publicKey.toBase58())
            .putString("label", "Practice wallet")
            .apply()
        changed()
        return kp.publicKey.toBase58()
    }

    /** Deletes the practice key from this phone for good. */
    fun removePractice() {
        prefs.edit().remove("seed_sealed").apply()
        runCatching { KeystoreBox.destroy() }
        if (state.value.kind == WalletKind.Practice) prefs.edit().remove("kind").remove("address").remove("label").apply()
        changed()
    }

    // ---------------------------------------------------------------- phone wallet

    suspend fun connectPhone(sender: ActivityResultSender, app: WalletApp?): String {
        setPreferred(app)
        val result = transactFresh(sender) { }
        val auth = when (result) {
            is TransactionResult.Success -> result.authResult
            is TransactionResult.NoWalletFound -> throw NoWalletException()
            is TransactionResult.Failure -> {
                Log.w("IfOnlyWallet", "authorize failed: ${result.message}", result.e)
                // Only a real rejection reads as "Cancelled"; timeouts and wallet errors say what happened.
                if (result.e is InterruptedException || result.message.contains("declin", true) || result.message.contains("reject", true) ||
                    result.message.contains("cancel", true)
                ) throw UserDeclinedException(app?.title)
                throw IOException("${app?.title ?: "The wallet"} didn't connect: ${result.message.ifBlank { "no answer" }}. Open the wallet app and try again.")
            }
        }
        val account = auth.accounts.first()
        val address = Base58.encode(account.publicKey)
        prefs.edit()
            .putString("kind", WalletKind.Phone.name)
            .putString("address", address)
            .putString("auth", auth.authToken)
            .putString("label", walletName(auth, account.accountLabel, app))
            .apply()
        changed()
        return address
    }

    /** Forgets the phone wallet's session here; the practice key, if any, stays. */
    fun disconnect() {
        prefs.edit().remove("kind").remove("address").remove("label").remove("auth").apply()
        adapter.authToken = null
        changed()
    }

    // ---------------------------------------------------------------- sending

    private var relayFeePayer: Pubkey? = null

    /** A [TxSender] bound to the activity's sender (needed for MWA). */
    fun sender(activitySender: () -> ActivityResultSender?): TxSender = object : TxSender {
        override suspend fun send(label: String, instructions: List<Instruction>) = this@Wallet.send(label, instructions, activitySender())
        // Practice and phone wallets both go through the relayer (phone wallets fall back to self-pay).
        override suspend fun feePayer(): String? = relayPayer()?.toBase58()
    }

    private suspend fun relayPayer(): Pubkey? =
        relayFeePayer ?: runCatching { Pubkey(api.relayFeePayer()) }.getOrNull()?.also { relayFeePayer = it }

    suspend fun send(label: String, instructions: List<Instruction>, sender: ActivityResultSender?): String {
        val owner = Pubkey(state.value.address ?: throw IOException("Connect a wallet first."))
        return when (state.value.kind) {
            WalletKind.Practice -> sendPractice(owner, instructions)
            WalletKind.Phone -> {
                val s = sender ?: throw IOException("Open If Only to sign with your wallet.")
                try {
                    sendPhone(owner, instructions, s)
                } finally {
                    stage.value = null
                }
            }
            null -> throw IOException("Connect a wallet first.")
        }.also { Log.i("IfOnlyWallet", "$label sent: $it") }
    }

    private val walletTitle get() = state.value.label ?: "your wallet"

    /**
     * Phone wallets use the relayer too, as the web app does, so they never need devnet SOL: the relayer is
     * the fee payer, the wallet signs as owner (sign-only, built inside the session on a finalized blockhash),
     * and the relayer co-signs and sends. If no relayer answers, or the wallet won't sign for another fee
     * payer, it falls back to the wallet paying its own fee with sign-and-send.
     */
    private suspend fun sendPhone(owner: Pubkey, ixs: List<Instruction>, s: ActivityResultSender): String {
        val payer = relayPayer()
        if (payer != null) {
            // Check it would succeed before bothering the wallet.
            rpc.simulate(Message.compile(payer, rpc.latestBlockhash(), ixs).unsignedTx())
            stage.value = "Approve in $walletTitle"
            val signed = try {
                signOnlyWithWallet(s) { Message.compile(payer, rpc.latestBlockhash(), ixs).unsignedTx() }
            } catch (e: UserDeclinedException) {
                throw e
            } catch (e: NoWalletException) {
                throw e
            } catch (e: IOException) {
                Log.w("IfOnlyWallet", "relayed sign failed, paying own fee instead", e)
                null
            }
            if (signed != null) {
                stage.value = "Confirming on Solana"
                val sig = api.relay(signed)
                rpc.confirm(sig)
                return sig
            }
        }
        rpc.simulate(Message.compile(owner, rpc.latestBlockhash(), ixs).unsignedTx())
        stage.value = "Approve in $walletTitle"
        return signAndSendWithWallet(s) { Message.compile(owner, rpc.latestBlockhash(), ixs).unsignedTx() }
    }

    private suspend fun signOnlyWithWallet(s: ActivityResultSender, build: suspend () -> ByteArray): ByteArray {
        val signed = transactFresh(s) { signTransactions(arrayOf(build())) }
        return when (signed) {
            is TransactionResult.Success -> {
                prefs.edit().putString("auth", signed.authResult.authToken).apply()
                signed.payload.signedPayloads.first()
            }
            is TransactionResult.NoWalletFound -> throw NoWalletException()
            is TransactionResult.Failure -> {
                Log.w("IfOnlyWallet", "signTransactions failed: ${signed.message}", signed.e)
                val c = classify(signed.e, signed.message)
                // A real rejection stops here; other failures let the caller fall back to self-pay.
                if (c is UserDeclinedException) throw c
                throw IOException(signed.message)
            }
        }
    }

    /** The relayer pays the fee: it is the fee payer, we sign as the owner, it co-signs and sends. */
    private suspend fun sendPractice(owner: Pubkey, ixs: List<Instruction>): String {
        val kp = practiceKeypair() ?: throw IOException("The practice wallet is missing. Set it up again in Settings.")
        val payer = relayPayer()
        if (payer != null) {
            val msg = Message.compile(payer, rpc.latestBlockhash(), ixs)
            val tx = msg.tx(mapOf(owner to kp.sign(msg.bytes)))
            rpc.simulate(tx)
            val sig = api.relay(tx)
            rpc.confirm(sig)
            return sig
        }
        // No relayer reachable: pay the fee ourselves if the practice wallet has SOL.
        val msg = Message.compile(owner, rpc.latestBlockhash(), ixs)
        val sig = rpc.send(msg.tx(mapOf(owner to kp.sign(msg.bytes))))
        rpc.confirm(sig)
        return sig
    }

    /**
     * MWA 2.0: sign-and-send first (Solflare, Phantom, Seed Vault); wallets that only sign get the
     * sign-then-we-send path.
     */
    private suspend fun signAndSendWithWallet(s: ActivityResultSender, build: suspend () -> ByteArray): String {
        val sent = transactFresh(s) { signAndSendTransactions(arrayOf(build())) }
        when (sent) {
            is TransactionResult.Success -> {
                prefs.edit().putString("auth", sent.authResult.authToken).apply()
                val sig = Base58.encode(sent.payload.signatures.first())
                stage.value = "Confirming on Solana"
                rpc.confirm(sig)
                return sig
            }
            is TransactionResult.NoWalletFound -> throw NoWalletException()
            is TransactionResult.Failure -> {
                Log.w("IfOnlyWallet", "signAndSend failed: ${sent.message}", sent.e)
                if (classify(sent.e, sent.message) is UserDeclinedException) throw UserDeclinedException(walletTitle)
            }
        }
        val signed = transactFresh(s) { signTransactions(arrayOf(build())) }
        return when (signed) {
            is TransactionResult.Success -> {
                prefs.edit().putString("auth", signed.authResult.authToken).apply()
                stage.value = "Confirming on Solana"
                val sig = rpc.send(signed.payload.signedPayloads.first())
                rpc.confirm(sig)
                sig
            }
            is TransactionResult.NoWalletFound -> throw NoWalletException()
            is TransactionResult.Failure -> {
                Log.w("IfOnlyWallet", "signTransactions failed: ${signed.message}", signed.e)
                throw classify(signed.e, signed.message)
            }
        }
    }

    /** A real rejection reads "Cancelled"; anything else says what went wrong. */
    private fun classify(e: Throwable?, message: String): IOException =
        if (e is InterruptedException || message.contains("declin", true) || message.contains("reject", true) || message.contains("cancel", true)) {
            UserDeclinedException(walletTitle)
        } else {
            IOException("$walletTitle couldn't sign: ${message.ifBlank { "no answer" }}. Nothing was sent. Open the wallet app and try again.")
        }

    private fun walletName(auth: AuthorizationResult, fallback: String?, picked: WalletApp?): String {
        val host = auth.walletUriBase?.host.orEmpty() + " " + (fallback ?: "")
        return when {
            host.contains("solflare", true) -> "Solflare"
            host.contains("phantom", true) -> "Phantom"
            host.contains("backpack", true) -> "Backpack"
            host.contains("seedvault", true) || host.contains("solanamobile", true) -> "Seed Vault"
            picked != null -> picked.title
            else -> fallback ?: "Phone wallet"
        }
    }

    /**
     * Runs a wallet session; if the wallet rejects our saved auth token, forget it and authorize afresh once.
     */
    private suspend fun <T> transactFresh(s: ActivityResultSender, block: suspend AdapterOperations.(AuthorizationResult) -> T): TransactionResult<T> {
        val first = adapter.transact(s, null, block)
        val authFailed = first is TransactionResult.Failure &&
            generateSequence<Throwable>(first.e) { it.cause }.any { it.message?.contains("authoriz", true) == true }
        if (!authFailed || adapter.authToken == null) return first
        adapter.authToken = null
        prefs.edit().remove("auth").apply()
        return adapter.transact(s, null, block)
    }
}
