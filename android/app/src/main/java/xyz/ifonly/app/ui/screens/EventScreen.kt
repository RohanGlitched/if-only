package xyz.ifonly.app.ui.screens

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.components.Chip
import xyz.ifonly.app.ui.components.ForkChart
import xyz.ifonly.app.ui.components.Glyph
import xyz.ifonly.app.ui.components.Hairline
import xyz.ifonly.app.ui.components.IconButton
import xyz.ifonly.app.ui.components.KeyValue
import xyz.ifonly.app.ui.components.Panel
import xyz.ifonly.app.ui.components.PrimaryButton
import xyz.ifonly.app.ui.components.SecondaryButton
import xyz.ifonly.app.ui.components.SpringSheet
import xyz.ifonly.app.ui.components.Stat
import xyz.ifonly.app.ui.components.Ticker
import xyz.ifonly.app.ui.components.WorldSeam
import xyz.ifonly.app.ui.forkData
import xyz.ifonly.app.ui.ruleText
import xyz.ifonly.app.ui.statusText
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.app.ui.whenText
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.trade.Ticket
import xyz.ifonly.core.util.Fmt
import kotlin.math.abs

private enum class SheetKind { Trade, Split, Odds }

@Composable
fun EventScreen(vm: AppViewModel, s: Snapshot, eventId: Long, onBack: () -> Unit) {
    val c = If.colors
    val e = s.event(eventId)
    val scope = rememberCoroutineScope()
    val backScale = remember { Animatable(1f) }
    var sheet by remember { mutableStateOf<SheetKind?>(null) }

    // Predictive back: the page shrinks with the gesture, then leaves.
    PredictiveBackHandler(enabled = sheet == null) { progress ->
        try {
            progress.collect { ev -> backScale.snapTo(1f - 0.08f * ev.progress) }
            onBack()
        } catch (ex: CancellationException) {
            scope.launch { backScale.animateTo(1f, spring()) }
            throw ex
        }
    }

    if (e == null) {
        Box(Modifier.fillMaxSize().background(c.bg).statusBarsPadding(), contentAlignment = Alignment.Center) {
            Text("This event isn't listed any more.", style = If.type.body, color = c.ink2)
        }
        return
    }

    var world by rememberSaveable(eventId) { mutableStateOf(e.outcome ?: World.Yes) }
    var marketIdx by rememberSaveable(eventId) { mutableIntStateOf(0) }
    var replay by remember { mutableIntStateOf(0) }
    val followed by vm.graph.followed.collectAsState()
    val p = e.pAmm(s.now)
    val acct = s.accounts[e.id]
    val mk = e.markets.getOrNull(marketIdx) ?: e.markets.first()
    val spot = s.spot(mk.asset)
    val tint by animateColorAsState(c.tint(world, 0.10f), label = "worldTint")
    val accent by animateColorAsState(c.world(world), label = "accent")

    Box(
        Modifier.fillMaxSize().graphicsLayer {
            scaleX = backScale.value; scaleY = backScale.value
            shape = RoundedCornerShape(((1f - backScale.value) * 300).dp); clip = backScale.value < 1f
        }.background(c.bg),
    ) {
        // The screen takes on the selected world's light: a radial glow from that world's own top edge.
        val light by animateColorAsState(c.world(world).copy(alpha = if (c.dark) 0.16f else 0.10f), androidx.compose.animation.core.tween(300), label = "light")
        val lightX by androidx.compose.animation.core.animateFloatAsState(if (world == World.Yes) 0f else 1f, androidx.compose.animation.core.tween(300), label = "lightX")
        androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
            val r = size.width * 0.95f
            drawRect(
                androidx.compose.ui.graphics.Brush.radialGradient(
                    listOf(light, androidx.compose.ui.graphics.Color.Transparent),
                    center = androidx.compose.ui.geometry.Offset(size.width * lightX, 0f), radius = r,
                ),
            )
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding().navigationBarsPadding().padding(bottom = 150.dp)) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(Glyph.Back, "Back", c.ink, onBack)
                Chip(e.category)
                Spacer(Modifier.weight(1f))
                IconButton(if (e.id in followed) Glyph.BellOn else Glyph.Bell, if (e.id in followed) "Unfollow" else "Follow", c.ink, { vm.graph.toggleFollow(e.id) })
            }
            Column(Modifier.padding(horizontal = 16.dp)) {
                Text(e.question, style = If.type.h1, color = c.ink)
                Spacer(Modifier.height(8.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        statusText(e, s.now), style = If.type.numSmall,
                        color = e.outcome?.let { c.world(it) } ?: c.ink,
                    )
                    Spacer(Modifier.width(10.dp))
                    Text(whenText(e.resolveTs), style = If.type.small, color = c.ink2)
                }
                Spacer(Modifier.height(14.dp))
                if (e.markets.size > 1) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        e.markets.forEachIndexed { i, m -> Chip(m.asset.symbol, selected = i == marketIdx, color = c.ink) { marketIdx = i } }
                    }
                    Spacer(Modifier.height(10.dp))
                }
                // The signature moment.
                Panel(Modifier.fillMaxWidth(), padding = PaddingValues(start = 12.dp, end = 4.dp, top = 12.dp, bottom = 8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("${mk.asset.symbol} in each world", style = If.type.smallStrong, color = c.ink2, modifier = Modifier.weight(1f))
                        Ticker(Fmt.price(spot, mk.asset), If.type.numSmall, c.ink)
                        Spacer(Modifier.width(8.dp))
                    }
                    forkData(s, e, marketIdx)?.let { ForkChart(it, Modifier.fillMaxWidth().aspectRatio(1.6f).testTag("fork"), replay = replay) }
                    Text(
                        if (e.outcome == null) "Drag across the chart to read both worlds and your P&L in each." else "The ${e.outcome!!.other.label} world dissolved. The ${e.outcome!!.label} world landed.",
                        style = If.type.small, color = c.ink2, modifier = Modifier.padding(start = 4.dp, top = 2.dp),
                    )
                    if (e.outcome != null) {
                        SecondaryButton("Replay the resolution", Modifier.padding(top = 8.dp, end = 8.dp)) { replay++ }
                    }
                }
                Spacer(Modifier.height(12.dp))

                // Odds two ways (or the result, once resolved).
                if (e.outcome == null) {
                    Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp)) {
                        Text("Odds, two ways", style = If.type.label, color = c.ink)
                        Spacer(Modifier.height(10.dp))
                        val pp = e.pPerp()
                        Row {
                            Stat("Prediction pool", Fmt.prob(p), Modifier.weight(1f), color = c.yes, style = If.type.numLarge)
                            Stat("Branch perps", pp?.let { Fmt.prob(it) } ?: "n/a", Modifier.weight(1f), style = If.type.numLarge)
                            Stat("Gap", pp?.let { "%.1f pts".format(abs(it - p) * 100) } ?: "n/a", Modifier.weight(1f), color = c.ink2, style = If.type.numLarge)
                        }
                        Spacer(Modifier.height(10.dp))
                        val imp = e.impact(s.spot(e.primaryAsset))
                        if (imp != null && imp.first == 0L) {
                            Text(
                                "No branch trades yet, so the perps don't price this event. The first long or short in either world sets its impact on ${e.primaryAsset.symbol}.",
                                style = If.type.small, color = c.ink2,
                            )
                        } else if (imp != null) {
                            Text(
                                "The market prices this event at ${if (imp.first >= 0) "+" else "−"}${Fmt.price(abs(imp.first), e.primaryAsset)} on ${e.primaryAsset.symbol} (${Fmt.pct(imp.second, 1, signed = true)}). A gap between the two odds is an arbitrage signal.",
                                style = If.type.small, color = c.ink2,
                            )
                        }
                    }
                } else {
                    val win = e.outcome!!
                    Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp), tint = c.tint(win, 0.10f)) {
                        Text("Result", style = If.type.label, color = c.ink)
                        Spacer(Modifier.height(8.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text("${win.label} happened", style = If.type.h1, color = c.world(win), modifier = Modifier.weight(1f))
                            Chip("${win.other.label} world void", color = c.ink2)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "${win.dollar} now redeems one to one for dollars, and ${win.label} world positions land in Reality at their entry prices. ${win.other.dollar} is worth nothing.",
                            style = If.type.small, color = c.ink2,
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))

                // The world switch: the seam sits at P(YES).
                val live = if (e.outcome != null) setOf(e.outcome!!) else World.entries.toSet()
                WorldSeam(
                    p = p, selected = world, onSelect = { world = it },
                    yesDetail = Fmt.price(mk.mark(spot, World.Yes), mk.asset),
                    noDetail = Fmt.price(mk.mark(spot, World.No), mk.asset),
                    enabled = live,
                )
                Spacer(Modifier.height(10.dp))
                WorldPanel(vm, s, e, world, marketIdx, tint)

                if (e.outcome != null && acct != null && !acct.landed && !acct.isEmpty) {
                    Spacer(Modifier.height(12.dp))
                    LandPanel(vm, s, e)
                }
                Spacer(Modifier.height(12.dp))
                Panel(Modifier.fillMaxWidth()) {
                    Text("How this resolves", style = If.type.label, color = c.ink)
                    Spacer(Modifier.height(6.dp))
                    Text(ruleText(e), style = If.type.small, color = c.ink2)
                    Spacer(Modifier.height(8.dp))
                    Hairline()
                    KeyValue("Trading closes", whenText(e.closeTs))
                    KeyValue("Traders", "${e.traders}")
                    KeyValue("Dollars split", Fmt.compactUsd(e.totalSplit))
                    KeyValue("Odds volume", Fmt.compactUsd(e.poolVolume))
                }
            }
        }

        // Sticky actions, tinted to the world you are in.
        Column(
            Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(c.bg).navigationBarsPadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
        ) {
            val canTrade = e.tradingOpen(s.now)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SecondaryButton(if (e.isOpen) "Split" else "Withdraw", Modifier.weight(1f)) { sheet = SheetKind.Split }
                SecondaryButton("Buy odds", Modifier.weight(1f), enabled = e.swapsOpen(s.now, s.config.swapCutoffMin)) { sheet = SheetKind.Odds }
            }
            Spacer(Modifier.height(8.dp))
            PrimaryButton(
                if (canTrade) "Trade in ${world.label} world" else "Trading in the worlds has closed",
                Modifier.fillMaxWidth(), color = accent, enabled = canTrade,
            ) { sheet = SheetKind.Trade }
        }

        SpringSheet(sheet != null, onDismiss = { sheet = null }, tint = if (sheet == SheetKind.Trade) tint else null) {
            when (sheet) {
                SheetKind.Trade -> TicketSheet(vm, s, e, world, { world = it }, marketIdx, { marketIdx = it }) { sheet = null }
                SheetKind.Split -> SplitSheet(vm, s, e) { sheet = null }
                SheetKind.Odds -> BuyOddsSheet(vm, s, e) { sheet = null }
                null -> {}
            }
        }
    }
}

