package xyz.ifonly.app.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.BuildConfig
import xyz.ifonly.app.Source
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.Links
import xyz.ifonly.app.ui.components.ControlShape
import xyz.ifonly.app.ui.components.Glyph
import xyz.ifonly.app.ui.components.Hairline
import xyz.ifonly.app.ui.components.Icon
import xyz.ifonly.app.ui.components.Panel
import xyz.ifonly.app.ui.components.PrimaryButton
import xyz.ifonly.app.ui.components.SecondaryButton
import xyz.ifonly.app.ui.components.Segmented
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.app.ui.theme.ThemeMode
import xyz.ifonly.app.wallet.WalletKind
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.util.Fmt

@Composable
fun SettingsScreen(vm: AppViewModel, s: Snapshot?, bottomPad: PaddingValues, onSignedOut: () -> Unit) {
    val c = If.colors
    val ctx = LocalContext.current
    val theme by vm.graph.theme.collectAsState()
    val source by vm.graph.source.collectAsState()
    val notify by vm.graph.notify.collectAsState()
    val w by vm.wallet.state.collectAsState()
    var confirmRemove by remember { mutableStateOf(false) }
    var keyDialog by remember { mutableStateOf<String?>(null) } // "backup" or "restore"

    Column(
        Modifier.fillMaxSize().background(c.bg).verticalScroll(rememberScrollState()).statusBarsPadding()
            .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = bottomPad.calculateBottomPadding() + 16.dp),
    ) {
        Text("Settings", style = If.type.h1, color = c.ink)
        Spacer(Modifier.height(16.dp))

        Group("Wallet") {
            Text(w.label ?: "No wallet", style = If.type.title, color = c.ink)
            w.address?.let { a ->
                Spacer(Modifier.height(6.dp))
                Row(
                    Modifier.fillMaxWidth().clip(ControlShape).background(c.raised).clickable { copy(ctx, a); vm.toast("Address copied") }.padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(a, style = If.type.code, color = c.ink, modifier = Modifier.weight(1f))
                    Spacer(Modifier.width(8.dp))
                    Icon(Glyph.Copy, c.ink2, size = 18.dp)
                }
            }
            if (s != null && w.connected) {
                Spacer(Modifier.height(10.dp))
                Row {
                    Text("Practice dollars", style = If.type.body, color = c.ink2, modifier = Modifier.weight(1f))
                    Text(Fmt.usd(s.usdc), style = If.type.numSmall, color = c.ink)
                }
                if (source == Source.Devnet) Row {
                    Text("SOL for account rent", style = If.type.body, color = c.ink2, modifier = Modifier.weight(1f))
                    Text("%.4f SOL".format(s.lamports / 1e9), style = If.type.numSmall, color = c.ink)
                }
            }
            Spacer(Modifier.height(12.dp))
            if (w.connected) {
                PrimaryButton("Get practice dollars", Modifier.fillMaxWidth()) { vm.faucet() }
                Spacer(Modifier.height(8.dp))
            }
            if (w.kind == WalletKind.Practice) {
                SecondaryButton("Back up practice key", Modifier.fillMaxWidth()) { keyDialog = "backup" }
                Spacer(Modifier.height(8.dp))
            }
            SecondaryButton("Restore a practice key", Modifier.fillMaxWidth()) { keyDialog = "restore" }
            Spacer(Modifier.height(8.dp))
            when (w.kind) {
                WalletKind.Practice -> SecondaryButton("Remove practice wallet", Modifier.fillMaxWidth(), color = c.down) { confirmRemove = true }
                WalletKind.Phone -> SecondaryButton("Disconnect ${w.label ?: "wallet"}", Modifier.fillMaxWidth()) {
                    vm.wallet.disconnect(); onSignedOut()
                }
                null -> SecondaryButton("Choose a wallet", Modifier.fillMaxWidth()) { onSignedOut() }
            }
        }

        Group("Appearance") {
            Segmented(listOf("System", "Light", "Dark"), theme.ordinal) { vm.graph.setTheme(ThemeMode.entries[it]) }
        }

        Group("Notifications") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Event results", style = If.type.title, color = c.ink)
                    Text("When an event you follow or hold resolves, even with the app closed.", style = If.type.small, color = c.ink2)
                }
                Switch(
                    notify, { vm.graph.setNotify(it) },
                    colors = SwitchDefaults.colors(checkedTrackColor = c.ink, checkedThumbColor = c.bg, uncheckedTrackColor = c.raised, uncheckedBorderColor = c.line),
                )
            }
        }

        Group("Network") {
            Text("Solana devnet", style = If.type.title, color = c.ink)
            Spacer(Modifier.height(4.dp))
            Text(
                if (source == Source.Simulated) "Showing simulated markets that run on this phone. Turn Simulated off to use the live program."
                else "Live If Only program on devnet. Prices come from Pyth.",
                style = If.type.small, color = c.ink2,
            )
            Spacer(Modifier.height(10.dp))
            Hairline()
            Spacer(Modifier.height(8.dp))
            Text("RPC", style = If.type.small, color = c.ink2)
            Text(vm.graph.rpc.url.substringBefore("?"), style = If.type.code, color = c.ink)
            Spacer(Modifier.height(6.dp))
            Text("API", style = If.type.small, color = c.ink2)
            Text(BuildConfig.API_BASE, style = If.type.code, color = c.ink)
        }

        Group("Debug") {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Simulated", style = If.type.title, color = c.ink)
                    Text("Run the program's math on this phone against a simulated market, for demos without a network.", style = If.type.small, color = c.ink2)
                }
                Switch(
                    source == Source.Simulated, { vm.setSource(if (it) Source.Simulated else Source.Devnet) },
                    colors = SwitchDefaults.colors(checkedTrackColor = c.ink, checkedThumbColor = c.bg, uncheckedTrackColor = c.raised, uncheckedBorderColor = c.line),
                )
            }
        }

        Group("Verify it yourself") {
            Text("Program", style = If.type.small, color = c.ink2)
            LinkRow(BuildConfig.PROGRAM_ID) { open(ctx, Links.address(BuildConfig.PROGRAM_ID)) }
            Spacer(Modifier.height(8.dp))
            Text("Pyth SOL/USD price account", style = If.type.small, color = c.ink2)
            LinkRow("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE") { open(ctx, Links.address("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE")) }
            Spacer(Modifier.height(8.dp))
            Text(
                "Every dollar split into an event sits in that event's escrow. In each world, traders' balances plus the vault, fee and pool ledgers always add up to the escrow.",
                style = If.type.small, color = c.ink2,
            )
            Spacer(Modifier.height(10.dp))
            SecondaryButton("Open ifonlymarkets.xyz", Modifier.fillMaxWidth()) { open(ctx, Links.WEB) }
        }

        Text("If Only ${BuildConfig.VERSION_NAME}", style = If.type.small, color = c.ink2, modifier = Modifier.padding(top = 8.dp, start = 4.dp))
    }

    keyDialog?.let { kind ->
        PracticeKeyDialog(vm, kind) { keyDialog = null }
    }

    if (confirmRemove) {
        AlertDialog(
            onDismissRequest = { confirmRemove = false },
            containerColor = c.surface,
            title = { Text("Remove the practice wallet?", style = If.type.h2, color = c.ink) },
            text = {
                Text(
                    "This deletes its key from this phone for good. Its address, practice dollars, open positions and landed balances on devnet can't be recovered afterwards. ${w.address?.let { "Address: ${it.take(4)}…${it.takeLast(4)}." } ?: ""}",
                    style = If.type.body, color = c.ink2,
                )
            },
            confirmButton = {
                TextButton({
                    confirmRemove = false
                    vm.wallet.removePractice()
                    onSignedOut()
                }) { Text("Remove for good", color = c.down, style = If.type.label) }
            },
            dismissButton = { TextButton({ confirmRemove = false }) { Text("Keep it", color = c.ink, style = If.type.label) } },
        )
    }
}

