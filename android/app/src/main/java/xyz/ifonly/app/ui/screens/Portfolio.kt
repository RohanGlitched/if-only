package xyz.ifonly.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.components.Chip
import xyz.ifonly.app.ui.components.ControlShape
import xyz.ifonly.app.ui.components.Dot
import xyz.ifonly.app.ui.components.Panel
import xyz.ifonly.app.ui.components.PrimaryButton
import xyz.ifonly.app.ui.components.SectionTitle
import xyz.ifonly.app.ui.components.Stat
import xyz.ifonly.app.ui.components.Ticker
import xyz.ifonly.app.ui.statusText
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.model.WorldAccount
import xyz.ifonly.core.trade.Ticket
import xyz.ifonly.core.util.Fmt

@Composable
fun PortfolioScreen(vm: AppViewModel, s: Snapshot?, bottomPad: PaddingValues, onOpen: (Long) -> Unit) {
    val c = If.colors
    LazyColumn(
        Modifier.fillMaxSize().background(c.bg),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = bottomPad.calculateBottomPadding() + 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Column(Modifier.statusBarsPadding().padding(top = 12.dp)) {
                Text("Portfolio", style = If.type.h1, color = c.ink)
                Spacer(Modifier.height(4.dp))
                Text("Your dollars in each world, your positions, and what has landed.", style = If.type.body, color = c.ink2)
            }
        }
        if (s == null) {
            item { Panel(Modifier.fillMaxWidth()) { Text("Loading…", style = If.type.body, color = c.ink2) } }
            return@LazyColumn
        }
        val reality = s.reality
        val ra = s.realityAccount
        item {
            Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp)) {
                Row {
                    Stat("Wallet", Fmt.usd(s.usdc), Modifier.weight(1f), style = If.type.numLarge)
                    Stat(
                        "In Reality",
                        Fmt.usd(if (reality != null && ra != null) Ticket.worldEquity(s, reality, World.Yes, ra) else 0),
                        Modifier.weight(1f), style = If.type.numLarge,
                    )
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    "A dollar split into an event counts once: it is in both worlds until one of them happens.",
                    style = If.type.small, color = c.ink2,
                )
            }
        }
        val open = s.events.filter { !it.isReality }.mapNotNull { e -> s.accounts[e.id]?.takeIf { !it.isEmpty && !it.landed }?.let { e to it } }
        item { SectionTitle("In events") }
        if (open.isEmpty()) {
            item { Text("Nothing yet. Open an event and split a few dollars to hold both worlds.", style = If.type.body, color = c.ink2, modifier = Modifier.padding(horizontal = 4.dp)) }
        }
        items(open, key = { it.first.id }) { (e, a) -> EventHolding(vm, s, e, a) { onOpen(e.id) } }

        val landedLegs = if (reality != null && ra != null) Ticket.legViews(s, reality, ra) else emptyList()
        item { SectionTitle("In Reality") }
        if (landedLegs.isEmpty()) {
            item { Text("When a world you traded wins, land it and its positions show up here at their entry prices.", style = If.type.body, color = c.ink2, modifier = Modifier.padding(horizontal = 4.dp)) }
        }
        items(landedLegs, key = { "r${it.marketIdx}" }) { l ->
            val a = reality!!.markets[l.marketIdx].asset
            Panel(Modifier.fillMaxWidth(), padding = PaddingValues(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("${if (l.size > 0) "Long" else "Short"} ${Fmt.size(l.size, a)}", style = If.type.label, color = if (l.size > 0) c.up else c.down)
                        Text("Entry ${Fmt.price(l.entry, a)}  Exit ${Fmt.price(l.mark, a)}", style = If.type.numTiny, color = c.ink2)
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text("If you close now", style = If.type.small, color = c.ink2)
                        Ticker("${Fmt.signedUsd(l.closeNet)} net", If.type.num, c.pnl(l.closeNet))
                    }
                }
                LiqBar(l.liqDistance)
            }
        }
    }
}

@Composable
private fun EventHolding(vm: AppViewModel, s: Snapshot, e: Event, a: WorldAccount, onOpen: () -> Unit) {
    val c = If.colors
    Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp), onClick = onOpen) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(e.question, style = If.type.title, color = c.ink, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        }
        Spacer(Modifier.height(4.dp))
        Text(statusText(e, s.now), style = If.type.numTiny, color = e.outcome?.let { c.world(it) } ?: c.ink2)
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            World.entries.forEach { w ->
                val void = e.outcome != null && e.outcome != w
                Column(Modifier.weight(1f).clip(ControlShape).background(c.tint(w, if (void) 0.04f else 0.12f)).padding(12.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Dot(c.world(w), 7.dp)
                        Spacer(Modifier.width(6.dp))
                        Text("${w.label} world", style = If.type.smallStrong, color = c.world(w), modifier = Modifier.weight(1f))
                        if (void) Chip("Void")
                    }
                    Spacer(Modifier.height(4.dp))
                    Ticker(Fmt.usd(Ticket.worldEquity(s, e, w, a)), If.type.num, if (void) c.ink2 else c.ink)
                    Text("${Fmt.usd(a.bal[w.index])} ${w.dollar}", style = If.type.numTiny, color = c.ink2)
                }
            }
        }
        val legs = Ticket.legViews(s, e, a)
        legs.forEach { l ->
            val asset = e.markets[l.marketIdx].asset
            val void = e.outcome != null && e.outcome != l.world
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Dot(c.world(l.world), 7.dp)
                Spacer(Modifier.width(8.dp))
                Column(Modifier.weight(1f)) {
                    Text("${if (l.size > 0) "Long" else "Short"} ${Fmt.size(l.size, asset)} if ${l.world.label}", style = If.type.label, color = if (void) c.ink2 else c.ink)
                    Text(
                        if (void) "Void (refunded): ${l.world.dollar} isn't redeemable; your ${l.world.other.dollar} lands" else "Entry ${Fmt.price(l.entry, asset)}",
                        style = If.type.numTiny, color = c.ink2,
                    )
                }
                if (void) Text("—", style = If.type.numSmall, color = c.ink2)
                else Column(horizontalAlignment = Alignment.End) {
                    Text("Close now", style = If.type.small, color = c.ink2)
                    Ticker("${Fmt.signedUsd(l.closeNet)} net", If.type.numSmall, c.pnl(l.closeNet))
                }
            }
            if (!void) LiqBar(l.liqDistance)
        }
        if (e.outcome != null && !a.landed) {
            Spacer(Modifier.height(12.dp))
            Text(
                if (s.now < e.ownerLandUntil) "Only you can land for ${Fmt.countdown(e.ownerLandUntil - s.now)} more; then the keeper lands every account."
                else "The keeper lands every account soon; land now to skip the wait.",
                style = If.type.small, color = c.ink2,
            )
            Spacer(Modifier.height(8.dp))
            PrimaryButton("Land now", Modifier.fillMaxWidth(), color = c.world(e.outcome!!)) { vm.land(e.id) }
        }
    }
}