/** The selected world: its market, your dollars there, and your positions there. */
@Composable
private fun WorldPanel(vm: AppViewModel, s: Snapshot, e: Event, w: World, marketIdx: Int, tint: androidx.compose.ui.graphics.Color) {
    val c = If.colors
    val mk = e.markets[marketIdx]
    val spot = s.spot(mk.asset)
    val acct = s.accounts[e.id]
    val voided = e.outcome != null && e.outcome != w
    Panel(Modifier.fillMaxWidth(), tint = tint) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${mk.asset.symbol} if ${w.label}", style = If.type.title, color = c.world(w), modifier = Modifier.weight(1f))
            if (voided) Chip("Void", color = c.down, selected = true)
            else StaleChip(s, mk.asset)
        }
        Spacer(Modifier.height(10.dp))
        Row {
            Stat("Mark", Fmt.price(mk.mark(spot, w), mk.asset), Modifier.weight(1f))
            Stat("Premium", Fmt.pct(mk.premium(w), 2, signed = true), Modifier.weight(1f))
            Stat("Open interest", Fmt.compactUsd(xyz.ifonly.core.math.Perp.notional(mk.oiLong[w.index] + mk.oiShort[w.index], spot)), Modifier.weight(1f))
        }
        Spacer(Modifier.height(12.dp))
        Hairline()
        Spacer(Modifier.height(8.dp))
        if (acct == null || acct.isEmpty) {
            Text("You have no ${w.dollar} yet. Split dollars to hold both worlds, then trade in the one you believe in.", style = If.type.small, color = c.ink2)
            return@Panel
        }
        val eq = Ticket.worldEquity(s, e, w, acct)
        Row {
            Stat("Your ${w.dollar}", Fmt.usd(acct.bal[w.index]), Modifier.weight(1f))
            Stat("Equity here", Fmt.usd(eq), Modifier.weight(1f), color = if (voided) c.ink2 else c.ink)
            Stat("Free margin", Fmt.usd(Ticket.available(s, e, w, acct)), Modifier.weight(1f))
        }
        val legs = Ticket.legViews(s, e, acct).filter { it.world == w }
        legs.forEach { l ->
            val a = e.markets[l.marketIdx].asset
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(c.surface.copy(alpha = 0.6f)).padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("${if (l.size > 0) "Long" else "Short"} ${Fmt.size(l.size, a)}", style = If.type.label, color = if (l.size > 0) c.up else c.down)
                    Text("Entry ${Fmt.price(l.entry, a)}", style = If.type.numTiny, color = c.ink2)
                    l.liqSpot?.let { Text("Liquidation ${Fmt.price(it, a)}  ${Fmt.pct(l.liqDistance ?: 0.0, 1, signed = true)}", style = If.type.numTiny, color = c.ink2) }
                }
                if (voided) {
                    // No close quote for a void position: it has no value, and the other world's dollars are what land.
                    Text("Void (refunded)", style = If.type.label, color = c.ink2)
                } else {
                    // Closing only reduces risk, so it stays open after close_ts and in the winning world.
                    val canClose = e.isOpen || e.outcome == w && !acct.landed || e.isReality
                    xyz.ifonly.app.ui.components.CloseControl(l, canClose) { vm.close(e.id, w, l.marketIdx, l.size) }
                }
            }
        }
    }
}

