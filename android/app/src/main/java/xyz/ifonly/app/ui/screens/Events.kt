package xyz.ifonly.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.Source
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.change
import xyz.ifonly.app.ui.components.Chip
import xyz.ifonly.app.ui.components.ChipShape
import xyz.ifonly.app.ui.components.ForkChart
import xyz.ifonly.app.ui.components.ForkMark
import xyz.ifonly.app.ui.components.Glyph
import xyz.ifonly.app.ui.components.IconButton
import xyz.ifonly.app.ui.components.OddsBar
import xyz.ifonly.app.ui.components.Panel
import xyz.ifonly.app.ui.components.PrimaryButton
import xyz.ifonly.app.ui.components.SecondaryButton
import xyz.ifonly.app.ui.components.SectionTitle
import xyz.ifonly.app.ui.components.Ticker
import xyz.ifonly.app.ui.forkData
import xyz.ifonly.app.ui.statusText
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.util.Fmt
import kotlin.math.abs

@Composable
fun EventsScreen(vm: AppViewModel, s: Snapshot?, bottomPad: PaddingValues, onOpen: (Long) -> Unit, onReality: () -> Unit) {
    val c = If.colors
    val followed by vm.graph.followed.collectAsState()
    val source by vm.graph.source.collectAsState()
    val error by vm.loadError.collectAsState()
    val busy by vm.busy.collectAsState()
    var filter by rememberSaveable { mutableStateOf("All") }

    LazyColumn(
        Modifier.fillMaxSize().background(c.bg),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = bottomPad.calculateBottomPadding() + 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(Modifier.fillMaxWidth().statusBarsPadding().padding(top = 12.dp, bottom = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                ForkMark(c.ink, c.yes, c.no, Modifier.size(28.dp))
                Spacer(Modifier.width(10.dp))
                Text("If Only", style = If.type.h1, color = c.ink, modifier = Modifier.weight(1f))
                Text(
                    if (source == Source.Devnet) "Devnet. Practice dollars" else "Simulated",
                    style = If.type.small, color = c.ink2,
                    modifier = Modifier.clip(ChipShape).border(1.dp, c.line, ChipShape).padding(horizontal = 10.dp, vertical = 5.dp),
                )
            }
        }
        if (s == null) {
            item {
                Panel(Modifier.fillMaxWidth()) {
                    Text(error ?: "Loading markets…", style = If.type.body, color = c.ink2)
                }
            }
            return@LazyColumn
        }
        item {
            Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Practice dollars", style = If.type.small, color = c.ink2)
                        Ticker(Fmt.usd(s.usdc), If.type.numLarge, c.ink)
                    }
                    if (s.usdc < 50_000_000) PrimaryButton("Get $1,000", busy = busy != null) { vm.faucet() }
                    else SecondaryButton("Add more") { vm.faucet() }
                }
            }
        }
        item { RealityStrip(s, onReality) }
        item {
            SectionTitle("Events")
            val cats = listOf("All", "Following") + s.events.filter { !it.isReality }.map { it.category }.distinct()
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                cats.forEach { cat -> Chip(cat, selected = filter == cat, color = c.ink) { filter = cat } }
            }
        }
        val list = s.events.filter { !it.isReality }.filter {
            when (filter) {
                "All" -> true
                "Following" -> it.id in followed
                else -> it.category == filter
            }
        }.sortedWith(compareBy<Event> { if (it.isOpen) 0 else 1 }.thenBy { if (it.isOpen) it.resolveTs else -it.resolveTs })
        if (list.isEmpty()) {
            item { Text("Nothing here yet. Tap the bell on an event to follow it.", style = If.type.body, color = c.ink2, modifier = Modifier.padding(8.dp)) }
        }
        items(list, key = { it.id }) { e ->
            EventCard(s, e, e.id in followed, onFollow = { vm.graph.toggleFollow(e.id) }) { onOpen(e.id) }
        }
    }
}

@Composable
private fun RealityStrip(s: Snapshot, onClick: () -> Unit) {
    val c = If.colors
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Asset.entries.forEach { a ->
            val ch = change(s, a) ?: 0.0
            Panel(Modifier.weight(1f), padding = PaddingValues(horizontal = 12.dp, vertical = 10.dp), onClick = onClick) {
                Text(a.symbol, style = If.type.smallStrong, color = c.ink2)
                Ticker(Fmt.price(s.spot(a), a), If.type.numSmall, c.ink)
                Text(Fmt.pct(ch, 2, signed = true), style = If.type.numTiny, color = if (ch >= 0) c.up else c.down)
            }
        }
    }
}

@Composable
fun EventCard(s: Snapshot, e: Event, followed: Boolean, onFollow: () -> Unit, onClick: () -> Unit) {
    val c = If.colors
    val p = e.pAmm(s.now)
    val pp = e.pPerp()
    val spot = s.spot(e.primaryAsset)
    val impact = e.impact(spot)
    val acct = s.accounts[e.id]
    Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp), onClick = onClick) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Chip(e.category)
            Spacer(Modifier.width(8.dp))
            val st = statusText(e, s.now)
            Text(st, style = If.type.numTiny, color = if (e.outcome != null) c.world(e.outcome!!) else c.ink2, modifier = Modifier.weight(1f), maxLines = 1)
            IconButton(if (followed) Glyph.BellOn else Glyph.Bell, if (followed) "Unfollow" else "Follow", if (followed) c.ink else c.ink2, onFollow, Modifier.size(36.dp))
        }
        Spacer(Modifier.height(6.dp))
        Text(e.question, style = If.type.title, color = c.ink, maxLines = 3, overflow = TextOverflow.Ellipsis)
        Spacer(Modifier.height(12.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.Bottom) {
                    Ticker(Fmt.prob(p), If.type.numLarge, c.yes)
                    Spacer(Modifier.width(6.dp))
                    Text("YES", style = If.type.smallStrong, color = c.yes, modifier = Modifier.padding(bottom = 4.dp))
                }
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OddsPair("pm-AMM", Fmt.prob(p))
                    OddsPair("Perps", pp?.let { Fmt.prob(it) } ?: "n/a")
                    if (pp != null && e.isOpen) OddsPair("Gap", "${"%.1f".format(abs(pp - p) * 100)} pts")
                }
            }
            forkData(s, e)?.let { fd ->
                Box(Modifier.size(width = 118.dp, height = 58.dp)) { ForkChart(fd, Modifier.fillMaxSize(), mini = true) }
            }
        }
        Spacer(Modifier.height(12.dp))
        OddsBar(p)
        Spacer(Modifier.height(10.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (impact != null && impact.first == 0L && e.isOpen) {
                Text("No branch trades yet. Be the first to price the impact.", style = If.type.small, color = c.ink2)
            } else if (impact != null) {
                Text("Impact on ${e.primaryAsset.symbol}", style = If.type.small, color = c.ink2)
                Spacer(Modifier.width(6.dp))
                Text(
                    (if (impact.first >= 0) "+" else "−") + Fmt.price(abs(impact.first), e.primaryAsset) + "  " + Fmt.pct(impact.second, 1, signed = true),
                    style = If.type.numTiny, color = c.ink,
                )
            }
            Spacer(Modifier.weight(1f))
            if (acct != null && !acct.isEmpty && !acct.landed) Chip("In your portfolio", color = c.ink, selected = true)
            else if (acct?.landed == true) Chip("Landed", color = c.up, selected = true)
        }
    }
}

@Composable
private fun OddsPair(label: String, value: String) {
    Column {
        Text(label, style = If.type.small, color = If.colors.ink2)
        Text(value, style = If.type.numTiny, color = If.colors.ink)
    }
}
