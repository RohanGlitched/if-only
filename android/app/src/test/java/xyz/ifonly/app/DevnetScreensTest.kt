package xyz.ifonly.app

import android.content.Context
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.runtime.Composable
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import kotlinx.coroutines.runBlocking
import org.junit.Assume
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.screens.EventScreen
import xyz.ifonly.app.ui.screens.EventsScreen
import xyz.ifonly.app.ui.screens.PortfolioScreen
import xyz.ifonly.app.ui.screens.RealityScreen
import xyz.ifonly.app.ui.screens.SettingsScreen
import xyz.ifonly.app.ui.theme.IfOnlyTheme
import xyz.ifonly.app.ui.theme.ThemeMode
import xyz.ifonly.core.data.Api
import xyz.ifonly.core.data.ChainRepository
import xyz.ifonly.core.data.Rpc
import xyz.ifonly.core.model.Snapshot
import java.io.File

/**
 * Screens rendered from LIVE devnet data only. The wallet is the practice key that :core's DevnetFlowTest
 * funded and traded with through the relayer (core/build/devnet-owner.txt), so balances and positions are real.
 * ./gw.sh :core:test -Pdevnet=true --tests '*DevnetFlow*' then ./gw.sh :app:testDebugUnitTest -Pdevnet=true --tests '*DevnetScreens*'
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h914dp-xxhdpi")
class DevnetScreensTest {
    @get:Rule val rule = createComposeRule()

    private val ownerFile = listOf("../core/build/devnet-owner.txt", "core/build/devnet-owner.txt").map { File(it) }.firstOrNull { it.exists() }
    private val owner: String? = ownerFile?.readLines()?.getOrNull(0)
    private val flowEvent: Long? = ownerFile?.readLines()?.getOrNull(1)?.toLongOrNull()

    private fun live(): Pair<Snapshot, AppViewModel> {
        Assume.assumeTrue(System.getProperty("devnet") == "true")
        val ctx = ApplicationProvider.getApplicationContext<Context>()
        if (owner != null) {
            // The practice wallet DevnetFlowTest created (address only; nothing is signed here).
            ctx.getSharedPreferences("ifonly.wallet", Context.MODE_PRIVATE).edit()
                .putString("kind", "Practice").putString("address", owner).putString("label", "Practice wallet").commit()
        }
        val vm = AppViewModel(ApplicationProvider.getApplicationContext())
        vm.wallet.reload()
        vm.graph.setSource(Source.Devnet)
        val repo = ChainRepository(Rpc(BuildConfig.RPC_URL, BuildConfig.RPC_FALLBACK, BuildConfig.RPC_PUBLIC), Api(BuildConfig.API_BASE, BuildConfig.API_FALLBACK))
        return runBlocking { repo.snapshot(owner) } to vm
    }

    private fun render(name: String, dark: Boolean = true, after: () -> Unit = {}, content: @Composable (Snapshot, AppViewModel) -> Unit) {
        val (s, vm) = live()
        rule.mainClock.autoAdvance = false
        rule.setContent { IfOnlyTheme(if (dark) ThemeMode.Dark else ThemeMode.Light) { content(s, vm) } }
        rule.mainClock.advanceTimeBy(1_500)
        after()
        rule.onRoot().captureRoboImage("build/shots/devnet/$name.png")
    }

    private fun eventId(s: Snapshot) = flowEvent?.takeIf { s.event(it) != null } ?: s.events.first { !it.isReality && it.isOpen }.id
    private val pad = PaddingValues(bottom = 72.dp)

    @Test fun events() = render("devnet-01-events") { s, vm -> EventsScreen(vm, s, pad, {}, {}) }
    @Test fun eventsLight() = render("devnet-02-events-light", dark = false) { s, vm -> EventsScreen(vm, s, pad, {}, {}) }
    @Test fun event() = render("devnet-03-event") { s, vm -> EventScreen(vm, s, eventId(s)) {} }
    @Test fun eventLight() = render("devnet-04-event-light", dark = false) { s, vm -> EventScreen(vm, s, eventId(s)) {} }
    @Test fun scrub() = render("devnet-05-event-scrub", after = {
        rule.onNodeWithTag("fork").performTouchInput { down(Offset(width * 0.5f, height * 0.5f)); moveBy(Offset(20f, 0f)); moveBy(Offset(80f, 0f)); moveBy(Offset(160f, 0f)) }
        rule.mainClock.advanceTimeBy(300)
    }) { s, vm -> EventScreen(vm, s, eventId(s)) {} }
    @Test fun ticket() = render("devnet-06-ticket", after = {
        rule.onNodeWithText("Trade in YES world").performClick(); rule.mainClock.advanceTimeBy(900)
    }) { s, vm -> EventScreen(vm, s, eventId(s)) {} }
    @Test fun reality() = render("devnet-07-reality") { s, vm -> RealityScreen(vm, s, pad) }
    @Test fun portfolio() = render("devnet-08-portfolio") { s, vm -> PortfolioScreen(vm, s, pad) {} }
    @Test fun portfolioLight() = render("devnet-09-portfolio-light", dark = false) { s, vm -> PortfolioScreen(vm, s, pad) {} }
    @Test fun settings() = render("devnet-10-settings") { s, vm -> SettingsScreen(vm, s, pad) {} }
}
