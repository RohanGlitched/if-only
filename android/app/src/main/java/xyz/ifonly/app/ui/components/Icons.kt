package xyz.ifonly.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Small line icons drawn on canvas (one stroke weight, round caps), so the app carries no icon font. */
enum class Glyph { Back, Bell, BellOn, Copy, External, Events, Reality, Portfolio, Settings, Close, Chevron }

@Composable
fun Icon(g: Glyph, color: Color, modifier: Modifier = Modifier, size: Dp = 22.dp) {
    Canvas(modifier.size(size)) { draw(g, color) }
}

@Composable
fun IconButton(g: Glyph, description: String, color: Color, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier.size(44.dp).clip(CircleShape).clickable(onClick = onClick)
            .semantics { contentDescription = description; role = Role.Button },
        contentAlignment = Alignment.Center,
    ) { Icon(g, color) }
}

/** The If Only mark: one stroke forking into azure and amber. */
@Composable
fun ForkMark(ink: Color, yes: Color, no: Color, modifier: Modifier = Modifier) {
    Canvas(modifier) {
        val w = size.width
        val h = size.height
        val sw = w * 0.11f
        val o = Offset(w * 0.45f, h * 0.5f)
        drawLine(ink, Offset(w * 0.06f, h * 0.56f), o, sw, StrokeCap.Round)
        drawPath(Path().apply { moveTo(o.x, o.y); cubicTo(w * 0.62f, h * 0.47f, w * 0.72f, h * 0.3f, w * 0.94f, h * 0.18f) }, yes, style = Stroke(sw, cap = StrokeCap.Round))
        drawPath(Path().apply { moveTo(o.x, o.y); cubicTo(w * 0.62f, h * 0.53f, w * 0.72f, h * 0.7f, w * 0.94f, h * 0.82f) }, no, style = Stroke(sw, cap = StrokeCap.Round))
        drawCircle(ink, sw * 0.75f, o)
    }
}

private fun DrawScope.draw(g: Glyph, c: Color) {
    val w = size.width
    val s = Stroke(w * 0.085f, cap = StrokeCap.Round, join = StrokeJoin.Round)
    fun p(vararg pts: Pair<Float, Float>) = Path().apply {
        pts.forEachIndexed { i, (x, y) -> if (i == 0) moveTo(x * w, y * w) else lineTo(x * w, y * w) }
    }
    when (g) {
        Glyph.Back -> { drawPath(p(0.62f to 0.2f, 0.32f to 0.5f, 0.62f to 0.8f), c, style = s) }
        Glyph.Chevron -> { drawPath(p(0.4f to 0.22f, 0.68f to 0.5f, 0.4f to 0.78f), c, style = s) }
        Glyph.Close -> { drawPath(p(0.25f to 0.25f, 0.75f to 0.75f), c, style = s); drawPath(p(0.75f to 0.25f, 0.25f to 0.75f), c, style = s) }
        Glyph.Bell, Glyph.BellOn -> {
            val body = Path().apply {
                moveTo(0.22f * w, 0.7f * w)
                lineTo(0.78f * w, 0.7f * w)
                cubicTo(0.7f * w, 0.6f * w, 0.72f * w, 0.48f * w, 0.72f * w, 0.42f * w)
                cubicTo(0.72f * w, 0.26f * w, 0.62f * w, 0.17f * w, 0.5f * w, 0.17f * w)
                cubicTo(0.38f * w, 0.17f * w, 0.28f * w, 0.26f * w, 0.28f * w, 0.42f * w)
                cubicTo(0.28f * w, 0.48f * w, 0.3f * w, 0.6f * w, 0.22f * w, 0.7f * w)
                close()
            }
            if (g == Glyph.BellOn) drawPath(body, c) else drawPath(body, c, style = s)
            drawPath(p(0.42f to 0.82f, 0.58f to 0.82f), c, style = s)
        }
        Glyph.Copy -> {
            drawRoundRect(c, Offset(0.34f * w, 0.34f * w), Size(0.44f * w, 0.44f * w), CornerRadius(0.08f * w), style = s)
            drawPath(p(0.22f to 0.62f, 0.22f to 0.22f, 0.62f to 0.22f), c, style = s)
        }
        Glyph.External -> {
            drawPath(p(0.45f to 0.22f, 0.22f to 0.22f, 0.22f to 0.78f, 0.78f to 0.78f, 0.78f to 0.55f), c, style = s)
            drawPath(p(0.5f to 0.5f, 0.8f to 0.2f), c, style = s)
            drawPath(p(0.58f to 0.2f, 0.8f to 0.2f, 0.8f to 0.42f), c, style = s)
        }
        Glyph.Events -> {
            drawPath(p(0.12f to 0.56f, 0.46f to 0.5f), c, style = s)
            drawPath(Path().apply { moveTo(0.46f * w, 0.5f * w); cubicTo(0.62f * w, 0.47f * w, 0.7f * w, 0.3f * w, 0.88f * w, 0.22f * w) }, c, style = s)
            drawPath(Path().apply { moveTo(0.46f * w, 0.5f * w); cubicTo(0.62f * w, 0.53f * w, 0.7f * w, 0.7f * w, 0.88f * w, 0.78f * w) }, c, style = s)
        }
        Glyph.Reality -> { drawPath(p(0.12f to 0.72f, 0.34f to 0.48f, 0.52f to 0.6f, 0.88f to 0.26f), c, style = s) }
        Glyph.Portfolio -> {
            drawRoundRect(c, Offset(0.14f * w, 0.3f * w), Size(0.72f * w, 0.5f * w), CornerRadius(0.08f * w), style = s)
            drawPath(p(0.38f to 0.3f, 0.38f to 0.2f, 0.62f to 0.2f, 0.62f to 0.3f), c, style = s)
        }
        Glyph.Settings -> {
            drawCircle(c, 0.14f * w, Offset(0.5f * w, 0.5f * w), style = s)
            for (i in 0 until 6) {
                val a = Math.toRadians(i * 60.0)
                val o1 = Offset(0.5f * w + (0.27f * w * kotlin.math.cos(a)).toFloat(), 0.5f * w + (0.27f * w * kotlin.math.sin(a)).toFloat())
                val o2 = Offset(0.5f * w + (0.38f * w * kotlin.math.cos(a)).toFloat(), 0.5f * w + (0.38f * w * kotlin.math.sin(a)).toFloat())
                drawLine(c, o1, o2, s.width, StrokeCap.Round)
            }
        }
    }
}
