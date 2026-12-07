package xyz.ifonly.app.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.app.ui.theme.IfColors
import xyz.ifonly.core.model.Asset
import xyz.ifonly.core.model.PriceSample
import xyz.ifonly.core.model.World
import xyz.ifonly.core.util.Fmt
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

/** Everything the Fork chart draws, in plain dollars. */
data class ForkData(
    val asset: Asset,
    val history: List<PriceSample>,
    val spot: Double,
    /** Branch marks at resolution: C_yes and C_no. */
    val cYes: Double,
    val cNo: Double,
    /** P(YES). */
    val p: Double,
    val now: Long,
    val resolveTs: Long,
    val outcome: World?,
    /** The user's position in this market per world (size in units, entry in dollars), for scrub P&L. */
    val positions: Map<World, Pair<Double, Double>> = emptyMap(),
) {
    val impact get() = cYes - cNo
    val impactPct get() = impact / spot
}

private class Geo(val size: Size, val d: ForkData, val padL: Float, val padR: Float, val padT: Float, val padB: Float, val split: Float) {
    val w = size.width
    val h = size.height
    val xNow = padL + (w - padL - padR) * split
    val xEnd = w - padR
    val lo: Double
    val hi: Double

    init {
        val all = d.history.map { it.price / 1e6 } + listOf(d.spot, d.cYes, d.cNo)
        val mn = all.min()
        val mx = all.max()
        val span = max(mx - mn, d.spot * 0.004)
        lo = mn - span * 0.14
        hi = mx + span * 0.14
    }

    fun y(price: Double) = (padT + (h - padT - padB) * (1 - (price - lo) / (hi - lo))).toFloat()
    fun price(y: Float) = lo + (1 - (y - padT) / (h - padT - padB)) * (hi - lo)

    /**
     * Where a branch ends on screen. With no branch trades yet both worlds price at spot; they are
     * drawn a hair apart (YES above) so both colours stay visible.
     */
    private val minSplit = 2.5f * (size.height / 300f).coerceIn(1f, 3f)
    fun c(w: World) = if (w == World.Yes) d.cYes else d.cNo

    fun endY(w: World): Float {
        val raw = y(c(w))
        if (abs(y(d.cYes) - y(d.cNo)) >= 2 * minSplit) return raw
        val mid = (y(d.cYes) + y(d.cNo)) / 2
        return if (w == World.Yes) mid - minSplit else mid + minSplit
    }

    /** Cubic from now to the branch end: leaves "now" level, then splays to C_w. */
    fun branch(w: World): Path = Path().apply {
        val y0 = y(d.spot)
        val y1 = endY(w)
        val dx = xEnd - xNow
        moveTo(xNow, y0)
        cubicTo(xNow + dx * 0.42f, y0, xEnd - dx * 0.38f, y1, xEnd, y1)
    }

    fun branchPoint(w: World, t: Float): Offset {
        val y0 = y(d.spot)
        val y1 = endY(w)
        val dx = xEnd - xNow
        val p0 = Offset(xNow, y0)
        val p1 = Offset(xNow + dx * 0.42f, y0)
        val p2 = Offset(xEnd - dx * 0.38f, y1)
        val p3 = Offset(xEnd, y1)
        val u = 1 - t
        return p0 * (u * u * u) + p1 * (3 * u * u * t) + p2 * (3 * u * t * t) + p3 * (t * t * t)
    }

    /** Point on the branch at screen x (by bisection on the curve parameter). */
    fun branchAtX(w: World, x: Float): Offset {
        var a = 0f
        var b = 1f
        repeat(24) {
            val m = (a + b) / 2
            if (branchPoint(w, m).x < x) a = m else b = m
        }
        return branchPoint(w, (a + b) / 2)
    }

    val historyPoints: List<Offset> by lazy {
        val hs = d.history
        if (hs.isEmpty()) return@lazy listOf(Offset(padL, y(d.spot)), Offset(xNow, y(d.spot)))
        val t0 = hs.first().ts
        val t1 = max(d.now, hs.last().ts).coerceAtLeast(t0 + 1)
        hs.map { Offset(padL + (xNow - padL) * ((it.ts - t0).toFloat() / (t1 - t0)), y(it.price / 1e6)) } + Offset(xNow, y(d.spot))
    }

