package xyz.ifonly.app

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
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.screens.EventScreen
import xyz.ifonly.app.ui.screens.EventsScreen
import xyz.ifonly.app.ui.screens.Onboarding
import xyz.ifonly.app.ui.screens.PortfolioScreen
import xyz.ifonly.app.ui.screens.RealityScreen
import xyz.ifonly.app.ui.screens.SettingsScreen
import xyz.ifonly.app.ui.theme.IfOnlyTheme
import xyz.ifonly.app.ui.theme.ThemeMode
import xyz.ifonly.core.data.Actor
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.sim.Background
import xyz.ifonly.core.sim.FakeRepository
import xyz.ifonly.core.sim.MemoryStore
import java.time.LocalDateTime
import java.time.ZoneOffset

/**
 * Renders each screen on the JVM against the deterministic SIMULATOR, for layout review only. The data is
 * invented, so the source is set to Simulated (the badge reads "Simulated") and files are written to
 * app/build/shots/simulated/SIMULATED-*.png. Use DevnetScreensTest for anything shown publicly.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "w411dp-h914dp-xxhdpi")
class ScreensTest {
    @get:Rule val rule = createComposeRule()

    private var now = LocalDateTime.of(2026, 12, 8, 12, 4, 0).toEpochSecond(ZoneOffset.UTC)
    private val repo = FakeRepository(MemoryStore()) { now }
    private val me = Actor("Demo1111111111111111111111111111111111111111", null)
    private val usd = 1_000_000L

    private fun seeded(): Snapshot = runBlocking {
        repo.faucet(me)
        repo.split(me, 1, 200 * usd)
        val spot = Background.price(Asset.SOL, now)
        repo.trade(me, 1, World.Yes, 0, Perp.sizeFor(800 * usd, spot), 200)
        repo.trade(me, 1, World.No, 0, -Perp.sizeFor(400 * usd, spot), 200)
        repo.split(me, 2, 50 * usd)
        repo.swap(me, 2, PmAmm.Dir.BuyYes, 30 * usd, 0)
        repo.split(me, 0, 100 * usd)
        repo.trade(me, 0, World.Yes, Asset.ETH.id, Perp.sizeFor(600 * usd, Background.price(Asset.ETH, now)), 200)
        repo.snapshot(me.owner)
    }

    private fun vm() = AppViewModel(ApplicationProvider.getApplicationContext()).also { it.graph.setSource(Source.Simulated) }

    private fun shot(name: String) = rule.onRoot().captureRoboImage("build/shots/simulated/SIMULATED-$name.png")

    private fun show(dark: Boolean, content: @Composable () -> Unit) {
        rule.mainClock.autoAdvance = false
        rule.setContent { IfOnlyTheme(if (dark) ThemeMode.Dark else ThemeMode.Light) { content() } }
        rule.mainClock.advanceTimeBy(1_500)
    }

    private val pad = PaddingValues(bottom = 72.dp)

    @Test fun onboardingCoin() {
        val vm = vm()
        show(true) { Onboarding(vm) {} }
        rule.mainClock.advanceTimeBy(1_300)
        shot("01-onboarding-coin-dark")
    }

    @Test fun onboardingWallets() {
        val vm = vm()
        show(true) { Onboarding(vm) {} }
        rule.onNodeWithText("Skip").performClick()
        rule.mainClock.advanceTimeBy(1_200)
        shot("02-onboarding-wallets-dark")
    }

    @Test fun eventsDark() {
        val s = seeded(); val vm = vm()
        show(true) { EventsScreen(vm, s, pad, {}, {}) }
        shot("03-events-dark")
    }

    @Test fun eventsLight() {
        val s = seeded(); val vm = vm()
        show(false) { EventsScreen(vm, s, pad, {}, {}) }
        shot("04-events-light")
    }

    @Test fun eventDark() {
        val s = seeded(); val vm = vm()
        show(true) { EventScreen(vm, s, 1) {} }
        shot("05-event-dark")
    }

    @Test fun eventLight() {
        val s = seeded(); val vm = vm()
        show(false) { EventScreen(vm, s, 1) {} }
        shot("06-event-light")
    }

    @Test fun eventScrub() {
        val s = seeded(); val vm = vm()
        show(true) { EventScreen(vm, s, 1) {} }
        rule.onNodeWithTag("fork").performTouchInput {
            down(Offset(width * 0.5f, height * 0.5f))
            moveBy(Offset(20f, 0f)); moveBy(Offset(60f, 0f)); moveBy(Offset(140f, 0f))
        }
        rule.mainClock.advanceTimeBy(300)
        shot("07-event-scrub-dark")
    }

    @Test fun ticketSheet() {
        val s = seeded(); val vm = vm()
        show(true) { EventScreen(vm, s, 1) {} }
        rule.onNodeWithText("Trade in YES world").performClick()
        rule.mainClock.advanceTimeBy(900)
        shot("08-ticket-dark")
    }

    @Test fun ticketSheetLightNo() {
        val s = seeded(); val vm = vm()
        show(false) { EventScreen(vm, s, 1) {} }
        rule.onNodeWithText("NO world", substring = true).performClick()
        rule.mainClock.advanceTimeBy(400)
        rule.onNodeWithText("Trade in NO world").performClick()
        rule.mainClock.advanceTimeBy(900)
        shot("09-ticket-no-light")
    }

    @Test fun resolvingDissolve() {
        // A ten-minute event that just resolved: the losing branch is mid-dissolve.
        val slot = Background.flashSlot(now)
        val id = Background.FLASH_BASE_ID + slot
        runBlocking {
            repo.faucet(me); repo.split(me, id, 50 * usd)
            repo.trade(me, id, World.Yes, 0, Perp.sizeFor(150 * usd, Background.price(Asset.SOL, now)), 200)
        }
        now = (slot + 1) * Background.FLASH_SLOT + 3
        val s = runBlocking { repo.snapshot(me.owner) }
        val vm = vm()
        rule.mainClock.autoAdvance = false
        rule.setContent { IfOnlyTheme(ThemeMode.Dark) { EventScreen(vm, s, id) {} } }
        rule.mainClock.advanceTimeBy(650)
        shot("10-resolve-dissolve-dark")
        rule.mainClock.advanceTimeBy(2_000)
        shot("11-resolve-landed-dark")
    }

    @Test fun reality() {
        val s = seeded(); val vm = vm()
        show(true) { RealityScreen(vm, s, pad) }
        shot("12-reality-dark")
    }

    @Test fun portfolio() {
        val s = seeded(); val vm = vm()
        show(true) { PortfolioScreen(vm, s, pad) {} }
        shot("13-portfolio-dark")
    }

    @Test fun portfolioLight() {
        val s = seeded(); val vm = vm()
        show(false) { PortfolioScreen(vm, s, pad) {} }
        shot("14-portfolio-light")
    }

    @Test fun settings() {
        val s = seeded(); val vm = vm()
        show(true) { SettingsScreen(vm, s, pad) {} }
        shot("15-settings-dark")
    }
}
