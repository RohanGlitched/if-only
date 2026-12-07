package xyz.ifonly.app.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.components.Chip
import xyz.ifonly.app.ui.components.CoinSplit
import xyz.ifonly.app.ui.components.ControlShape
import xyz.ifonly.app.ui.components.ForkChart
import xyz.ifonly.app.ui.components.ForkData
import xyz.ifonly.app.ui.components.ForkMark
import xyz.ifonly.app.ui.components.Panel
import xyz.ifonly.app.ui.components.PrimaryButton
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.app.wallet.WalletApp
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.PriceSample
import xyz.ifonly.core.model.World
import kotlin.math.sin

@Composable
fun Onboarding(vm: AppViewModel, onDone: () -> Unit) {
    val c = If.colors
    val pager = rememberPagerState { 3 }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(c.bg).statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            ForkMark(c.ink, c.yes, c.no, Modifier.size(28.dp))
            Spacer(Modifier.width(10.dp))
            Text("If Only", style = If.type.h2, color = c.ink, modifier = Modifier.weight(1f))
            if (pager.currentPage < 2) {
                Text(
                    "Skip", style = If.type.label, color = c.ink2,
                    modifier = Modifier.clip(ControlShape).clickable { scope.launch { pager.animateScrollToPage(2) } }.padding(10.dp),
                )
            }
        }
        HorizontalPager(pager, Modifier.weight(1f)) { page ->
            when (page) {
                0 -> IntroPage(
                    "One dollar, two worlds.",
                    "Every event splits the market in two. Put in $1 and you hold $1 in the world where it happens and $1 in the world where it doesn't.",
                ) { CoinSplit(Modifier.fillMaxWidth().aspectRatio(1.15f)) }
                1 -> IntroPage(
                    "Trade the world you believe in.",
                    "Go long or short inside one world. If the other world happens, that position is voided and your dollar comes back. When the event resolves, the winning world lands in reality at your entry price.",
                ) { DemoFork() }
                else -> WalletChoice(vm, onDone)
            }
        }
        Row(Modifier.fillMaxWidth().padding(20.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.weight(1f)) {
                repeat(3) { i ->
                    val on = pager.currentPage == i
                    val w by animateDpAsState(if (on) 22.dp else 8.dp, label = "dot")
                    val col by animateColorAsState(if (on) c.ink else c.line, label = "dotc")
                    Box(Modifier.size(width = w, height = 8.dp).clip(CircleShape).background(col))
                }
            }
            if (pager.currentPage < 2) {
                PrimaryButton("Next", Modifier.width(140.dp)) { scope.launch { pager.animateScrollToPage(pager.currentPage + 1) } }
            }
        }
    }
}

@Composable
private fun IntroPage(title: String, body: String, art: @Composable () -> Unit) {
    val c = If.colors
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp), verticalArrangement = Arrangement.Center) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) { art() }
        Spacer(Modifier.height(28.dp))
        Text(title, style = If.type.hero, color = c.ink)
        Spacer(Modifier.height(12.dp))
        Text(body, style = If.type.body.copy(fontSize = 16.sp, lineHeight = 24.sp), color = c.ink2)
    }
}

/** A self-running fork: odds drift, then the event resolves and the loser dissolves; on repeat. */
@Composable
private fun DemoFork() {
    var tick by remember { mutableIntStateOf(0) }
    var outcome by remember { mutableStateOf<World?>(null) }
    var replay by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) {
        while (true) {
            outcome = null
            repeat(30) { delay(100); tick++ }
            outcome = if (replay % 2 == 0) World.Yes else World.No
            replay++
            delay(2600)
        }
    }
    val history = remember { List(60) { i -> PriceSample(i * 60L, ((186 + 2.2 * sin(i / 7.0) + 0.9 * sin(i / 2.3)) * 1e6).toLong()) } }
    val p = 0.62 + 0.06 * sin(tick / 9.0)
    val data = ForkData(
        asset = Asset.SOL, history = history, spot = history.last().price / 1e6,
        cYes = history.last().price / 1e6 * (1 + (1 - p) * 0.061), cNo = history.last().price / 1e6 * (1 - p * 0.061),
        p = p, now = 3600, resolveTs = 3600 + 86_400 * 9, outcome = outcome,
    )
    Panel(Modifier.fillMaxWidth(), padding = androidx.compose.foundation.layout.PaddingValues(12.dp)) {
        Text("SOL if the Fed cuts", style = If.type.smallStrong, color = If.colors.ink2)
        ForkChart(data, Modifier.fillMaxWidth().aspectRatio(1.45f), replay = replay)
    }
}