    /** Dense histories draw as a line; sparse ones (a young devnet oracle) as a Catmull-Rom curve. */
    fun historyPath(): Path = Path().apply {
        val p = historyPoints
        if (p.size < 40) {
            moveTo(p[0].x, p[0].y)
            for (i in 0 until p.size - 1) {
                val p0 = p[maxOf(i - 1, 0)]; val p1 = p[i]; val p2 = p[i + 1]; val p3 = p[minOf(i + 2, p.size - 1)]
                cubicTo(
                    p1.x + (p2.x - p0.x) / 6f, p1.y + (p2.y - p0.y) / 6f,
                    p2.x - (p3.x - p1.x) / 6f, p2.y - (p3.y - p1.y) / 6f,
                    p2.x, p2.y,
                )
            }
        } else p.forEachIndexed { i, o -> if (i == 0) moveTo(o.x, o.y) else lineTo(o.x, o.y) }
    }
}

/**
 * The Fork chart: price history arrives from the left; at "now" it splits into the YES and NO branches,
 * weighted by probability, with the event's impact between them. On resolution the losing world dissolves
 * and the winner lands into the main line. Drag a finger across it to read both worlds and your P&L.
 */
@Composable
fun ForkChart(
    data: ForkData,
    modifier: Modifier = Modifier,
    mini: Boolean = false,
    /** Changing this replays the resolve animation. */
    replay: Int = 0,
) {
    val c = If.colors
    val reduced = If.reducedMotion
    val density = LocalDensity.current
    val measurer = rememberTextMeasurer()
    val haptic = LocalHapticFeedback.current
    val labelStyle = If.type.numTiny

    val pulse = if (mini || reduced) null else rememberInfiniteTransition(label = "pulse").animateFloat(
        0f, 1f, infiniteRepeatable(tween(1600, easing = LinearEasing), RepeatMode.Restart), label = "pulse",
    )
    // Probability weights glide rather than jump.
    val pAnim by animateFloatAsState(data.p.toFloat(), spring(stiffness = 120f), label = "p")
    val resolve = remember { Animatable(if (data.outcome != null && mini) 1f else 0f) }
    LaunchedEffect(data.outcome, replay) {
        if (data.outcome == null) { resolve.snapTo(0f); return@LaunchedEffect }
        if (mini) { resolve.snapTo(1f); return@LaunchedEffect }
        resolve.snapTo(0f)
        resolve.animateTo(1f, tween(if (reduced) 400 else 1700, easing = FastOutSlowInEasing))
    }

    var scrubX by remember { mutableStateOf<Float?>(null) }
    val latest by rememberUpdatedState(data)
    var boxSize by remember { mutableStateOf(IntSize.Zero) }
    val particles = remember { Random(7).let { r -> List(70) { Triple(r.nextFloat(), r.nextFloat() * 6.283f, 0.4f + r.nextFloat() * 0.9f) } } }

    val pads = with(density) {
        if (mini) floatArrayOf(2.dp.toPx(), 2.dp.toPx(), 4.dp.toPx(), 4.dp.toPx())
        else floatArrayOf(4.dp.toPx(), 76.dp.toPx(), 18.dp.toPx(), 24.dp.toPx())
    }

    Box(modifier.onSizeChanged { boxSize = it }) {
        Canvas(
            Modifier.fillMaxSize().then(
                if (mini) Modifier else Modifier.pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        var x = down.position.x
                        var dragging = false
                        var lastSide = 0
                        while (true) {
                            val ev = awaitPointerEvent()
                            val ch = ev.changes.firstOrNull() ?: break
                            if (!ch.pressed) break
                            val delta = ch.positionChange()
                            if (!dragging && abs(delta.x) > abs(delta.y) && abs(delta.x) > 0.5f) dragging = true
                            if (!dragging && abs(delta.y) > 6f) break // let the page scroll
                            if (dragging) {
                                ch.consume()
                                x = ch.position.x
                                scrubX = x
                                val geo = Geo(Size(size.width.toFloat(), size.height.toFloat()), latest, pads[0], pads[1], pads[2], pads[3], 0.58f)
                                val side = if (x > geo.xNow) 1 else -1
                                if (lastSide != 0 && side != lastSide) haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                                lastSide = side
                            }
                        }
                        scrubX = null
                    }
                },
            ),
        ) {
            val geo = Geo(size, data, pads[0], pads[1], pads[2], pads[3], if (mini) 0.55f else 0.58f)
            val t = resolve.value
            val winner = data.outcome
            val strokeBase = if (mini) 1.6.dp.toPx() else 2.dp.toPx()

            if (!mini) grid(geo, c, measurer, labelStyle)

            // Probability-weighted gap: each world's side of the expected line, tinted.
            val gapAlpha = (1 - t).coerceIn(0f, 1f)
            if (gapAlpha > 0f) {
                val yS = geo.y(data.spot)
                World.entries.forEach { w ->
                    val area = geo.branch(w).apply { lineTo(geo.xEnd, yS); lineTo(geo.xNow, yS); close() }
                    drawPath(area, c.world(w).copy(alpha = (if (mini) 0.10f else 0.12f) * gapAlpha))
                }
                // The expected path, S = p·C_yes + (1−p)·C_no, sits on the spot level.
                drawLine(
                    c.ink2.copy(alpha = 0.35f * gapAlpha), Offset(geo.xNow, yS), Offset(geo.xEnd, yS), 1.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())),
                )
            }

            // History.
            drawPath(geo.historyPath(), c.ink, style = Stroke(strokeBase, cap = StrokeCap.Round, join = StrokeJoin.Round))

            // Branches.
            World.entries.forEach { w ->
                val pw = if (w == World.Yes) pAnim else 1 - pAnim
                val path = geo.branch(w)
                val baseW = (if (mini) 1.2.dp.toPx() else 1.5.dp.toPx()) + (if (mini) 2.2.dp.toPx() else 3.5.dp.toPx()) * pw
                val baseA = 0.35f + 0.65f * pw
                when {
                    winner == null -> drawPath(path, c.world(w).copy(alpha = baseA), style = Stroke(baseW, cap = StrokeCap.Round))
                    w == winner -> {
                        // The winner thickens and turns into reality's ink.
                        val k = ((t - 0.35f) / 0.65f).coerceIn(0f, 1f)
                        val col = lerp(c.world(w), c.ink, k)
                        drawPath(path, col.copy(alpha = baseA + (1 - baseA) * t), style = Stroke(baseW + (strokeBase - baseW) * k, cap = StrokeCap.Round))
                    }
                    else -> {
                        val fade = (1 - t * 1.8f).coerceIn(0f, 1f)
                        if (fade > 0) drawPath(path, c.world(w).copy(alpha = baseA * fade), style = Stroke(baseW, cap = StrokeCap.Round))
                        if (!reduced && t in 0.001f..0.999f) dissolve(geo, w, c.world(w), t, particles)
                    }
                }
            }

            // Now marker.
            val nowPt = Offset(geo.xNow, geo.y(data.spot))
            if (!mini) {
                drawLine(c.line, Offset(geo.xNow, geo.padT), Offset(geo.xNow, geo.h - geo.padB), 1.dp.toPx())
                pulse?.value?.let { pv ->
                    drawCircle(c.ink.copy(alpha = 0.25f * (1 - pv)), radius = 4.dp.toPx() + 10.dp.toPx() * pv, center = nowPt)
                }
            }
            drawCircle(c.ink, radius = if (mini) 2.4.dp.toPx() else 4.dp.toPx(), center = nowPt)
            if (!mini) drawCircle(c.surface, radius = 1.8.dp.toPx(), center = nowPt)

            if (!mini) {
                endLabels(geo, c, measurer, labelStyle, winner, t)
                timeLabels(geo, c, measurer, labelStyle)
            }

            scrubX?.let { sx -> scrubMarks(geo, c, sx.coerceIn(geo.padL, geo.xEnd)) }
        }

        // Scrub readout card.
        val sx = scrubX
        if (!mini && sx != null && boxSize.width > 0) {
            val geo = Geo(Size(boxSize.width.toFloat(), boxSize.height.toFloat()), data, pads[0], pads[1], pads[2], pads[3], 0.58f)
            ScrubCard(geo, data, sx.coerceIn(geo.padL, geo.xEnd), boxSize.width)
        }
    }
}

