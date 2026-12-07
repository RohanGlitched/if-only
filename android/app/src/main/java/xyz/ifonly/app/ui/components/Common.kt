package xyz.ifonly.app.ui.components

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.ui.theme.If

val PanelShape = RoundedCornerShape(14.dp)
val ControlShape = RoundedCornerShape(10.dp)
val ChipShape = RoundedCornerShape(999.dp)

/** A page panel: surface step plus a 1px line, no shadow. */
@Composable
fun Panel(
    modifier: Modifier = Modifier,
    tint: Color? = null,
    padding: PaddingValues = PaddingValues(20.dp),
    onClick: (() -> Unit)? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    val c = If.colors
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    val s by animateFloatAsState(if (pressed) 0.985f else 1f, spring(stiffness = Spring.StiffnessMediumLow), label = "press")
    Column(
        modifier
            .scale(s)
            .clip(PanelShape)
            .background(c.surface)
            .then(if (tint != null) Modifier.background(tint) else Modifier)
            .border(1.dp, c.line, PanelShape)
            .then(if (onClick != null) Modifier.clickable(src, null, onClick = onClick) else Modifier)
            .padding(padding),
        content = content,
    )
}

@Composable
fun PrimaryButton(
    text: String,
    modifier: Modifier = Modifier,
    color: Color? = null,
    enabled: Boolean = true,
    busy: Boolean = false,
    onClick: () -> Unit,
) {
    val c = If.colors
    val bg = color ?: c.ink
    val fg = if (color == null) c.bg else if (c.dark) Color(0xFF0C1124) else Color.White
    val src = remember { MutableInteractionSource() }
    val pressed by src.collectIsPressedAsState()
    val s by animateFloatAsState(if (pressed) 0.97f else 1f, spring(dampingRatio = 0.6f, stiffness = Spring.StiffnessMedium), label = "press")
    val haptic = LocalHapticFeedback.current
    Box(
        modifier
            .scale(s)
            .heightIn(min = 52.dp)
            .clip(ControlShape)
            .background(if (enabled) bg else c.raised)
            .clickable(src, null, enabled = enabled && !busy) {
                haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                onClick()
            }
            .padding(horizontal = 20.dp, vertical = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(20.dp), color = fg, strokeWidth = 2.dp)
        else Text(text, style = If.type.label, color = if (enabled) fg else c.ink2, textAlign = TextAlign.Center)
    }
}

@Composable
fun SecondaryButton(text: String, modifier: Modifier = Modifier, color: Color? = null, enabled: Boolean = true, onClick: () -> Unit) {
    val c = If.colors
    Box(
        modifier
            .heightIn(min = 48.dp)
            .clip(ControlShape)
            .border(1.dp, color?.copy(alpha = 0.5f) ?: c.line, ControlShape)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(text, style = If.type.label, color = if (enabled) color ?: c.ink else c.ink2)
    }
}

@Composable
fun Chip(text: String, modifier: Modifier = Modifier, color: Color? = null, selected: Boolean = false, onClick: (() -> Unit)? = null) {
    val c = If.colors
    val fg = color ?: c.ink2
    Box(
        modifier
            .clip(ChipShape)
            .background(if (selected) (color ?: c.ink).copy(alpha = 0.14f) else c.raised)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(horizontal = 10.dp, vertical = 5.dp),
    ) { Text(text, style = If.type.smallStrong, color = if (selected) color ?: c.ink else fg, maxLines = 1) }
}

/** Two or more options in one control. */
@Composable
fun Segmented(options: List<String>, selected: Int, modifier: Modifier = Modifier, colors: List<Color>? = null, onSelect: (Int) -> Unit) {
    val c = If.colors
    val haptic = LocalHapticFeedback.current
    Row(
        modifier.clip(ControlShape).background(c.raised).padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        options.forEachIndexed { i, o ->
            val on = i == selected
            val col = colors?.getOrNull(i) ?: c.ink
            val bg by animateColorAsState(if (on) c.surface else Color.Transparent, label = "seg")
            Box(
                Modifier.weight(1f).clip(RoundedCornerShape(8.dp)).background(bg)
                    .then(if (on) Modifier.border(1.dp, col.copy(alpha = 0.35f), RoundedCornerShape(8.dp)) else Modifier)
                    .clickable {
                        if (i != selected) haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        onSelect(i)
                    }
                    .padding(vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) { Text(o, style = If.type.label, color = if (on) col else c.ink2) }
        }
    }
}

@Composable
fun Hairline(modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(1.dp).background(If.colors.line))
}

@Composable
fun Dot(color: Color, size: Dp = 8.dp) = Box(Modifier.size(size).clip(CircleShape).background(color))

/** A labelled value: small secondary label above, tabular number below. */
@Composable
fun Stat(label: String, value: String, modifier: Modifier = Modifier, color: Color? = null, style: TextStyle? = null, ticker: Boolean = true) {
    Column(modifier) {
        Text(label, style = If.type.small, color = If.colors.ink2, maxLines = 1)
        Spacer(Modifier.height(2.dp))
        if (ticker) Ticker(value, style ?: If.type.num, color ?: If.colors.ink)
        else Text(value, style = style ?: If.type.num, color = color ?: If.colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
fun KeyValue(key: String, value: String, valueColor: Color? = null, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(key, style = If.type.body, color = If.colors.ink2, modifier = Modifier.weight(1f))
        Ticker(value, If.type.numSmall, valueColor ?: If.colors.ink)
    }
}

/**
 * Number ticker: each changed digit rolls in from above (rising) or below (falling), with tabular
 * figures so nothing jumps sideways. With "remove animations" on, digits just change.
 */
@Composable
fun Ticker(text: String, style: TextStyle, color: Color, modifier: Modifier = Modifier) {
    if (If.reducedMotion) {
        Text(text, style = style, color = color, modifier = modifier, maxLines = 1)
        return
    }
    Row(modifier) {
        text.forEachIndexed { i, ch ->
            if (ch.isDigit()) {
                AnimatedContent(
                    targetState = ch,
                    transitionSpec = {
                        val up = targetState > initialState
                        (slideInVertically(spring(dampingRatio = 0.8f, stiffness = 500f)) { h -> if (up) h else -h } + fadeIn(tween(120)))
                            .togetherWith(slideOutVertically(spring(dampingRatio = 0.8f, stiffness = 500f)) { h -> if (up) -h else h } + fadeOut(tween(90)))
                    },
                    label = "digit$i",
                ) { d -> Text(d.toString(), style = style, color = color, maxLines = 1) }
            } else {
                Text(ch.toString(), style = style, color = color, maxLines = 1)
            }
        }
    }
}

/** Horizontal two-world odds bar: azure share = P(YES). */
@Composable
fun OddsBar(p: Double, modifier: Modifier = Modifier, height: Dp = 6.dp) {
    val c = If.colors
    val animated by animateFloatAsState(p.toFloat().coerceIn(0.02f, 0.98f), spring(stiffness = Spring.StiffnessLow), label = "odds")
    Row(modifier.fillMaxWidth().height(height).clip(ChipShape)) {
        Box(Modifier.weight(animated).fillMaxWidth().height(height).background(c.yes))
        Spacer(Modifier.width(2.dp))
        Box(Modifier.weight(1 - animated).fillMaxWidth().height(height).background(c.no))
    }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(modifier.fillMaxWidth().padding(top = 8.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(text, style = If.type.h2, color = If.colors.ink, modifier = Modifier.weight(1f))
        trailing()
    }
}