@Composable
private fun WalletChoice(vm: AppViewModel, onDone: () -> Unit) {
    val c = If.colors
    val ctx = LocalContext.current
    val busy by vm.busy.collectAsState()
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 20.dp)) {
        Spacer(Modifier.height(8.dp))
        Text("Choose a wallet.", style = If.type.hero, color = c.ink)
        Spacer(Modifier.height(8.dp))
        Text("Both work on Solana devnet with practice dollars. You can switch later in Settings.", style = If.type.body, color = c.ink2)
        Spacer(Modifier.height(20.dp))

        Panel(Modifier.fillMaxWidth()) {
            Text("Use a practice wallet", style = If.type.h2, color = c.ink)
            Spacer(Modifier.height(6.dp))
            Text(
                "A key made on this phone and sealed by the Android Keystore. Network fees are paid for you, and the faucet gives you practice dollars.",
                style = If.type.body, color = c.ink2,
            )
            Spacer(Modifier.height(16.dp))
            PrimaryButton("Start with a practice wallet", Modifier.fillMaxWidth()) {
                vm.usePractice()
                vm.faucet()
                onDone()
            }
        }
        Spacer(Modifier.height(16.dp))
        Text("Or connect a wallet", style = If.type.title, color = c.ink)
        Spacer(Modifier.height(10.dp))
        WalletApp.entries.forEach { app ->
            val installed = remember(app) { app.installed(ctx) }
            val mwa = remember(app) { installed && app.supportsMwa(ctx) }
            WalletRow(app, installed, mwa, featured = app == WalletApp.Solflare, busy = busy != null) {
                when {
                    mwa -> vm.connect(app, onDone)
                    installed -> vm.toast("${app.title} on this phone doesn't answer Mobile Wallet Adapter yet. Update it, or use Solflare or Phantom.")
                    else -> ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(app.store)))
                }
            }
            Spacer(Modifier.height(10.dp))
        }
        var restore by remember { mutableStateOf(false) }
        Text(
            "Restore a practice wallet from a backed-up key",
            style = If.type.label, color = c.ink,
            modifier = Modifier.clip(ControlShape).clickable { restore = true }.padding(vertical = 10.dp),
        )
        if (restore) PracticeKeyDialog(vm, "restore") { restore = false; if (vm.wallet.state.value.connected) onDone() }
        Text(
            "Any wallet that supports Mobile Wallet Adapter also works, including Seed Vault on Seeker.",
            style = If.type.small, color = c.ink2,
            modifier = Modifier.clip(ControlShape).clickable(enabled = busy == null) { vm.connect(null, onDone) }.padding(vertical = 8.dp),
        )
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun WalletRow(app: WalletApp, installed: Boolean, mwa: Boolean, featured: Boolean, busy: Boolean, onClick: () -> Unit) {
    val c = If.colors
    val brand = when (app) {
        WalletApp.Solflare -> androidx.compose.ui.graphics.Color(0xFFFC7227)
        WalletApp.Phantom -> androidx.compose.ui.graphics.Color(0xFFAB9FF2)
        WalletApp.Backpack -> androidx.compose.ui.graphics.Color(0xFFE33E3F)
    }
    Row(
        Modifier.fillMaxWidth().clip(ControlShape).background(c.surface)
            .border(if (featured) 1.5.dp else 1.dp, if (featured) c.ink.copy(alpha = 0.5f) else c.line, ControlShape)
            .clickable(enabled = !busy, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = if (featured) 18.dp else 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(if (featured) 40.dp else 34.dp).clip(CircleShape).background(brand.copy(alpha = 0.16f)), contentAlignment = Alignment.Center) {
            Text(app.title.take(1), style = If.type.title.copy(fontWeight = FontWeight.SemiBold), color = brand)
        }
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(app.title, style = if (featured) If.type.h2 else If.type.title, color = c.ink)
            Text(
                when {
                    mwa -> "Installed, approve in the app"
                    installed -> "Installed, no Mobile Wallet Adapter in this version"
                    else -> "Get it on Google Play"
                },
                style = If.type.small, color = c.ink2,
            )
        }
        if (featured) Chip("Recommended", color = c.ink, selected = true)
    }
}