private fun DrawScope.grid(geo: Geo, c: IfColors, m: TextMeasurer, style: TextStyle) {
    val steps = 3
    for (i in 0..steps) {
        val price = geo.lo + (geo.hi - geo.lo) * (0.12 + 0.76 * i / steps)
        val y = geo.y(price)
        drawLine(c.line.copy(alpha = 0.6f), Offset(geo.padL, y), Offset(geo.xEnd, y), 1f)
        // Price labels sit inside the plot on the left, so the right edge stays free for the worlds.
        val txt = m.measure(Fmt.price(price, geo.d.asset), style.copy(color = c.ink2.copy(alpha = 0.8f)))
        drawText(txt, topLeft = Offset(geo.padL + 2.dp.toPx(), y - txt.size.height - 2.dp.toPx()))
    }
}

private fun DrawScope.endLabels(geo: Geo, c: IfColors, m: TextMeasurer, style: TextStyle, winner: World?, t: Float) {
    val yY = geo.endY(World.Yes)
    val yN = geo.endY(World.No)
    // Impact bracket between the two branch ends.
    val bx = geo.xEnd + 4.dp.toPx()
    val a = (1 - t).coerceIn(0f, 1f)
    if (a > 0f && abs(yY - yN) > 6.dp.toPx()) {
        drawLine(c.ink2.copy(alpha = 0.5f * a), Offset(bx, yY), Offset(bx, yN), 1.dp.toPx())
        drawLine(c.ink2.copy(alpha = 0.5f * a), Offset(bx - 3.dp.toPx(), yY), Offset(bx, yY), 1.dp.toPx())
        drawLine(c.ink2.copy(alpha = 0.5f * a), Offset(bx - 3.dp.toPx(), yN), Offset(bx, yN), 1.dp.toPx())
    }
    fun label(text: String, y: Float, color: Color, alpha: Float) {
        if (alpha <= 0f) return
        val r = m.measure(text, style.copy(color = color.copy(alpha = alpha)))
        val yy = (y - r.size.height / 2f).coerceIn(0f, geo.h - r.size.height)
        drawText(r, topLeft = Offset(bx + 6.dp.toPx(), yy))
    }
    val sep = abs(yY - yN) < 28.dp.toPx()
    val (yYl, yNl) = if (sep) {
        val mid = (yY + yN) / 2
        if (yY < yN) (mid - 14.dp.toPx()) to (mid + 14.dp.toPx()) else (mid + 14.dp.toPx()) to (mid - 14.dp.toPx())
    } else yY to yN
    val yesA = if (winner == World.No) 1 - t else 1f
    val noA = if (winner == World.Yes) 1 - t else 1f
    label("YES " + Fmt.price(geo.d.cYes, geo.d.asset), yYl, c.yes, yesA)
    label("NO " + Fmt.price(geo.d.cNo, geo.d.asset), yNl, c.no, noA)
    if (a > 0f && !sep) {
        val mid = (yY + yN) / 2
        val sign = if (geo.d.impact >= 0) "+" else "−"
        label(sign + Fmt.price(abs(geo.d.impact), geo.d.asset), mid - 7.dp.toPx(), c.ink, a)
        label(Fmt.pct(geo.d.impactPct, 1, signed = true), mid + 8.dp.toPx(), c.ink2, a)
    }
}

