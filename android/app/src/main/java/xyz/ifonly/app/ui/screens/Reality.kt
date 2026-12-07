package xyz.ifonly.app.ui.screens

import androidx.compose.foundation.Canvas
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.ui.AppViewModel
import xyz.ifonly.app.ui.change
import xyz.ifonly.app.ui.components.Panel
import xyz.ifonly.app.ui.components.PrimaryButton
import xyz.ifonly.app.ui.components.SecondaryButton
import xyz.ifonly.app.ui.components.SectionTitle
import xyz.ifonly.app.ui.components.SpringSheet
import xyz.ifonly.app.ui.components.Stat
import xyz.ifonly.app.ui.components.Ticker
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.core.math.Perp
import xyz.ifonly.core.model.PriceSample
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.trade.Ticket
import xyz.ifonly.core.util.Fmt

@Composable
fun RealityScreen(vm: AppViewModel, s: Snapshot?, bottomPad: PaddingValues) {
    val c = If.colors
    var marketIdx by rememberSaveable { mutableIntStateOf(0) }
    var sheet by rememberSaveable { mutableStateOf<String?>(null) }
    val e = s?.reality
    Box(Modifier.fillMaxSize().background(c.bg)) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).statusBarsPadding()
                .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = bottomPad.calculateBottomPadding() + 16.dp),
        ) {
            Text("Reality", style = If.type.h1, color = c.ink)
            Spacer(Modifier.height(4.dp))
            Text("Plain perps on SOL, BTC and ETH. Winning worlds land here at their entry prices.", style = If.type.body, color = c.ink2)
            Spacer(Modifier.height(14.dp))
            if (s == null || e == null) {
                Panel(Modifier.fillMaxWidth()) { Text("Loading Reality…", style = If.type.body, color = c.ink2) }
                return@Column
            }
            val acct = s.realityAccount
            Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp)) {
                Row {
                    Stat("Balance", Fmt.usd(acct?.bal?.get(0) ?: 0), Modifier.weight(1f))
                    Stat("Equity", Fmt.usd(acct?.let { Ticket.worldEquity(s, e, World.Yes, it) } ?: 0), Modifier.weight(1f))
                    Stat("Free margin", Fmt.usd(acct?.let { Ticket.available(s, e, World.Yes, it) } ?: 0), Modifier.weight(1f))
                }
                Spacer(Modifier.height(12.dp))
                SecondaryButton("Deposit or withdraw", Modifier.fillMaxWidth()) { sheet = "move" }
            }
            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                e.markets.forEachIndexed { i, m ->
                    val on = i == marketIdx
                    val ch = change(s, m.asset) ?: 0.0
                    Panel(
                        Modifier.weight(1f), padding = PaddingValues(12.dp),
                        tint = if (on) c.ink.copy(alpha = 0.06f) else null,
                        onClick = { marketIdx = i },
                    ) {
                        Text(m.asset.symbol, style = If.type.smallStrong, color = if (on) c.ink else c.ink2)
                        Ticker(Fmt.price(s.spot(m.asset), m.asset), If.type.numSmall, c.ink)
                        Text(Fmt.pct(ch, 2, signed = true), style = If.type.numTiny, color = if (ch >= 0) c.up else c.down)
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            val mk = e.markets[marketIdx]
            val spot = s.spot(mk.asset)
            Panel(Modifier.fillMaxWidth(), padding = PaddingValues(16.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(mk.asset.title, style = If.type.title, color = c.ink, modifier = Modifier.weight(1f))
                    Ticker(Fmt.price(spot, mk.asset), If.type.num, c.ink)
                }
                StaleChip(s, mk.asset)
                Spacer(Modifier.height(8.dp))
                LineChart(s.oracles[mk.asset]?.history.orEmpty(), c.ink, c.line, Modifier.fillMaxWidth().aspectRatio(2.2f))
                Spacer(Modifier.height(10.dp))
                Row {
                    Stat("Mark", Fmt.price(mk.mark(spot, World.Yes), mk.asset), Modifier.weight(1f))
                    Stat("Premium", Fmt.pct(mk.premium(World.Yes), 2, signed = true), Modifier.weight(1f))
                    Stat("Open interest", Fmt.compactUsd(Perp.notional(mk.oiLong[0] + mk.oiShort[0], spot)), Modifier.weight(1f))
                }
                Spacer(Modifier.height(14.dp))
                PrimaryButton("Trade ${mk.asset.symbol}", Modifier.fillMaxWidth()) { sheet = "trade" }
            }
            if (acct != null) {
                val legs = Ticket.legViews(s, e, acct)
                if (legs.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    SectionTitle("Your positions")
                    legs.forEach { l ->
                        val a = e.markets[l.marketIdx].asset
                        Panel(Modifier.fillMaxWidth().padding(bottom = 8.dp), padding = PaddingValues(14.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text("${if (l.size > 0) "Long" else "Short"} ${Fmt.size(l.size, a)}", style = If.type.label, color = if (l.size > 0) c.up else c.down)
                                    Text("Entry ${Fmt.price(l.entry, a)}", style = If.type.numTiny, color = c.ink2)
                                }
                                Column(horizontalAlignment = Alignment.End) {
                                    Ticker(Fmt.signedUsd(l.pnl), If.type.num, c.pnl(l.pnl))
                                    Text(
                                        "Close", style = If.type.label, color = c.ink,
                                        modifier = Modifier.padding(top = 4.dp).clip(RoundedCornerShape(8.dp)).background(c.raised)
                                            .clickable { vm.close(0, World.Yes, l.marketIdx, l.size) }.padding(horizontal = 12.dp, vertical = 6.dp),
                                    )
                                }
                            }
                            LiqBar(l.liqDistance)
                        }
                    }
                }
            }
        }
        if (s != null && e != null) {
            SpringSheet(sheet != null, onDismiss = { sheet = null }) {
                when (sheet) {
                    "trade" -> TicketSheet(vm, s, e, World.Yes, {}, marketIdx, { marketIdx = it }) { sheet = null }
                    "move" -> SplitSheet(vm, s, e) { sheet = null }
                }
            }
        }
    }
}

