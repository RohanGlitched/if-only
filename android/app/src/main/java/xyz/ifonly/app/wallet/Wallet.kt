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
}

class NoWalletException : IOException("No Solana wallet app found on this phone. Install Solflare, or use a practice wallet.")
class UserDeclinedException : IOException("The wallet request was declined.")

data class WalletState(val kind: WalletKind?, val address: String?, val label: String?) {
    val connected get() = address != null
}

/**
 * Either a practice keypair sealed by the Android Keystore (fees paid by the If Only relayer), or a
 * phone wallet through Mobile Wallet Adapter (Solflare, Phantom, Backpack, Seed Vault).
 */
class Wallet(context: Context, private val rpc: Rpc, private val api: Api) {
    private val prefs = context.getSharedPreferences("ifonly.wallet", Context.MODE_PRIVATE)

    private val adapter = MobileWalletAdapter(
        connectionIdentity = ConnectionIdentity(
            identityUri = Uri.parse("https://ifonlymarkets.xyz"),
            iconUri = Uri.parse("favicon.ico"),
            identityName = "If Only",
        ),
    ).apply {
        blockchain = Solana.Devnet
        authToken = prefs.getString("auth", null)
    }

    private val _state = MutableStateFlow(read())
    val state: StateFlow<WalletState> = _state

    private fun read() = WalletState(
        prefs.getString("kind", null)?.let { WalletKind.valueOf(it) },
        prefs.getString("address", null),
        prefs.getString("label", null),
    )

    private fun changed() { _state.value = read() }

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
            is TransactionResult.Failure -> throw UserDeclinedException()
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
        override suspend fun feePayer(): String? =
            if (state.value.kind == WalletKind.Practice) relayPayer()?.toBase58() else null
    }

    private suspend fun relayPayer(): Pubkey? =
        relayFeePayer ?: runCatching { Pubkey(api.relayFeePayer()) }.getOrNull()?.also { relayFeePayer = it }

    suspend fun send(label: String, instructions: List<Instruction>, sender: ActivityResultSender?): String {
        val owner = Pubkey(state.value.address ?: throw IOException("Connect a wallet first."))
        return when (state.value.kind) {
            WalletKind.Practice -> sendPractice(owner, instructions)
            WalletKind.Phone -> {
                val s = sender ?: throw IOException("Open If Only to sign with your wallet.")
                // Check it would succeed before bothering the wallet, then build it fresh inside the session.
                rpc.simulate(Message.compile(owner, rpc.latestBlockhash(), instructions).unsignedTx())
                signAndSendWithWallet(s) { Message.compile(owner, rpc.latestBlockhash(), instructions).unsignedTx() }
            }
            null -> throw IOException("Connect a wallet first.")
        }.also { Log.i("IfOnlyWallet", "$label sent: $it") }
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
                rpc.confirm(sig)
                return sig
            }
            is TransactionResult.NoWalletFound -> throw NoWalletException()
            is TransactionResult.Failure -> {
                Log.w("IfOnlyWallet", "signAndSend failed: ${sent.message}", sent.e)
                if (sent.e is InterruptedException || sent.message.contains("declin", true) || sent.message.contains("reject", true)) throw UserDeclinedException()
            }
        }
        val signed = transactFresh(s) { signTransactions(arrayOf(build())) }
        return when (signed) {
            is TransactionResult.Success -> {
                prefs.edit().putString("auth", signed.authResult.authToken).apply()
                val sig = rpc.send(signed.payload.signedPayloads.first())
                rpc.confirm(sig)
                sig
            }
            is TransactionResult.NoWalletFound -> throw NoWalletException()
            is TransactionResult.Failure -> {
                Log.w("IfOnlyWallet", "signTransactions failed: ${signed.message}", signed.e)
                throw UserDeclinedException()
            }
        }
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
