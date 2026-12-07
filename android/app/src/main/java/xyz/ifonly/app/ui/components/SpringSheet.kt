package xyz.ifonly.app.ui.components

import androidx.activity.compose.PredictiveBackHandler
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import xyz.ifonly.app.ui.theme.If

private val SheetShape = RoundedCornerShape(topStart = 20.dp, topEnd = 20.dp)

/**
 * A bottom sheet on spring physics: it overshoots a touch on the way in, follows the finger when dragged,
 * and follows the predictive back gesture before it leaves. Content scrolls if it runs long.
 */
@Composable
fun SpringSheet(visible: Boolean, onDismiss: () -> Unit, tint: Color? = null, content: @Composable ColumnScope.() -> Unit) {
    val c = If.colors
    val reduced = If.reducedMotion
    val scope = rememberCoroutineScope()
    var height by remember { mutableFloatStateOf(2000f) }
    val offset = remember { Animatable(2000f) }
    var shown by remember { mutableStateOf(false) }

    LaunchedEffect(visible) {
        if (visible) {
            shown = true
            offset.snapTo(height)
            if (reduced) offset.snapTo(0f) else offset.animateTo(0f, spring(dampingRatio = 0.78f, stiffness = 380f))
        } else if (shown) {
            if (reduced) offset.snapTo(height) else offset.animateTo(height, tween(220))
            shown = false
        }
    }
    if (!shown && !visible) return

    fun dismiss() = scope.launch {
        offset.animateTo(height, spring(dampingRatio = 1f, stiffness = 600f))
        onDismiss()
    }

    PredictiveBackHandler(enabled = visible) { progress ->
        try {
            progress.collect { e -> offset.snapTo(height * 0.35f * e.progress) }
            dismiss()
        } catch (e: CancellationException) {
            offset.animateTo(0f, spring(dampingRatio = 0.7f, stiffness = 500f))
            throw e
        }
    }

    val scrim = (1f - offset.value / height.coerceAtLeast(1f)).coerceIn(0f, 1f) * 0.55f
    Box(Modifier.fillMaxSize()) {
        Box(
            Modifier.fillMaxSize().background(Color.Black.copy(alpha = scrim))
                .clickable(remember { MutableInteractionSource() }, null) { dismiss() },
        )
        Column(
            Modifier
                .align(Alignment.BottomCenter)
                .statusBarsPadding()
                .padding(top = 24.dp)
                .fillMaxWidth()
                .onSizeChanged { height = it.height.toFloat() }
                .graphicsLayer { translationY = offset.value.coerceAtLeast(-24f) }
                .clip(SheetShape)
                .background(c.surface)
                .then(if (tint != null) Modifier.background(tint) else Modifier)
                .border(1.dp, c.line, SheetShape)
                .clickable(remember { MutableInteractionSource() }, null) {}
                .navigationBarsPadding()
                .imePadding(),
        ) {
            // Grab handle: drag down to dismiss.
            Box(
                Modifier.fillMaxWidth().height(28.dp).draggable(
                    rememberDraggableState { d -> scope.launch { offset.snapTo((offset.value + d).coerceAtLeast(-24f)) } },
                    Orientation.Vertical,
                    onDragStopped = { v ->
                        if (offset.value > height * 0.25f || v > 1800f) dismiss()
                        else offset.animateTo(0f, spring(dampingRatio = 0.6f, stiffness = 500f), initialVelocity = v)
                    },
                ),
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(width = 36.dp, height = 4.dp).clip(RoundedCornerShape(2.dp)).background(c.line))
            }
            Column(
                Modifier.heightIn(max = 760.dp).verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
                content = content,
            )
        }
    }
}
