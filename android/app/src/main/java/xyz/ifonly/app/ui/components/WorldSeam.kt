package xyz.ifonly.app.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.core.model.World
import xyz.ifonly.core.util.Fmt

/**
 * The world switch. The panel is split into the YES world (azure, left) and the NO world (amber, right)
 * by a live seam whose position is P(YES). Swipe across the seam, or tap a side, to move between worlds;
 * each crossing ticks the haptics.
 */
@Composable
fun WorldSeam(
    p: Double,
    selected: World,
    onSelect: (World) -> Unit,
    modifier: Modifier = Modifier,
    yesDetail: String? = null,
    noDetail: String? = null,
    enabled: Set<World> = World.entries.toSet(),
) {
    val c = If.colors
    val reduced = If.reducedMotion
    val haptic = LocalHapticFeedback.current
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    val sel by rememberUpdatedState(selected)
    val allowed by rememberUpdatedState(enabled)
    val seam by animateFloatAsState(p.toFloat().coerceIn(0.18f, 0.82f), spring(dampingRatio = 0.85f, stiffness = Spring.StiffnessLow), label = "seam")
    val drag = remember { Animatable(0f) }
    val travel = if (reduced) null else rememberInfiniteTransition(label = "seamLive").animateFloat(
        0f, 1f, infiniteRepeatable(tween(2400, easing = LinearEasing), RepeatMode.Reverse), label = "travel",
    )
    val yesTint by animateColorAsState(c.yes.copy(alpha = if (selected == World.Yes) 0.18f else 0.05f), label = "yt")
    val noTint by animateColorAsState(c.no.copy(alpha = if (selected == World.No) 0.18f else 0.05f), label = "nt")
    val threshold = with(density) { 48.dp.toPx() }

    fun choose(w: World) {
        if (w == sel || w !in allowed) return
        haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
        onSelect(w)
    }

    Box(
        modifier
            .fillMaxWidth()
            .height(96.dp)
            .clip(PanelShape)
            .background(c.surface)
            .border(1.dp, c.line, PanelShape)
            .pointerInput(Unit) {
                detectTapGestures { pos ->
                    val seamX = size.width * seam
                    choose(if (pos.x < seamX) World.Yes else World.No)
                }
            }
            .pointerInput(Unit) {
                var acc = 0f
                detectHorizontalDragGestures(
                    onDragStart = { acc = 0f },
                    onDragEnd = { scope.launch { drag.animateTo(0f, spring(dampingRatio = 0.55f, stiffness = 400f)) } },
                    onDragCancel = { scope.launch { drag.animateTo(0f, spring()) } },
                ) { change, dx ->
                    change.consume()
                    acc += dx
                    scope.launch { drag.snapTo((drag.value + dx * 0.35f).coerceIn(-60f, 60f)) }
                    // Dragging right carries you from YES across the seam into NO, and back.
                    if (acc > threshold && sel == World.Yes) { choose(World.No); acc = 0f }
                    if (acc < -threshold && sel == World.No) { choose(World.Yes); acc = 0f }
                }
            },
    ) {
        Canvas(Modifier.fillMaxSize()) {
            val x = size.width * seam + drag.value * 0.4f
            drawRect(yesTint, topLeft = Offset.Zero, size = androidx.compose.ui.geometry.Size(x, size.height))
            drawRect(noTint, topLeft = Offset(x, 0f), size = androidx.compose.ui.geometry.Size(size.width - x, size.height))
            drawLine(c.ink.copy(alpha = 0.55f), Offset(x, 0f), Offset(x, size.height), 1.5.dp.toPx())
            travel?.value?.let { tv ->
                val y = size.height * (0.1f + 0.8f * tv)
                val len = 18.dp.toPx()
                drawLine(c.ink, Offset(x, y - len / 2), Offset(x, y + len / 2), 3.dp.toPx(), cap = StrokeCap.Round)
            }
        }
        Row(
            Modifier.fillMaxSize().padding(horizontal = 16.dp, vertical = 12.dp).graphicsLayer { translationX = drag.value },
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WorldSide(World.Yes, p, selected == World.Yes, yesDetail, World.Yes in enabled, Alignment.Start)
            WorldSide(World.No, 1 - p, selected == World.No, noDetail, World.No in enabled, Alignment.End)
        }
    }
}

@Composable
private fun WorldSide(w: World, prob: Double, on: Boolean, detail: String?, enabled: Boolean, align: Alignment.Horizontal) {
    val c = If.colors
    val col by animateColorAsState(if (on) c.world(w) else c.ink2, label = "side")
    val a by animateFloatAsState(if (enabled) 1f else 0.4f, label = "en")
    Column(horizontalAlignment = align, modifier = Modifier.graphicsLayer { alpha = a }) {
        Text("${w.label} world", style = If.type.smallStrong, color = col)
        Ticker(Fmt.prob(prob), If.type.numLarge, if (on) c.ink else c.ink2)
        if (detail != null) Text(detail, style = If.type.numTiny, color = c.ink2, textAlign = if (align == Alignment.End) TextAlign.End else TextAlign.Start)
    }
}
