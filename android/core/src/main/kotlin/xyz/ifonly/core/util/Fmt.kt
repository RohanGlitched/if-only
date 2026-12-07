package xyz.ifonly.core.util

import xyz.ifonly.core.model.Asset
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToLong

/** Number formatting for the screens. Amounts are 6dp fixed point. */
object Fmt {
    private val L = Locale.US

    fun usd(v: Long, cents: Boolean = true): String {
        val d = v / 1e6
        val s = if (cents) String.format(L, "%,.2f", abs(d)) else String.format(L, "%,.0f", abs(d))
        return (if (v < 0) "−$" else "$") + s
    }

    fun usd(v: Double, cents: Boolean = true): String = usd((v * 1e6).roundToLong(), cents)

    /** "+$12.30" / "−$4.10". */
    fun signedUsd(v: Long): String = (if (v > 0) "+" else if (v < 0) "−" else "") + usd(abs(v))

    /** Short dollar amounts: $1.2k, $3.4M. */
    fun compactUsd(v: Long): String {
        val d = abs(v / 1e6)
        val s = when {
            d >= 1e9 -> String.format(L, "%.1fB", d / 1e9)
            d >= 1e6 -> String.format(L, "%.1fM", d / 1e6)
            d >= 1e4 -> String.format(L, "%.0fk", d / 1e3)
            d >= 1e3 -> String.format(L, "%.1fk", d / 1e3)
            else -> String.format(L, "%.0f", d)
        }
        return (if (v < 0) "−$" else "$") + s
    }

    fun price(v: Long, a: Asset): String = price(v / 1e6, a)

    fun price(v: Double, a: Asset): String = "$" + String.format(L, "%,.${a.decimals}f", v)

    fun size(v: Long, a: Asset): String {
        val d = abs(v) / 1e6
        val digits = when (a) { Asset.BTC -> 4; Asset.ETH -> 3; Asset.SOL -> 2 }
        return String.format(L, "%,.${digits}f %s", d, a.symbol)
    }

    fun pct(fraction: Double, digits: Int = 1, signed: Boolean = false): String {
        val s = String.format(L, "%.${digits}f%%", abs(fraction * 100))
        return when {
            !signed -> (if (fraction < 0) "−" else "") + s
            fraction > 0 -> "+$s"
            fraction < 0 -> "−$s"
            else -> s
        }
    }

    /** Probability as whole percent: "62%". Keeps 1% and 99% at the ends. */
    fun prob(p: Double): String = String.format(L, "%.0f%%", (p * 100).coerceIn(0.0, 100.0))

    fun lev(x: Double) = if (x == x.toLong().toDouble()) "${x.toLong()}x" else String.format(L, "%.1fx", x)

    /** "2d 4h", "3h 12m", "4m 05s", or "now". */
    fun countdown(seconds: Long): String {
        if (seconds <= 0) return "now"
        val d = seconds / 86_400
        val h = (seconds % 86_400) / 3600
        val m = (seconds % 3600) / 60
        val s = seconds % 60
        return when {
            d > 0 -> "${d}d ${h}h"
            h > 0 -> "${h}h ${m}m"
            else -> String.format(L, "%dm %02ds", m, s)
        }
    }

    /** Parses "12.5" or "1,000" into 6dp; null if not a number. */
    fun parseUsd(text: String): Long? {
        val t = text.replace(",", "").replace("$", "").trim()
        if (t.isEmpty()) return null
        return t.toBigDecimalOrNull()?.movePointRight(6)?.toLong()?.takeIf { it >= 0 }
    }
}