private val hhmm = DateTimeFormatter.ofPattern("HH:mm")
private val dayTime = DateTimeFormatter.ofPattern("MMM d, HH:mm")

private fun fmtTime(ts: Long, withDay: Boolean): String =
    Instant.ofEpochSecond(ts).atZone(ZoneId.systemDefault()).format(if (withDay) dayTime else hhmm)

private fun DrawScope.timeLabels(geo: Geo, c: IfColors, m: TextMeasurer, style: TextStyle) {
    val s = style.copy(color = c.ink2)
    val y = geo.h - geo.padB + 6.dp.toPx()
    geo.d.history.firstOrNull()?.let { drawText(m.measure(fmtTime(it.ts, false), s), topLeft = Offset(geo.padL, y)) }
    val now = m.measure("now", s.copy(color = c.ink))
    drawText(now, topLeft = Offset(geo.xNow - now.size.width / 2f, y))
    val far = geo.d.resolveTs - geo.d.now > 20 * 3600
    val end = m.measure(fmtTime(geo.d.resolveTs, far), s)
    drawText(end, topLeft = Offset(geo.xEnd - end.size.width, y))
}

/** The losing world breaks into particles that drift away and fade. */
private fun DrawScope.dissolve(geo: Geo, w: World, color: Color, t: Float, particles: List<Triple<Float, Float, Float>>) {
    val drift = 46.dp.toPx()
    val away = if (w == World.Yes) -1f else 1f
    particles.forEach { (u, ang, speed) ->
        val base = geo.branchPoint(w, 0.08f + 0.92f * u)
        val e = t * speed
        val pos = base + Offset(cos(ang) * drift * e, sin(ang) * drift * e * 0.6f + away * drift * 0.5f * e * e)
        val a = ((1 - t) * (1 - t)).coerceIn(0f, 1f) * (0.5f + 0.5f * u)
        drawCircle(color.copy(alpha = a), radius = (1.8.dp.toPx() * (1 - 0.6f * t)), center = pos)
    }
}

