package xyz.ifonly.app.ui.theme

import android.annotation.SuppressLint
import android.content.Context
import android.provider.Settings
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.googlefonts.Font as GoogleFontFont
import androidx.compose.ui.text.googlefonts.GoogleFont
import xyz.ifonly.app.R
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import xyz.ifonly.core.model.World

/** DESIGN.md colour tokens. */
@Immutable
data class IfColors(
    val bg: Color,
    val surface: Color,
    val raised: Color,
    val line: Color,
    val ink: Color,
    val ink2: Color,
    val yes: Color,
    val no: Color,
    val up: Color,
    val down: Color,
    val dark: Boolean,
) {
    fun world(w: World) = if (w == World.Yes) yes else no
    /** World tint behind panels: 10–16% alpha only, never a gradient wash. */
    fun tint(w: World, alpha: Float = 0.12f) = world(w).copy(alpha = alpha)
    fun pnl(v: Long) = when { v > 0 -> up; v < 0 -> down; else -> ink2 }
}

val DarkColors = IfColors(
    bg = Color(0xFF0C1124), surface = Color(0xFF141A33), raised = Color(0xFF1B2242), line = Color(0xFF28304F),
    ink = Color(0xFFE9ECF7), ink2 = Color(0xFF9AA3C4), yes = Color(0xFF6B8CFF), no = Color(0xFFF4B740),
    up = Color(0xFF34C98E), down = Color(0xFFF2555A), dark = true,
)

val LightColors = IfColors(
    bg = Color(0xFFF4F6FB), surface = Color(0xFFFFFFFF), raised = Color(0xFFEEF1F8), line = Color(0xFFDCE1EE),
    ink = Color(0xFF0E1330), ink2 = Color(0xFF556080), yes = Color(0xFF3355E0), no = Color(0xFFB57A06),
    up = Color(0xFF12875A), down = Color(0xFFC9323A), dark = false,
)

val LocalIfColors = staticCompositionLocalOf { DarkColors }
val LocalReducedMotion = staticCompositionLocalOf { false }
val LocalType = staticCompositionLocalOf { IfType(FontFamily.SansSerif, FontFamily.SansSerif, FontFamily.Monospace) }

object If {
    val colors: IfColors @Composable get() = LocalIfColors.current
    val type: IfType @Composable get() = LocalType.current
    val reducedMotion: Boolean @Composable get() = LocalReducedMotion.current
}

/**
 * Mona Sans is the one family (display at width 125, semibold). The variable font is picked up from
 * res/font/mona_sans.ttf when it is present (OFL, github.com/github/mona-sans); otherwise the system sans
 * stands in. JetBrains Mono (res/font/jetbrains_mono.ttf) is used only for addresses and hashes.
 */
@Immutable
data class IfType(val display: FontFamily, val ui: FontFamily, val mono: FontFamily) {
    private val tnum = "tnum"

    // Scale 1.25: 12 / 14 / 16 / 20 / 25 / 31 / 39.
    val hero = TextStyle(fontFamily = display, fontWeight = FontWeight.SemiBold, fontSize = 31.sp, lineHeight = 36.sp, letterSpacing = (-0.01).em)
    val h1 = TextStyle(fontFamily = display, fontWeight = FontWeight.SemiBold, fontSize = 25.sp, lineHeight = 29.sp, letterSpacing = (-0.01).em)
    val h2 = TextStyle(fontFamily = display, fontWeight = FontWeight.SemiBold, fontSize = 20.sp, lineHeight = 24.sp, letterSpacing = (-0.01).em)
    val title = TextStyle(fontFamily = ui, fontWeight = FontWeight.Medium, fontSize = 16.sp, lineHeight = 22.sp)
    val body = TextStyle(fontFamily = ui, fontWeight = FontWeight.Normal, fontSize = 14.sp, lineHeight = 21.sp)
    val bodyStrong = body.copy(fontWeight = FontWeight.Medium)
    val small = TextStyle(fontFamily = ui, fontWeight = FontWeight.Normal, fontSize = 12.sp, lineHeight = 16.sp)
    val smallStrong = small.copy(fontWeight = FontWeight.Medium)
    val label = TextStyle(fontFamily = ui, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 18.sp)

