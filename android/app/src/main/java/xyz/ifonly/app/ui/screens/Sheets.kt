package xyz.ifonly.app.ui.screens

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.components.Chip
import xyz.ifonly.app.ui.components.ControlShape
import xyz.ifonly.app.ui.components.Dot
import xyz.ifonly.app.ui.components.Hairline
import xyz.ifonly.app.ui.components.KeyValue
import xyz.ifonly.app.ui.components.PrimaryButton
import xyz.ifonly.app.ui.components.Segmented
import xyz.ifonly.app.ui.components.Ticker
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.core.math.PmAmm
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.trade.Side
import xyz.ifonly.core.trade.Ticket
import xyz.ifonly.core.util.Fmt
import kotlin.math.abs
import kotlin.math.roundToInt

/** Dollar amount field with tabular digits. */
@Composable
fun AmountField(value: String, onValue: (String) -> Unit, suffix: String, accent: Color, modifier: Modifier = Modifier) {
    val c = If.colors
    Row(
        modifier.fillMaxWidth().clip(ControlShape).background(c.raised).border(1.dp, accent.copy(alpha = 0.35f), ControlShape)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("$", style = If.type.numLarge, color = c.ink2)
        Spacer(Modifier.width(4.dp))
        BasicTextField(
            value = value,
            onValueChange = { v -> if (v.length <= 12 && v.all { it.isDigit() || it == '.' } && v.count { it == '.' } <= 1) onValue(v) },
            textStyle = If.type.numLarge.copy(color = c.ink),
            singleLine = true,
            cursorBrush = SolidColor(accent),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            modifier = Modifier.weight(1f),
        )
        Text(suffix, style = If.type.label, color = c.ink2)
    }
}