private fun DrawScope.scrubMarks(geo: Geo, c: IfColors, x: Float) {
    drawLine(c.ink.copy(alpha = 0.5f), Offset(x, geo.padT), Offset(x, geo.h - geo.padB), 1.dp.toPx())
    if (x <= geo.xNow) {
        val pts = geo.historyPoints
        val p = pts.minByOrNull { abs(it.x - x) } ?: return
        drawCircle(c.ink, 4.dp.toPx(), p)
        drawCircle(c.surface, 2.dp.toPx(), p)
    } else {
        World.entries.forEach { w ->
            if (geo.d.outcome != null && geo.d.outcome != w) return@forEach
            val p = geo.branchAtX(w, x)
            drawCircle(c.world(w), 4.5.dp.toPx(), p)
            drawCircle(c.surface, 2.dp.toPx(), p)
        }
    }
}

@Composable
private fun ScrubCard(geo: Geo, d: ForkData, x: Float, width: Int) {
    val c = If.colors
    val density = LocalDensity.current
    val cardW = with(density) { 188.dp.toPx() }
    val left = (x - cardW / 2).coerceIn(0f, (width - cardW).coerceAtLeast(0f))
    // Sit above or below the points being read, whichever leaves them visible.
    val ys = if (x <= geo.xNow) listOf(geo.historyPoints.minByOrNull { abs(it.x - x) }?.y ?: 0f)
    else World.entries.map { geo.branchAtX(it, x).y }
    val below = ys.average() < geo.h / 2
    val top = if (below) (geo.h - geo.padB - with(density) { 92.dp.toPx() }) else 0f
    Column(
        Modifier
            .offset { IntOffset(left.roundToInt(), top.roundToInt()) }
            .widthIn(max = 188.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(c.surface)
            .border(1.dp, c.line, RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 8.dp),
    ) {
        if (x <= geo.xNow) {
            val pts = geo.historyPoints
            val i = pts.indices.minByOrNull { abs(pts[it].x - x) } ?: 0
            val sample = d.history.getOrNull(i)
            Text(sample?.let { fmtTime(it.ts, false) } ?: "now", style = If.type.small, color = c.ink2)
            Text(Fmt.price(sample?.price?.div(1e6) ?: d.spot, d.asset), style = If.type.numSmall, color = c.ink)
        } else {
            val f = ((x - geo.xNow) / (geo.xEnd - geo.xNow)).coerceIn(0f, 1f)
            val ts = d.now + ((d.resolveTs - d.now) * f).toLong()
            Text(if (f > 0.98f) "At the event" else fmtTime(ts, d.resolveTs - d.now > 20 * 3600), style = If.type.small, color = c.ink2)
            World.entries.forEach { w ->
                if (d.outcome != null && d.outcome != w) return@forEach
                // Read the price along the branch, not off the screen (ends may be nudged apart).
                val y0 = geo.y(d.spot)
                val span = geo.endY(w) - y0
                val f = if (abs(span) > 0.01f) (geo.branchAtX(w, x).y - y0) / span else 0f
                val price = d.spot + f * (geo.c(w) - d.spot)
                val pos = d.positions[w]
                Row(Modifier.padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Dot(c.world(w), 7.dp)
                    Spacer(Modifier.width(6.dp))
                    Text(w.label, style = If.type.smallStrong, color = c.world(w), modifier = Modifier.width(30.dp))
                    Text(Fmt.price(price, d.asset), style = If.type.numTiny, color = c.ink, modifier = Modifier.weight(1f))
                    if (pos != null && pos.first != 0.0) {
                        val pnl = pos.first * (price - pos.second)
                        Text(Fmt.signedUsd((pnl * 1e6).toLong()), style = If.type.numTiny, color = c.pnl((pnl * 1e6).toLong()))
                    }
                }
            }
        }
    }
}