    // Numbers are always tabular.
    val numHero = TextStyle(fontFamily = display, fontWeight = FontWeight.SemiBold, fontSize = 39.sp, lineHeight = 44.sp, fontFeatureSettings = tnum, letterSpacing = (-0.02).em)
    val numLarge = TextStyle(fontFamily = display, fontWeight = FontWeight.SemiBold, fontSize = 25.sp, lineHeight = 30.sp, fontFeatureSettings = tnum)
    val num = TextStyle(fontFamily = ui, fontWeight = FontWeight.Medium, fontSize = 16.sp, lineHeight = 20.sp, fontFeatureSettings = tnum)
    val numSmall = TextStyle(fontFamily = ui, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 18.sp, fontFeatureSettings = tnum)
    val numTiny = TextStyle(fontFamily = ui, fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 16.sp, fontFeatureSettings = tnum)
    val code = TextStyle(fontFamily = mono, fontWeight = FontWeight.Normal, fontSize = 13.sp, lineHeight = 18.sp)
}

private val gmsFonts = GoogleFont.Provider(
    providerAuthority = "com.google.android.gms.fonts",
    providerPackage = "com.google.android.gms",
    certificates = R.array.com_google_android_gms_fonts_certs,
)

/**
 * Mona Sans. A bundled variable font (res/font/mona_sans.ttf) wins if present, since it carries the
 * width axis for the Expanded display cut; otherwise Mona Sans comes from Google Fonts at runtime, and
 * the system sans shows until it arrives (or if Play services is missing).
 */
@OptIn(ExperimentalTextApi::class)
@SuppressLint("DiscouragedApi")
private fun loadType(context: Context): IfType {
    val res = context.resources
    val mona = res.getIdentifier("mona_sans", "font", context.packageName)
    val mono = res.getIdentifier("jetbrains_mono", "font", context.packageName)
    val ui: FontFamily
    val display: FontFamily
    if (mona != 0) {
        ui = FontFamily(listOf(400, 500, 600).map { w ->
            Font(mona, FontWeight(w), variationSettings = FontVariation.Settings(FontVariation.weight(w), FontVariation.width(100f)))
        })
        display = FontFamily(Font(mona, FontWeight.SemiBold, variationSettings = FontVariation.Settings(FontVariation.weight(600), FontVariation.width(125f))))
    } else {
        val g = GoogleFont("Mona Sans")
        ui = FontFamily(
            GoogleFontFont(g, gmsFonts, FontWeight.Normal),
            GoogleFontFont(g, gmsFonts, FontWeight.Medium),
            GoogleFontFont(g, gmsFonts, FontWeight.SemiBold),
        )
        display = FontFamily(GoogleFontFont(g, gmsFonts, FontWeight.SemiBold))
    }
    val monoFamily = if (mono != 0) FontFamily(Font(mono))
    else FontFamily(GoogleFontFont(GoogleFont("JetBrains Mono"), gmsFonts, FontWeight.Normal))
    return IfType(display, ui, monoFamily)
}

fun reducedMotion(context: Context): Boolean =
    Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

enum class ThemeMode { System, Light, Dark }

@Composable
fun IfOnlyTheme(mode: ThemeMode, content: @Composable () -> Unit) {
    val dark = when (mode) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    val c = if (dark) DarkColors else LightColors
    val context = LocalContext.current
    val type = remember { loadType(context) }
    val reduced = remember { reducedMotion(context) }
    val scheme = if (dark) darkColorScheme(
        primary = c.ink, onPrimary = c.bg, background = c.bg, onBackground = c.ink, surface = c.surface, onSurface = c.ink,
        surfaceVariant = c.raised, onSurfaceVariant = c.ink2, outline = c.line, error = c.down,
        surfaceContainer = c.surface, surfaceContainerHigh = c.raised, surfaceContainerHighest = c.raised,
    ) else lightColorScheme(
        primary = c.ink, onPrimary = c.bg, background = c.bg, onBackground = c.ink, surface = c.surface, onSurface = c.ink,
        surfaceVariant = c.raised, onSurfaceVariant = c.ink2, outline = c.line, error = c.down,
        surfaceContainer = c.surface, surfaceContainerHigh = c.raised, surfaceContainerHighest = c.raised,
    )
    CompositionLocalProvider(LocalIfColors provides c, LocalType provides type, LocalReducedMotion provides reduced) {
        MaterialTheme(colorScheme = scheme, content = content)
    }
}
