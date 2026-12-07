package xyz.ifonly.app.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.solana.mobilewalletadapter.clientlib.ActivityResultSender
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import xyz.ifonly.app.Source
import xyz.ifonly.app.graph
import xyz.ifonly.app.notify.Notifier
import xyz.ifonly.app.wallet.WalletApp
import xyz.ifonly.core.data.Actor
import xyz.ifonly.core.data.RpcException
import xyz.ifonly.core.data.TxResult
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.UserFacingException
import xyz.ifonly.core.model.World

data class Toast(val text: String, val signature: String? = null, val error: Boolean = false)

class AppViewModel(app: Application) : AndroidViewModel(app) {
    val graph = app.graph
    val wallet = graph.wallet

    /** Set by MainActivity; MWA needs an activity to launch the wallet from. */
    var sender: ActivityResultSender? = null

    private val _snapshot = MutableStateFlow<Snapshot?>(null)
    val snapshot: StateFlow<Snapshot?> = _snapshot

    private val _loadError = MutableStateFlow<String?>(null)
    val loadError: StateFlow<String?> = _loadError

    /** Label of the action in flight, e.g. "Opening long". */
    private val _busy = MutableStateFlow<String?>(null)
    val busy: StateFlow<String?> = _busy

    private val _toasts = MutableSharedFlow<Toast>(extraBufferCapacity = 4)
    val toasts: SharedFlow<Toast> = _toasts

    private var poller: Job? = null

    fun startPolling() {
        if (poller?.isActive == true) return
        poller = viewModelScope.launch {
            while (isActive) {
                refresh()
                delay(if (graph.source.value == Source.Simulated) 1_000 else 5_000)
            }
        }
    }

    fun stopPolling() { poller?.cancel(); poller = null }

    suspend fun refresh() {
        try {
            val s = graph.repository.snapshot(wallet.state.value.address)
            _snapshot.value = s
            _loadError.value = null
            Notifier.check(getApplication(), s)
        } catch (e: UserFacingException) {
            _loadError.value = e.message
        } catch (e: Exception) {
            _loadError.value = e.message ?: "Can't load markets right now."
        }
    }

    fun setSource(s: Source) {
        graph.setSource(s)
        _snapshot.value = null
        viewModelScope.launch { refresh() }
    }

    private fun actor(): Actor {
        val address = wallet.state.value.address ?: throw UserFacingException("Choose a wallet first.")
        return Actor(address, wallet.sender { sender })
    }

    private fun run(label: String, block: suspend (Actor) -> TxResult, onDone: () -> Unit = {}) {
        if (_busy.value != null) return
        viewModelScope.launch {
            _busy.value = label
            try {
                val r = block(actor())
                _toasts.emit(Toast(r.summary, r.signature))
                refresh()
                onDone()
            } catch (e: UserFacingException) {
                _toasts.emit(Toast(e.message ?: "That didn't work.", error = true))
            } catch (e: xyz.ifonly.app.wallet.UserDeclinedException) {
                _toasts.emit(Toast(e.message ?: "Cancelled. Nothing was sent."))
            } catch (e: RpcException) {
                _toasts.emit(Toast(graph.chain.explain(e), error = true))
            } catch (e: Exception) {
                _toasts.emit(Toast(e.message ?: "That didn't work. Try again.", error = true))
            } finally {
                _busy.value = null
            }
        }
    }

    fun faucet() = run("Getting practice dollars", { graph.repository.faucet(it) })
    fun split(eventId: Long, usdc: Long, onDone: () -> Unit = {}) = run("Splitting", { graph.repository.split(it, eventId, usdc) }, onDone)
    fun merge(eventId: Long, usdc: Long, onDone: () -> Unit = {}) = run("Merging", { graph.repository.merge(it, eventId, usdc) }, onDone)
    fun swap(eventId: Long, dir: PmAmm.Dir, amountIn: Long, minOut: Long, onDone: () -> Unit = {}) =
        run("Buying odds", { graph.repository.swap(it, eventId, dir, amountIn, minOut) }, onDone)
    fun trade(eventId: Long, world: World, marketIdx: Int, size: Long, onDone: () -> Unit = {}) =
        run(if (size > 0) "Opening long" else "Opening short", { graph.repository.trade(it, eventId, world, marketIdx, size, 150) }, onDone)
    fun close(eventId: Long, world: World, marketIdx: Int, size: Long) =
        run("Closing", { graph.repository.trade(it, eventId, world, marketIdx, -size, 300) })
    fun land(eventId: Long) = run("Landing in Reality", { graph.repository.land(it, eventId) })

    fun usePractice() {
        wallet.usePractice()
        viewModelScope.launch { refresh() }
    }

    fun connect(app: WalletApp?, onDone: () -> Unit) {
        val s = sender ?: return
        viewModelScope.launch {
            _busy.value = "Opening ${app?.title ?: "your wallet"}"
            try {
                val address = wallet.connectPhone(s, app)
                refresh()
                onDone()
                _toasts.emit(Toast("Connected ${wallet.state.value.label ?: "wallet"} ${address.take(4)}…${address.takeLast(4)}"))
                // A fresh wallet starts with practice dollars, as the practice wallet does.
                if ((_snapshot.value?.usdc ?: 0L) == 0L) {
                    _busy.value = null
                    faucet()
                }
            } catch (e: xyz.ifonly.app.wallet.UserDeclinedException) {
                _toasts.emit(Toast(e.message ?: "Cancelled. Nothing was sent."))
            } catch (e: Exception) {
                _toasts.emit(Toast(e.message ?: "The wallet didn't connect.", error = true))
            } finally {
                if (_busy.value?.startsWith("Opening") == true) _busy.value = null
            }
        }
    }

    fun toast(text: String) { _toasts.tryEmit(Toast(text)) }
}