/** The trade ticket: side, margin, leverage, and what the trade does in each world. */
@Composable
fun TicketSheet(vm: AppViewModel, s: Snapshot, e: Event, world: World, onWorld: (World) -> Unit, marketIdx: Int, onMarket: (Int) -> Unit, onDone: () -> Unit) {
    val c = If.colors
    val haptic = LocalHapticFeedback.current
    val busy by vm.busy.collectAsState()
    var side by remember { mutableStateOf(Side.Long) }
    var amount by remember { mutableStateOf("50") }
    var lev by remember { mutableFloatStateOf(5f) }
    var target by remember { mutableDoubleStateOf(0.05) }
    val maxLev = if (e.isReality) s.config.maxLeverageReality else s.config.maxLeverage
    val accent = if (e.isReality) c.ink else c.world(world)
    val margin = Fmt.parseUsd(amount) ?: 0
    val pv = Ticket.preview(s, Ticket.Input(e.id, marketIdx, world, side, margin, lev.toDouble(), target))
    val asset = e.markets[marketIdx].asset
    val acct = s.accounts[e.id]
    val available = acct?.let { Ticket.available(s, e, world, it) } ?: 0
    val dollar = if (e.isReality) "dollars" else world.dollar

    Text(if (e.isReality) "Trade ${asset.symbol}" else "Trade in the ${world.label} world", style = If.type.h2, color = c.ink)
    Spacer(Modifier.height(4.dp))
    Text(
        if (e.isReality) "A plain perp. Margin comes from your Reality balance."
        else "Margin comes from your ${world.dollar}. Swipe the seam on the event to switch worlds.",
        style = If.type.small, color = c.ink2,
    )
    Spacer(Modifier.height(14.dp))
    if (!e.isReality) {
        Segmented(listOf("YES world", "NO world"), world.index, colors = listOf(c.yes, c.no)) { onWorld(World.of(it)) }
        Spacer(Modifier.height(10.dp))
    }
    if (e.markets.size > 1) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            e.markets.forEachIndexed { i, m -> Chip(m.asset.symbol, selected = i == marketIdx, color = c.ink) { onMarket(i) } }
        }
        Spacer(Modifier.height(10.dp))
    }
    Segmented(listOf("Long", "Short"), side.ordinal, colors = listOf(c.up, c.down)) {
        side = Side.entries[it]
        target = if (side == Side.Long) 0.05 else -0.05
    }
    Spacer(Modifier.height(14.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Margin", style = If.type.label, color = c.ink, modifier = Modifier.weight(1f))
        Text("Available ${Fmt.usd(available)} $dollar", style = If.type.numTiny, color = c.ink2)
    }
    Spacer(Modifier.height(6.dp))
    AmountField(amount, { amount = it }, dollar, accent)
    Spacer(Modifier.height(8.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        listOf(0.25, 0.5, 1.0).forEach { f ->
            Chip(if (f == 1.0) "Max" else "${(f * 100).roundToInt()}%", color = c.ink) {
                amount = "%.2f".format(available / 1e6 * f * 0.995)
            }
        }
    }
    Spacer(Modifier.height(16.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Leverage", style = If.type.label, color = c.ink, modifier = Modifier.weight(1f))
        Ticker(Fmt.lev(lev.toDouble()), If.type.num, accent)
    }
    Slider(
        value = lev,
        onValueChange = { v ->
            val r = v.roundToInt().toFloat().coerceAtLeast(1f)
            if (r != lev) haptic.performHapticFeedback(HapticFeedbackType.SegmentFrequentTick)
            lev = r
        },
        valueRange = 1f..maxLev.toFloat(),
        steps = (maxLev - 2).toInt().coerceAtLeast(0),
        colors = SliderDefaults.colors(thumbColor = accent, activeTrackColor = accent, inactiveTrackColor = c.line, activeTickColor = Color.Transparent, inactiveTickColor = Color.Transparent),
    )
    if (pv != null) {
        KeyValue("Size", "${Fmt.size(pv.size, asset)}  ${Fmt.usd(pv.notional)}")
        KeyValue("Entry", Fmt.price(pv.fill, asset))
        KeyValue("Fee and price impact", "${Fmt.usd(pv.fee)}  ${"%.2f".format(pv.priceImpactBps / 100.0)}%")
        Spacer(Modifier.height(12.dp))
        Text("What happens in each world", style = If.type.label, color = c.ink)
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("${asset.symbol} moves", style = If.type.small, color = c.ink2, modifier = Modifier.align(Alignment.CenterVertically))
            listOf(-0.10, -0.05, 0.05, 0.10).forEach { m ->
                val label = "${if (m > 0) "+" else "−"}${(abs(m) * 100).roundToInt()}%"
                Chip(label, selected = abs(m - target) < 1e-9, color = c.ink) { target = m }
            }
        }
        Spacer(Modifier.height(8.dp))
        OutcomeRow(
            world = if (e.isReality) null else world,
            title = if (e.isReality) "If ${asset.symbol} moves ${Fmt.pct(pv.targetSpot.toDouble() / pv.spot - 1, 0, signed = true)}" else "If ${world.label} happens",
            lines = listOf(
                "${asset.symbol} at ${Fmt.price(pv.targetSpot, asset)}" to Fmt.signedUsd(pv.pnlAtTarget),
                "Liquidation" to (pv.liqSpot?.let { "${Fmt.price(it, asset)}  ${Fmt.pct(pv.liqDistance ?: 0.0, 1, signed = true)}" } ?: "None at this size"),
            ),
            pnl = pv.pnlAtTarget,
        )
        if (!e.isReality) {
            Spacer(Modifier.height(8.dp))
            OutcomeRow(
                world = world.other,
                title = "If ${world.other.label} happens",
                lines = listOf("This position is voided" to "", "Your ${world.other.dollar} stays yours" to Fmt.usd(pv.otherWorldBalance ?: 0)),
                pnl = 0,
            )
        }
        pv.problem?.let {
            Spacer(Modifier.height(10.dp))
            Text(it, style = If.type.small, color = c.down)
        }
    }
    Spacer(Modifier.height(16.dp))
    val sideWord = if (side == Side.Long) "long" else "short"
    PrimaryButton(
        if (e.isReality) "Open $sideWord ${asset.symbol}" else "Open $sideWord in ${world.label} world",
        Modifier.fillMaxWidth(),
        color = if (e.isReality) null else accent,
        enabled = pv?.ok == true,
        busy = busy != null,
    ) { pv?.let { vm.trade(e.id, world, marketIdx, it.size, onDone) } }
}

@Composable
private fun OutcomeRow(world: World?, title: String, lines: List<Pair<String, String>>, pnl: Long) {
    val c = If.colors
    val tint = world?.let { c.tint(it, 0.12f) } ?: c.raised
    Column(Modifier.fillMaxWidth().clip(ControlShape).background(tint).padding(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (world != null) { Dot(c.world(world)); Spacer(Modifier.width(8.dp)) }
            Text(title, style = If.type.label, color = world?.let { c.world(it) } ?: c.ink)
        }
        Spacer(Modifier.height(4.dp))
        lines.forEachIndexed { i, (k, v) ->
            Row(Modifier.padding(top = 2.dp)) {
                Text(k, style = If.type.small, color = c.ink2, modifier = Modifier.weight(1f))
                if (v.isNotEmpty()) Ticker(v, If.type.numTiny, if (i == 0) c.pnl(pnl) else c.ink)
            }
        }
    }
}

/** Split dollars into both worlds, or merge them back. */
@Composable
fun SplitSheet(vm: AppViewModel, s: Snapshot, e: Event, onDone: () -> Unit) {
    val c = If.colors
    val busy by vm.busy.collectAsState()
    var mode by remember { mutableIntStateOf(0) }
    var amount by remember { mutableStateOf("100") }
    val v = Fmt.parseUsd(amount) ?: 0
    val acct = s.accounts[e.id]
    val both = e.isOpen && !e.isReality
    val win = e.outcome ?: World.Yes
    val maxMerge = when {
        acct == null -> 0L
        both -> World.entries.minOf { minOf(acct.bal[it.index], Ticket.available(s, e, it, acct)) }
        else -> minOf(acct.bal[win.index], Ticket.available(s, e, win, acct))
    }.coerceAtLeast(0)

    Text(if (both) "Split and merge" else "Deposit and withdraw", style = If.type.h2, color = c.ink)
    Spacer(Modifier.height(4.dp))
    Text(
        if (both) "One dollar in becomes one YES$ and one NO$. Merge a pair back into a dollar any time."
        else "This event has resolved, so only the ${win.label} world takes deposits and withdrawals.",
        style = If.type.small, color = c.ink2,
    )
    Spacer(Modifier.height(14.dp))
    Segmented(if (both) listOf("Split", "Merge") else listOf("Deposit", "Withdraw"), mode) { mode = it }
    Spacer(Modifier.height(14.dp))
    Row {
        Text("Amount", style = If.type.label, color = c.ink, modifier = Modifier.weight(1f))
        Text(
            if (mode == 0) "Wallet ${Fmt.usd(s.usdc)}" else "Up to ${Fmt.usd(maxMerge)}",
            style = If.type.numTiny, color = c.ink2,
        )
    }
    Spacer(Modifier.height(6.dp))
    AmountField(amount, { amount = it }, "USDC", c.ink)
    Spacer(Modifier.height(14.dp))
    if (both) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            World.entries.forEach { w ->
                Column(Modifier.weight(1f).clip(ControlShape).background(c.tint(w)).padding(12.dp)) {
                    Text("${w.label} world", style = If.type.smallStrong, color = c.world(w))
                    val now = acct?.bal?.get(w.index) ?: 0
                    val next = if (mode == 0) now + v else now - v
                    Ticker(Fmt.usd(next), If.type.num, c.ink)
                    Text("now ${Fmt.usd(now)}", style = If.type.numTiny, color = c.ink2)
                }
            }
        }
        Spacer(Modifier.height(14.dp))
    }
    PrimaryButton(
        when {
            mode == 0 && both -> "Split ${Fmt.usd(v)}"
            mode == 0 -> "Deposit ${Fmt.usd(v)}"
            both -> "Merge ${Fmt.usd(v)}"
            else -> "Withdraw ${Fmt.usd(v)}"
        },
        Modifier.fillMaxWidth(),
        enabled = v > 0 && (if (mode == 0) v <= s.usdc else v <= maxMerge),
        busy = busy != null,
    ) { if (mode == 0) vm.split(e.id, v, onDone) else vm.merge(e.id, v, onDone) }
    if (mode == 0 && s.usdc < v) {
        Spacer(Modifier.height(8.dp))
        Text("Not enough practice dollars in your wallet. Get more from the faucet on the Events tab.", style = If.type.small, color = c.ink2)
    }
}

