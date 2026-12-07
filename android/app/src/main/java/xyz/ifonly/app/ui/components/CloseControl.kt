package xyz.ifonly.app.ui.components

import androidx.compose.animation.animateColorAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import xyz.ifonly.app.ui.theme.If
import xyz.ifonly.core.trade.Ticket
import xyz.ifonly.core.util.Fmt

/**
 * What closing pays, then a two-tap Close: the first tap asks "Close for −$0.60?", the second sends.
 * The amount is the exit price with impact, less the taker fee: the same math the ticket uses.
 */
@Composable
fun CloseControl(leg: Ticket.LegView, enabled: Boolean, onClose: () -> Unit) {
    val c = If.colors
    val haptic = LocalHapticFeedback.current
    var armed by remember(leg.marketIdx, leg.world, leg.size) { mutableStateOf(false) }
    LaunchedEffect(armed) { if (armed) { delay(4_000); armed = false } }
    val bg by animateColorAsState(if (armed) c.down.copy(alpha = 0.16f) else c.raised, label = "close")
    Column(horizontalAlignment = Alignment.End) {
        Text("If you close now", style = If.type.small, color = c.ink2)
        Ticker("${Fmt.signedUsd(leg.closeNet)} net", If.type.numSmall, c.pnl(leg.closeNet))
        Text("Mark P&L ${Fmt.signedUsd(leg.markPnl)}", style = If.type.numTiny, color = c.ink2)
        if (enabled) {
            Text(
                if (armed) "Close for ${Fmt.signedUsd(leg.closeNet)}?" else "Close",
                style = If.type.label, color = if (armed) c.down else c.ink,
                modifier = Modifier.padding(top = 6.dp).clip(RoundedCornerShape(8.dp)).background(bg)
                    .clickable {
                        if (armed) { armed = false; haptic.performHapticFeedback(HapticFeedbackType.Confirm); onClose() }
                        else { armed = true; haptic.performHapticFeedback(HapticFeedbackType.SegmentTick) }
                    }
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            )
        }
    }
}
