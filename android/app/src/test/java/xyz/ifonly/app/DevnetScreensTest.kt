package xyz.ifonly.app

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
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
import xyz.ifonly.app.ui.screens.RealityScreen
import xyz.ifonly.app.ui.theme.IfOnlyTheme
import xyz.ifonly.app.ui.theme.ThemeMode
import xyz.ifonly.core.data.Api
import xyz.ifonly.core.data.ChainRepository
import xyz.ifonly.core.data.Rpc

/** Renders screens from a live devnet snapshot: ./gw.sh :app:testDebugUnitTest -Pdevnet=true --tests '*DevnetScreens*' */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h914dp-xxhdpi")
class DevnetScreensTest {
    @get:Rule val rule = createComposeRule()

    private fun render(name: String, content: @androidx.compose.runtime.Composable (xyz.ifonly.core.model.Snapshot, AppViewModel) -> Unit) {
        Assume.assumeTrue(System.getProperty("devnet") == "true")
        val repo = ChainRepository(Rpc("https://api.devnet.solana.com"), Api(BuildConfig.API_BASE))
        val s = runBlocking { repo.snapshot(null) }
        val vm = AppViewModel(ApplicationProvider.getApplicationContext())
        rule.mainClock.autoAdvance = false
        rule.setContent { IfOnlyTheme(ThemeMode.Dark) { content(s, vm) } }
        rule.mainClock.advanceTimeBy(1_500)
        rule.onRoot().captureRoboImage("build/shots/$name.png")
    }

    @Test fun events() = render("devnet-1-events") { s, vm -> EventsScreen(vm, s, PaddingValues(bottom = 72.dp), {}, {}) }

    @Test fun event() = render("devnet-2-event") { s, vm -> EventScreen(vm, s, s.events.first { !it.isReality && it.isOpen && it.markets.size > 1 }.id) {} }

    @Test fun reality() = render("devnet-3-reality") { s, vm -> RealityScreen(vm, s, PaddingValues(bottom = 72.dp)) }
}
