package xyz.ifonly.app.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import xyz.ifonly.app.ui.theme.If
import kotlin.math.min

private fun seg(t: Float, a: Float, b: Float) = ((t - a) / (b - a)).coerceIn(0f, 1f)
private fun ease(x: Float) = if (x < 0.5f) 4 * x * x * x else 1 - (-2 * x + 2).let { it * it * it } / 2

/**
 * "One dollar, two worlds": a coin divides along a seam into an azure YES$ half and an amber NO$ half,
 * which drift apart, hold, and merge back into the dollar.
 */
@Composable
fun CoinSplit(modifier: Modifier = Modifier) {
    val c = If.colors
    val type = If.type
    val measurer = rememberTextMeasurer()
    val reduced = If.reducedMotion
    val t = if (reduced) null else rememberInfiniteTransition(label = "coin").animateFloat(
        0f, 1f, infiniteRepeatable(tween(5200, easing = LinearEasing), RepeatMode.Restart), label = "t",
    )
    Canvas(modifier) {
        val time = t?.value ?: 0.5f
        val r = min(size.width / 2.6f, size.height / 2.6f)
        val center = Offset(size.width / 2, size.height / 2 - 10.dp.toPx())
        val seam = seg(time, 0.16f, 0.28f)
        val apart = if (reduced) 1f else ease(seg(time, 0.28f, 0.52f)) * (1 - ease(seg(time, 0.82f, 0.96f)))
        val colorK = if (reduced) 1f else ease(seg(time, 0.30f, 0.50f)) * (1 - ease(seg(time, 0.84f, 0.96f)))
        val gap = r * 0.55f * apart
        val wobble = if (reduced) 0f else (1 - apart) * 0.02f * kotlin.math.sin(time * 6.283f * 2)
        val rr = r * (1 + wobble)

        listOf(-1, 1).forEach { side ->
            val worldCol = if (side < 0) c.yes else c.no
            val fill = lerp(c.raised, worldCol.copy(alpha = if (c.dark) 0.9f else 1f), colorK)
            val rim = lerp(c.ink, worldCol, colorK)
            translate(left = side * gap) {
                clipRect(
                    left = if (side < 0) 0f else center.x,
                    right = if (side < 0) center.x else size.width,
                ) {
                    drawCircle(fill, rr, center)
                    drawCircle(rim, rr, center, style = Stroke(2.dp.toPx()))
                    drawCircle(rim.copy(alpha = 0.35f), rr * 0.8f, center, style = Stroke(1.dp.toPx()))
                }
            }
        }

        // The seam: draws down the middle of the coin, then becomes each half's straight edge.
        if (seam > 0f && apart < 0.02f) {
            val top = center.y - rr
            drawLine(c.ink, Offset(center.x, top), Offset(center.x, top + 2 * rr * seam), 2.dp.toPx())
        }

        // Labels: "$1" on the whole coin, then each half's dollar.
        val whole = 1 - colorK
        if (whole > 0.01f) {
            val txt = measurer.measure("$1", type.numHero.copy(color = c.ink.copy(alpha = whole), fontSize = (r / 2.2f).toSp()))
            drawText(txt, topLeft = center - Offset(txt.size.width / 2f, txt.size.height / 2f))
        }
        if (colorK > 0.01f) {
            listOf(-1 to "YES$", 1 to "NO$").forEach { (side, label) ->
                val onCoin = if (c.dark) Color(0xFF0C1124) else Color.White
                val txt = measurer.measure("1", type.numHero.copy(color = onCoin.copy(alpha = colorK), fontSize = (r / 2.6f).toSp()))
                val hx = center.x + side * (gap + r * 0.45f)
                drawText(txt, topLeft = Offset(hx - txt.size.width / 2f, center.y - txt.size.height / 2f))
                val lab = measurer.measure(label, type.label.copy(color = (if (side < 0) c.yes else c.no).copy(alpha = colorK), fontSize = 16.sp))
                drawText(lab, topLeft = Offset(hx - lab.size.width / 2f, center.y + rr + 14.dp.toPx()))
            }
        }
    }
}
