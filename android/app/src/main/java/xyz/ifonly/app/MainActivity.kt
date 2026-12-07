package xyz.ifonly.app

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import com.solana.mobilewalletadapter.clientlib.ActivityResultSender
import xyz.ifonly.app.ui.AppRoot
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.theme.IfOnlyTheme
import xyz.ifonly.app.ui.theme.ThemeMode

class MainActivity : ComponentActivity() {
    private val vm: AppViewModel by viewModels()
    private val deepLink = mutableStateOf<Long?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // MWA needs a sender registered before the activity starts.
        vm.sender = ActivityResultSender(this)
        handle(intent)
        enableEdgeToEdge()
        setContent {
            val mode by vm.graph.theme.collectAsState()
            val dark = when (mode) {
                ThemeMode.System -> isSystemInDarkTheme()
                ThemeMode.Light -> false
                ThemeMode.Dark -> true
            }
            DisposableEffect(dark) {
                enableEdgeToEdge(
                    statusBarStyle = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
                    navigationBarStyle = if (dark) SystemBarStyle.dark(Color.TRANSPARENT) else SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT),
                )
                onDispose {}
            }
            IfOnlyTheme(mode) { AppRoot(vm, deepLink) }
        }
    }

    override fun onStart() {
        super.onStart()
        vm.startPolling()
    }

    override fun onStop() {
        vm.stopPolling()
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handle(intent)
    }

    /** ifonly://event/{id} (notifications) and https://ifonlymarkets.xyz/trade/{id}. */
    private fun handle(intent: Intent?) {
        val uri = intent?.data ?: return
        val id = when {
            uri.scheme == "ifonly" && uri.host == "event" -> uri.lastPathSegment
            uri.host == "ifonlymarkets.xyz" -> uri.pathSegments.getOrNull(1)
            else -> null
        }?.toLongOrNull()
        if (id != null) deepLink.value = id
    }

    /**
     * Points the Mobile Wallet Adapter intent at the wallet the user picked (Solflare, Phantom or
     * Backpack) instead of the system chooser, when that wallet is installed.
     */
    @Deprecated("Routed through by the activity result registry")
    override fun startActivityForResult(intent: Intent, requestCode: Int, options: Bundle?) {
        val pkg = vm.wallet.preferredPackage
        if (pkg != null && (intent.scheme == "solana-wallet" || intent.data?.scheme == "solana-wallet")) {
            val targeted = Intent(intent).setPackage(pkg)
            if (targeted.resolveActivity(packageManager) != null) {
                @Suppress("DEPRECATION")
                super.startActivityForResult(targeted, requestCode, options)
                return
            }
        }
        @Suppress("DEPRECATION")
        super.startActivityForResult(intent, requestCode, options)
    }
}