@Composable
private fun Group(title: String, content: @Composable () -> Unit) {
    Text(title, style = If.type.label, color = If.colors.ink2, modifier = Modifier.padding(start = 4.dp, bottom = 8.dp))
    Panel(Modifier.fillMaxWidth()) { content() }
    Spacer(Modifier.height(18.dp))
}

@Composable
private fun LinkRow(text: String, onClick: () -> Unit) {
    val c = If.colors
    Row(Modifier.fillMaxWidth().clip(ControlShape).clickable(onClick = onClick).padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = If.type.code, color = c.ink, modifier = Modifier.weight(1f))
        Icon(Glyph.External, c.ink2, size = 18.dp)
    }
}

private fun copy(ctx: Context, text: String) {
    ctx.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("address", text))
}

fun open(ctx: Context, url: String) {
    runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
}

/**
 * Back up (shown only after a warning) or restore the practice key. The key is the 64-byte secret key in
 * base58, which Solflare and Phantom import; a restore also takes the web app's JSON array.
 */
@Composable
fun PracticeKeyDialog(vm: AppViewModel, kind: String, onDone: () -> Unit) {
    val c = If.colors
    val ctx = LocalContext.current
    var revealed by remember { mutableStateOf<String?>(null) }
    var pasted by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val hasKey = vm.wallet.hasPracticeKey
    if (kind == "backup") {
        AlertDialog(
            onDismissRequest = onDone,
            containerColor = c.surface,
            title = { Text(if (revealed == null) "Show the practice key?" else "Practice key", style = If.type.h2, color = c.ink) },
            text = {
                Column {
                    if (revealed == null) {
                        Text(
                            "Anyone with this key controls the practice wallet and everything in it. Show it only where nobody can see your screen, and never paste it into a site or chat. It is also the only way to move this wallet to another phone or into Solflare.",
                            style = If.type.body, color = c.ink2,
                        )
                    } else {
                        Text(revealed!!, style = If.type.code, color = c.ink, modifier = Modifier.clip(ControlShape).background(c.raised).padding(12.dp))
                        Spacer(Modifier.height(8.dp))
                        Text("Store it offline. It is a devnet key for practice dollars.", style = If.type.small, color = c.ink2)
                    }
                }
            },
            confirmButton = {
                if (revealed == null) TextButton({ revealed = vm.wallet.exportPracticeKey() ?: "No practice key on this phone." }) {
                    Text("Show key", color = c.down, style = If.type.label)
                } else TextButton({ copy(ctx, revealed!!); vm.toast("Key copied. Clear your clipboard after you paste it."); onDone() }) {
                    Text("Copy and close", color = c.ink, style = If.type.label)
                }
            },
            dismissButton = { TextButton(onDone) { Text(if (revealed == null) "Cancel" else "Close", color = c.ink2, style = If.type.label) } },
        )
    } else {
        AlertDialog(
            onDismissRequest = onDone,
            containerColor = c.surface,
            title = { Text("Restore a practice key", style = If.type.h2, color = c.ink) },
            text = {
                Column {
                    Text(
                        if (hasKey) "This replaces the practice key on this phone. If the current one holds funds, back it up first: it can't be recovered afterwards."
                        else "Paste a practice key you backed up from this app or the web app.",
                        style = If.type.body, color = if (hasKey) c.down else c.ink2,
                    )
                    Spacer(Modifier.height(10.dp))
                    androidx.compose.foundation.text.BasicTextField(
                        value = pasted, onValueChange = { pasted = it; error = null },
                        textStyle = If.type.code.copy(color = c.ink),
                        cursorBrush = androidx.compose.ui.graphics.SolidColor(c.ink),
                        modifier = Modifier.fillMaxWidth().clip(ControlShape).background(c.raised).padding(12.dp),
                        decorationBox = { inner -> if (pasted.isEmpty()) Text("Base58 key or [1,2,3,…]", style = If.type.code, color = c.ink2); inner() },
                    )
                    error?.let { Spacer(Modifier.height(6.dp)); Text(it, style = If.type.small, color = c.down) }
                }
            },
            confirmButton = {
                TextButton({
                    try {
                        val a = vm.wallet.importPracticeKey(pasted)
                        pasted = ""
                        vm.toast("Restored practice wallet ${a.take(4)}…${a.takeLast(4)}")
                        vm.graph.setOnboarded(true)
                        onDone()
                    } catch (e: Exception) {
                        error = e.message
                    }
                }) { Text(if (hasKey) "Replace and restore" else "Restore", color = if (hasKey) c.down else c.ink, style = If.type.label) }
            },
            dismissButton = { TextButton(onDone) { Text("Cancel", color = c.ink2, style = If.type.label) } },
        )
    }
}
