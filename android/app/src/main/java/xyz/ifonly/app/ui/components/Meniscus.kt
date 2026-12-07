package xyz.ifonly.app.ui.components

import android.graphics.RuntimeShader
import android.os.Build
import androidx.annotation.RequiresApi
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ShaderBrush
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.dp
import xyz.ifonly.app.ui.theme.IfColors
import xyz.ifonly.core.model.World

/**
 * "The Meniscus": the seam between the worlds as a line of liquid light. Each world is lit from its own edge,
 * brighter the likelier it is (and brighter still when selected); the seam ripples slowly and glows in the
 * colours of both worlds. AGSL on Android 13+, gradients below that.
 */
private const val MENISCUS_AGSL = """
uniform float2 size;
uniform float seam;     // seam x in px
uniform float p;        // P(YES)
uniform float t;        // seconds
uniform float sel;      // 0 = YES selected, 1 = NO selected
uniform half4 yes;
uniform half4 no;
uniform half4 ink;

half4 main(float2 fc) {
    float2 uv = fc / size;
    // Slow ripple along the seam, larger in the middle of the panel.
    float env = sin(3.14159 * uv.y);
    float wave = (2.2 * sin(uv.y * 7.0 + t * 1.3) + 1.2 * sin(uv.y * 17.0 - t * 2.1)) * env;
    float sx = seam + wave;
    float d = fc.x - sx;

    // Ambient light from each world's own edge, sized by its probability.
    float yesW = max(sx, 1.0);
    float noW = max(size.x - sx, 1.0);
    float ly = (d < 0.0) ? pow(1.0 - fc.x / yesW, 1.6) : 0.0;
    float ln = (d > 0.0) ? pow(1.0 - (size.x - fc.x) / noW, 1.6) : 0.0;
    float vy = 0.55 + 0.45 * env;
    float ay = ly * (0.08 + 0.20 * p) * (sel < 0.5 ? 1.4 : 0.6) * vy;
    float an = ln * (0.08 + 0.20 * (1.0 - p)) * (sel > 0.5 ? 1.4 : 0.6) * vy;

    // The seam: a crisp ink core and a coloured glow, azure on its YES side, amber on its NO side.
    float core = exp(-(d * d) / 1.6);
    float glow = exp(-abs(d) / 9.0) * 0.45;
    half3 side = (d < 0.0) ? yes.rgb : no.rgb;

    half3 col = yes.rgb * ay + no.rgb * an + side * glow + ink.rgb * core * 0.9;
    float a = clamp(ay + an + glow + core * 0.9, 0.0, 1.0);
    return half4(col, a);
}
"""

@RequiresApi(33)
private class MeniscusShader {
    val shader = RuntimeShader(MENISCUS_AGSL)
}

private var cached: Any? = null

/** Draws the two lit worlds and the liquid seam into the current DrawScope. */
fun DrawScope.drawMeniscus(c: IfColors, seamX: Float, p: Float, timeSec: Float, selected: World, fallbackOnly: Boolean = false) {
    if (!fallbackOnly && Build.VERSION.SDK_INT >= 33) {
        val ok = runCatching { drawShader(c, seamX, p, timeSec, selected) }.isSuccess
        if (ok) return
    }
    drawFallback(c, seamX, p, selected)
}

@RequiresApi(33)
private fun DrawScope.drawShader(c: IfColors, seamX: Float, p: Float, timeSec: Float, selected: World) {
    val m = (cached as? MeniscusShader) ?: MeniscusShader().also { cached = it }
    val s = m.shader
    s.setFloatUniform("size", size.width, size.height)
    s.setFloatUniform("seam", seamX)
    s.setFloatUniform("p", p)
    s.setFloatUniform("t", timeSec)
    s.setFloatUniform("sel", if (selected == World.Yes) 0f else 1f)
    s.setColorUniform("yes", c.yes.toArgb())
    s.setColorUniform("no", c.no.toArgb())
    s.setColorUniform("ink", c.ink.toArgb())
    drawRect(ShaderBrush(s))
}

/** Gradient fallback: the same lights and a glowing line, without the ripple. */
private fun DrawScope.drawFallback(c: IfColors, x: Float, p: Float, selected: World) {
    val ya = (0.08f + 0.20f * p) * if (selected == World.Yes) 1.4f else 0.6f
    val na = (0.08f + 0.20f * (1 - p)) * if (selected == World.No) 1.4f else 0.6f
    drawRect(Brush.horizontalGradient(listOf(c.yes.copy(alpha = ya), Color.Transparent), startX = 0f, endX = x), size = Size(x, size.height))
    drawRect(
        Brush.horizontalGradient(listOf(Color.Transparent, c.no.copy(alpha = na)), startX = x, endX = size.width),
        topLeft = Offset(x, 0f), size = Size(size.width - x, size.height),
    )
    val g = 9.dp.toPx()
    drawRect(Brush.horizontalGradient(listOf(Color.Transparent, c.yes.copy(alpha = 0.35f)), startX = x - g, endX = x), topLeft = Offset(x - g, 0f), size = Size(g, size.height))
    drawRect(Brush.horizontalGradient(listOf(c.no.copy(alpha = 0.35f), Color.Transparent), startX = x, endX = x + g), topLeft = Offset(x, 0f), size = Size(g, size.height))
    drawLine(c.ink.copy(alpha = 0.85f), Offset(x, 0f), Offset(x, size.height), 1.5.dp.toPx())
}