/** "Buy odds": swap one world's dollars for the other's on the pm-AMM. */
@Composable
fun BuyOddsSheet(vm: AppViewModel, s: Snapshot, e: Event, onDone: () -> Unit) {
    val c = If.colors
    val busy by vm.busy.collectAsState()
    var buy by remember { mutableStateOf(World.Yes) }
    var amount by remember { mutableStateOf("50") }
    val pay = buy.other
    val v = Fmt.parseUsd(amount) ?: 0
    val acct = s.accounts[e.id]
    val have = acct?.bal?.get(pay.index) ?: 0
    val dir = if (buy == World.Yes) PmAmm.Dir.BuyYes else PmAmm.Dir.BuyNo
    val q = if (v > 0) Ticket.swapQuote(s, e, dir, v) else null
    val accent by animateColorAsState(c.world(buy), label = "buy")

    Text("Buy odds", style = If.type.h2, color = c.ink)
    Spacer(Modifier.height(4.dp))
    Text(
        "Pay with one world's dollars, receive the other's. The pool's price is the event's probability, and the dollars you buy are margin in that world.",
        style = If.type.small, color = c.ink2,
    )
    Spacer(Modifier.height(14.dp))
    Segmented(listOf("Buy YES$", "Buy NO$"), buy.index, colors = listOf(c.yes, c.no)) { buy = World.of(it) }
    Spacer(Modifier.height(14.dp))
    Row {
        Text("Pay ${pay.dollar}", style = If.type.label, color = c.ink, modifier = Modifier.weight(1f))
        Text("You have ${Fmt.usd(have)}", style = If.type.numTiny, color = c.ink2)
    }
    Spacer(Modifier.height(6.dp))
    AmountField(amount, { amount = it }, pay.dollar, accent)
    Spacer(Modifier.height(14.dp))
    Column(Modifier.fillMaxWidth().clip(ControlShape).background(c.tint(buy)).padding(14.dp)) {
        Text("You receive", style = If.type.small, color = c.ink2)
        Ticker(if (q != null) "${Fmt.usd(q.out)} ${buy.dollar}" else "—", If.type.numLarge, c.world(buy))
        Spacer(Modifier.height(6.dp))
        if (q != null) {
            val pYes0 = q.priceBefore
            val pYes1 = q.priceAfter
            Hairline(Modifier.padding(vertical = 6.dp))
            KeyValue("P(YES)", "${Fmt.pct(pYes0, 1)} to ${Fmt.pct(pYes1, 1)}")
            KeyValue("Rate", "${"%.3f".format(q.rate)} ${buy.dollar} per ${pay.dollar}")
            KeyValue("Swap fee", Fmt.usd(q.fee))
        }
    }
    if (q == null && v > 0 && e.swapsOpen(s.now, s.config.swapCutoffMin)) {
        Spacer(Modifier.height(8.dp))
        Text("That amount is too large for the pool right now.", style = If.type.small, color = c.down)
    }
    if (e.isOpen && !e.swapsOpen(s.now, s.config.swapCutoffMin)) {
        Spacer(Modifier.height(8.dp))
        Text(
            if (s.now < e.closeTs) "Odds trading stopped at ${xyz.ifonly.app.ui.whenText(e.swapCutoff(s.config.swapCutoffMin))}. Oracle events stop swaps in the last quarter of the pool's life, when its odds lag the oracle most. Branch trading stays open until ${xyz.ifonly.app.ui.whenText(e.closeTs)}."
            else "Odds trading has closed for this event.",
            style = If.type.small, color = c.ink2,
        )
    } else if (e.isOpen && e.kind == xyz.ifonly.core.model.EventKind.Oracle) {
        Spacer(Modifier.height(8.dp))
        Text("Odds trading stops at ${xyz.ifonly.app.ui.whenText(e.swapCutoff(s.config.swapCutoffMin))}, a quarter of the pool's life before resolution.", style = If.type.small, color = c.ink2)
    }
    Spacer(Modifier.height(16.dp))
    PrimaryButton(
        "Buy ${buy.dollar} with ${Fmt.usd(v)} ${pay.dollar}",
        Modifier.fillMaxWidth(),
        color = c.world(buy),
        enabled = q != null && v <= have,
        busy = busy != null,
    ) { q?.let { vm.swap(e.id, dir, v, (it.out * 0.99).toLong(), onDone) } }
    if (v > have) {
        Spacer(Modifier.height(8.dp))
        Text("You have ${Fmt.usd(have)} ${pay.dollar}. Split dollars first to get both.", style = If.type.small, color = c.ink2)
    }
}
