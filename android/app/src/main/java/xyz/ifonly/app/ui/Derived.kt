package xyz.ifonly.app.ui

import xyz.ifonly.app.ui.components.ForkData
import xyz.ifonly.core.model.Event
import xyz.ifonly.core.model.EventKind
import xyz.ifonly.core.model.Snapshot
import xyz.ifonly.core.model.World
import xyz.ifonly.core.util.Fmt
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

object Links {
    const val WEB = "https://ifonlymarkets.xyz"
    fun tx(sig: String) = "https://explorer.solana.com/tx/$sig?cluster=devnet"
    fun address(a: String) = "https://explorer.solana.com/address/$a?cluster=devnet"
}

fun forkData(s: Snapshot, e: Event, marketIdx: Int = 0): ForkData? {
    val mk = e.markets.getOrNull(marketIdx) ?: return null
    val oracle = s.oracles[mk.asset] ?: return null
    val spot = oracle.price
    val acct = s.accounts[e.id]
    val positions = World.entries.mapNotNull { w ->
        val p = acct?.positions(w)?.getOrNull(marketIdx) ?: return@mapNotNull null
        if (!p.isOpen) null else w to (p.size / 1e6 to p.entry / 1e6)
    }.toMap()
    return ForkData(
        asset = mk.asset,
        history = oracle.history,
        spot = spot / 1e6,
        cYes = mk.mark(spot, World.Yes) / 1e6,
        cNo = mk.mark(spot, World.No) / 1e6,
        p = e.pAmm(s.now),
        now = s.now,
        resolveTs = if (e.resolveTs > s.now) e.resolveTs else s.now + 1,
        outcome = e.outcome,
        positions = positions,
    )
}

private val whenFmt = DateTimeFormatter.ofPattern("MMM d, HH:mm")
fun whenText(ts: Long): String = Instant.ofEpochSecond(ts).atZone(ZoneId.systemDefault()).format(whenFmt)

/** "Resolves in 2d 4h", "Trading closed", "YES happened". */
fun statusText(e: Event, now: Long): String = when {
    e.outcome != null -> "${e.outcome!!.label} happened"
    now >= e.closeTs -> "Trading closed, resolves in ${Fmt.countdown(e.resolveTs - now)}"
    else -> "Resolves in ${Fmt.countdown(e.resolveTs - now)}"
}

/** Plain-words rule for how the event resolves. */
fun ruleText(e: Event): String = when (e.kind) {
    EventKind.Oracle -> {
        val a = e.condAsset?.symbol ?: "the asset"
        val cmp = if (e.condCmp == 0) "at or above" else "below"
        "YES if $a is $cmp ${Fmt.price(e.condThreshold, e.condAsset ?: xyz.ifonly.core.model.Asset.SOL)} on the Pyth oracle at ${whenText(e.resolveTs)}. Anyone can trigger the resolution."
    }
    EventKind.Manual -> "Resolved by the event's named resolver from ${e.sourceUrl.ifBlank { "the stated source" }}, after ${whenText(e.resolveTs)}."
    EventKind.Reality -> "Reality never resolves: these are plain perps."
}

/** One-hour change of an asset from its oracle history. */
fun change(s: Snapshot, a: xyz.ifonly.core.model.Asset): Double? {
    val o = s.oracles[a] ?: return null
    val first = o.history.firstOrNull() ?: return null
    return (o.price - first.price).toDouble() / first.price
}