/** Distance to liquidation as a bar: full means far away, red when close. */
@Composable
fun LiqBar(distance: Double?) {
    val c = If.colors
    if (distance == null) return
    val d = kotlin.math.abs(distance)
    val frac = (d / 0.25).coerceIn(0.02, 1.0).toFloat()
    val col = when { d < 0.03 -> c.down; d < 0.08 -> c.no; else -> c.up }
    Spacer(Modifier.height(10.dp))
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Liquidation distance", style = If.type.small, color = c.ink2, modifier = Modifier.weight(1f))
        Text(Fmt.pct(distance, 1, signed = true), style = If.type.numTiny, color = col)
    }
    Spacer(Modifier.height(4.dp))
    Box(Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(2.dp)).background(c.line)) {
        Box(Modifier.fillMaxWidth(frac).height(4.dp).clip(RoundedCornerShape(2.dp)).background(col))
    }
}

@Composable
fun LineChart(history: List<PriceSample>, color: Color, grid: Color, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        if (history.size < 2) return@Canvas
        val lo = history.minOf { it.price }.toDouble()
        val hi = history.maxOf { it.price }.toDouble().coerceAtLeast(lo + 1)
        val pad = (hi - lo) * 0.12
        fun y(p: Long) = (size.height * (1 - (p - lo + pad) / (hi - lo + 2 * pad))).toFloat()
        for (i in 1..3) drawLine(grid.copy(alpha = 0.6f), Offset(0f, size.height * i / 4), Offset(size.width, size.height * i / 4), 1f)
        val path = Path()
        history.forEachIndexed { i, s ->
            val x = size.width * i / (history.size - 1)
            if (i == 0) path.moveTo(x, y(s.price)) else path.lineTo(x, y(s.price))
        }
        drawPath(path, color, style = Stroke(2.dp.toPx(), cap = StrokeCap.Round, join = StrokeJoin.Round))
        drawCircle(color, 3.5.dp.toPx(), Offset(size.width, y(history.last().price)))
    }
}