/** "Land now": the owner's own landing, with the rules spelled out. */
@Composable
private fun LandPanel(vm: AppViewModel, s: Snapshot, e: Event) {
    val c = If.colors
    val win = e.outcome ?: return
    val ownerOnlyLeft = (e.ownerLandUntil - s.now).coerceAtLeast(0)
    Panel(Modifier.fillMaxWidth(), tint = c.tint(win, 0.12f)) {
        Text("Your ${win.label} world is real now", style = If.type.title, color = c.ink)
        Spacer(Modifier.height(4.dp))
        val acct = s.accounts[e.id]
        val noPositions = acct?.positions(win)?.none { it.isOpen } ?: true
        Text(
            if (noPositions) "You had no ${win.label} world positions, so landing pays your ${Fmt.usd(acct?.bal?.get(win.index) ?: 0)} ${win.dollar} straight to your wallet as USDC, less a 0.02% landing fee. The ${win.other.label} world's balance and positions are void."
            else "Landing moves your ${win.dollar} and ${win.label} world positions into Reality at their entry prices, less a 0.02% landing fee. The ${win.other.label} world's balance and positions are void.",
            style = If.type.small, color = c.ink2,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            if (ownerOnlyLeft > 0) "For the first 10 minutes after resolution only you can land. ${Fmt.countdown(ownerOnlyLeft)} left, then the keeper lands every account."
            else "The keeper lands every account soon. You can land now instead of waiting.",
            style = If.type.small, color = c.ink2,
        )
        Spacer(Modifier.height(12.dp))
        PrimaryButton("Land now", Modifier.fillMaxWidth(), color = c.world(win)) { vm.land(e.id) }
    }
}

/** Shown while an asset's feed is too old for new risk: the program then allows reducing only. */
@Composable
fun StaleChip(s: Snapshot, a: xyz.ifonly.core.model.Asset) {
    val o = s.oracles[a] ?: return
    if (o.freshForRisk(s.now, s.config)) return
    Chip("Reduce-only, feed ${o.age(s.now)} s old", color = If.colors.no, selected = true)
}
