package xyz.ifonly.app

import android.app.Application
import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import xyz.ifonly.app.notify.Notifier
import xyz.ifonly.app.notify.ResolutionWorker
import xyz.ifonly.app.ui.theme.ThemeMode
import xyz.ifonly.app.wallet.Wallet
import xyz.ifonly.core.data.Api
import xyz.ifonly.core.data.ChainRepository
import xyz.ifonly.core.data.Repository
import xyz.ifonly.core.data.Rpc
import xyz.ifonly.core.sim.FakeRepository
import xyz.ifonly.core.sim.StateStore
import java.util.concurrent.TimeUnit

class IfOnlyApplication : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
        Notifier.createChannel(this)
        runCatching { scheduleResolutionChecks(this) }
    }

    companion object {
        fun scheduleResolutionChecks(context: Context) {
            val req = PeriodicWorkRequestBuilder<ResolutionWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork("resolution-checks", ExistingPeriodicWorkPolicy.KEEP, req)
        }
    }
}

enum class Source { Simulated, Devnet }

/** App-wide settings and services. */
class AppGraph(context: Context) {
    private val prefs = context.getSharedPreferences("ifonly.app", Context.MODE_PRIVATE)
    val rpc = Rpc(BuildConfig.RPC_URL, BuildConfig.RPC_FALLBACK, BuildConfig.RPC_PUBLIC)
    val api = Api(BuildConfig.API_BASE, BuildConfig.API_FALLBACK)
    val wallet = Wallet(context, rpc, api)

    private val simStore = object : StateStore {
        private val p = context.getSharedPreferences("ifonly.sim", Context.MODE_PRIVATE)
        override fun load() = p.getString("state", null)
        override fun save(json: String) = p.edit().putString("state", json).apply()
    }
    val simulated: FakeRepository by lazy { FakeRepository(simStore) }
    val chain: ChainRepository by lazy { ChainRepository(rpc, api, BuildConfig.PROGRAM_ID) }

    private val _source = MutableStateFlow(
        prefs.getString("source", null)?.let { Source.valueOf(it) } ?: if (BuildConfig.DEFAULT_SOURCE == "devnet") Source.Devnet else Source.Simulated,
    )
    val source: StateFlow<Source> = _source
    fun setSource(s: Source) { prefs.edit().putString("source", s.name).apply(); _source.value = s }
    val repository: Repository get() = if (source.value == Source.Devnet) chain else simulated

    private val _theme = MutableStateFlow(prefs.getString("theme", null)?.let { ThemeMode.valueOf(it) } ?: ThemeMode.System)
    val theme: StateFlow<ThemeMode> = _theme
    fun setTheme(t: ThemeMode) { prefs.edit().putString("theme", t.name).apply(); _theme.value = t }

    private val _onboarded = MutableStateFlow(prefs.getBoolean("onboarded", false))
    val onboarded: StateFlow<Boolean> = _onboarded
    fun setOnboarded(v: Boolean) { prefs.edit().putBoolean("onboarded", v).apply(); _onboarded.value = v }

    private val _followed = MutableStateFlow(prefs.getStringSet("followed", emptySet())!!.mapNotNull { it.toLongOrNull() }.toSet())
    val followed: StateFlow<Set<Long>> = _followed
    fun toggleFollow(id: Long) {
        val next = if (id in _followed.value) _followed.value - id else _followed.value + id
        prefs.edit().putStringSet("followed", next.map { it.toString() }.toSet()).apply()
        _followed.value = next
    }

    private val _notify = MutableStateFlow(prefs.getBoolean("notify", true))
    val notify: StateFlow<Boolean> = _notify
    fun setNotify(v: Boolean) { prefs.edit().putBoolean("notify", v).apply(); _notify.value = v }

    /** Events we've already told the user about (keyed by source, so devnet and simulated ids don't clash). */
    fun notified(id: Long) = prefs.getStringSet("notified", emptySet())!!.contains("${source.value}:$id")
    fun markNotified(id: Long) {
        val s = prefs.getStringSet("notified", emptySet())!!.toMutableSet()
        s += "${source.value}:$id"
        prefs.edit().putStringSet("notified", s).apply()
    }
}

val Context.graph: AppGraph get() = (applicationContext as IfOnlyApplication).graph
