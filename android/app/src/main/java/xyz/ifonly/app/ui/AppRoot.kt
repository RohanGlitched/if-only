package xyz.ifonly.app.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import kotlinx.coroutines.delay
import xyz.ifonly.app.ui.components.Glyph
import xyz.ifonly.app.ui.components.Hairline
import xyz.ifonly.app.ui.components.Icon
import xyz.ifonly.app.ui.screens.EventScreen
import xyz.ifonly.app.ui.screens.EventsScreen
import xyz.ifonly.app.ui.screens.Onboarding
import xyz.ifonly.app.ui.screens.PortfolioScreen
import xyz.ifonly.app.ui.screens.RealityScreen
import xyz.ifonly.app.ui.screens.SettingsScreen
import xyz.ifonly.app.ui.screens.open
import xyz.ifonly.app.ui.theme.If

enum class Tab(val label: String, val glyph: Glyph) {
    Events("Events", Glyph.Events),
    Reality("Reality", Glyph.Reality),
    Portfolio("Portfolio", Glyph.Portfolio),
    Settings("Settings", Glyph.Settings),
}

@Composable
fun AppRoot(vm: AppViewModel, deepLink: MutableState<Long?>) {
    val onboarded by vm.graph.onboarded.collectAsState()
    val wallet by vm.wallet.state.collectAsState()
    Box(Modifier.fillMaxSize().background(If.colors.bg)) {
        AnimatedContent(onboarded && wallet.connected, transitionSpec = { fadeIn(tween(300)) togetherWith fadeOut(tween(200)) }, label = "root") { ready ->
            if (!ready) Onboarding(vm) { vm.graph.setOnboarded(true) }
            else Main(vm, deepLink) { vm.graph.setOnboarded(false) }
        }
        ToastHost(vm)
        BusyPill(vm)
    }
}

@Composable
private fun Main(vm: AppViewModel, deepLink: MutableState<Long?>, onSignedOut: () -> Unit) {
    val s by vm.snapshot.collectAsState()
    var tab by rememberSaveable { mutableStateOf(Tab.Events) }
    var eventId by rememberSaveable { mutableStateOf<Long?>(null) }
    val ctx = LocalContext.current

    LaunchedEffect(deepLink.value) {
        deepLink.value?.let { eventId = it; deepLink.value = null }
    }

    // Ask for notifications once we are inside the app (Android 13+).
    val askNotify = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) {}
    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) askNotify.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    Box(Modifier.fillMaxSize()) {
        val navPad = PaddingValues(bottom = 72.dp)
        AnimatedContent(tab, transitionSpec = { fadeIn(tween(180)) togetherWith fadeOut(tween(120)) }, label = "tab") { t ->
            when (t) {
                Tab.Events -> EventsScreen(vm, s, navPad, onOpen = { eventId = it }, onReality = { tab = Tab.Reality })
                Tab.Reality -> RealityScreen(vm, s, navPad)
                Tab.Portfolio -> PortfolioScreen(vm, s, navPad, onOpen = { eventId = it })
                Tab.Settings -> SettingsScreen(vm, s, navPad, onSignedOut)
            }
        }
        BottomBar(tab, Modifier.align(Alignment.BottomCenter)) { tab = it }

        AnimatedVisibility(
            visible = eventId != null && s != null,
            enter = slideInHorizontally(spring(dampingRatio = 0.86f, stiffness = 420f)) { it } + fadeIn(),
            exit = slideOutHorizontally(spring(dampingRatio = 1f, stiffness = 500f)) { it / 3 } + fadeOut(tween(160)),
        ) {
            val id = remember(eventId) { eventId } ?: return@AnimatedVisibility
            s?.let { snap -> EventScreen(vm, snap, id) { eventId = null } }
        }
    }
}

@Composable
private fun BottomBar(tab: Tab, modifier: Modifier, onTab: (Tab) -> Unit) {
    val c = If.colors
    val haptic = LocalHapticFeedback.current
    Column(modifier.fillMaxWidth().background(c.surface)) {
        Hairline()
        Row(Modifier.fillMaxWidth().navigationBarsPadding().height(64.dp)) {
            Tab.entries.forEach { t ->
                val on = t == tab
                val col by animateColorAsState(if (on) c.ink else c.ink2, label = "tabc")
                Column(
                    Modifier.weight(1f).fillMaxSize().clickable(remember { MutableInteractionSource() }, null) {
                        if (!on) haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onTab(t)
                    },
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
                ) {
                    Icon(t.glyph, col, size = 22.dp)
                    Spacer(Modifier.height(4.dp))
                    Text(t.label, style = If.type.small, color = col)
                }
            }
        }
    }
}

@Composable
private fun ToastHost(vm: AppViewModel) {
    val c = If.colors
    val ctx = LocalContext.current
    var current by remember { mutableStateOf<Toast?>(null) }
    LaunchedEffect(Unit) {
        vm.toasts.collect { t ->
            current = t
            delay(if (t.error) 5200 else 3800)
            if (current == t) current = null
        }
    }
    Box(Modifier.fillMaxSize().navigationBarsPadding().padding(bottom = 84.dp, start = 16.dp, end = 16.dp), contentAlignment = Alignment.BottomCenter) {
        AnimatedVisibility(
            current != null,
            enter = slideInVertically(spring(dampingRatio = 0.7f, stiffness = 500f)) { it } + fadeIn(),
            exit = slideOutVertically { it } + fadeOut(),
        ) {
            val t = current ?: return@AnimatedVisibility
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(c.ink)
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (t.error) {
                    Box(Modifier.size(8.dp).clip(RoundedCornerShape(4.dp)).background(c.down))
                    Spacer(Modifier.width(10.dp))
                }
                Text(t.text, style = If.type.body, color = c.bg, modifier = Modifier.weight(1f))
                t.signature?.let { sig ->
                    Text(
                        "View", style = If.type.label, color = c.bg,
                        modifier = Modifier.clip(RoundedCornerShape(8.dp)).border(1.dp, c.bg.copy(alpha = 0.4f), RoundedCornerShape(8.dp))
                            .clickable { open(ctx, Links.tx(sig)) }.padding(horizontal = 10.dp, vertical = 6.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun BusyPill(vm: AppViewModel) {
    val c = If.colors
    val action by vm.busy.collectAsState()
    val stage by vm.wallet.stage.collectAsState()
    // The wallet's own step wins: "Approve in Solflare", then "Confirming on Solana".
    val busy = stage ?: action
    Box(Modifier.fillMaxWidth().statusBarsPadding().padding(top = 8.dp), contentAlignment = Alignment.TopCenter) {
        AnimatedVisibility(busy != null, enter = slideInVertically { -it } + fadeIn(), exit = slideOutVertically { -it } + fadeOut()) {
            Row(
                Modifier.clip(RoundedCornerShape(999.dp)).background(c.ink).padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                CircularProgressIndicator(Modifier.size(14.dp), color = c.bg, strokeWidth = 2.dp)
                Spacer(Modifier.width(8.dp))
                Text(busy ?: "", style = If.type.smallStrong, color = c.bg)
            }
        }
    }
}
