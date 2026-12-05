package to.wim.timetracker.ui.theme

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ButtonGroupDefaults
import androidx.compose.material3.ExperimentalMaterial3ExpressiveApi
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonDefaults
import androidx.compose.material3.ToggleButtonShapes
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/**
 * One choice out of two to four, as Material 3 Expressive's connected button group (2026-12-05,
 * owner's choice for all Android apps): separate buttons with a small gap, the chosen one a full
 * pill with a check, the others on a tonal fill so they read as buttons on a tile. It replaces the older segmented button. Tapping the chosen one again keeps it:
 * there is always one choice.
 *
 * [icon] gives an option its own icon; without one, the chosen option shows the check.
 * [iconOnly] shows only the icons, with the labels for screen readers. [fill] spreads the buttons
 * over the full width; without it they take only the room they need.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
fun <T> ConnectedChoice(
    options: List<T>,
    selected: T,
    onSelect: (T) -> Unit,
    label: @Composable (T) -> String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: (@Composable (T) -> Painter)? = null,
    iconOnly: Boolean = false,
    fill: Boolean = true,
    labelStyle: @Composable (T) -> TextStyle = { MaterialTheme.typography.labelLarge },
) {
    BoxWithConstraints((if (fill) modifier.fillMaxWidth() else modifier)) {
        // In a narrow place (a popup, or large text) a share of the width can't hold the check, a word
        // and Material's 24dp padding, so words broke mid-word ("Syst-em"). There the buttons get less
        // padding and the chosen one shows only its fill, no check.
        val gaps = ButtonGroupDefaults.ConnectedSpaceBetween * (options.size - 1)
        val narrow = fill && (maxWidth - gaps) / options.size < NarrowButtonWidth * LocalDensity.current.fontScale
        Row(
            Modifier.fillMaxWidth().selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(ButtonGroupDefaults.ConnectedSpaceBetween),
        ) {
            options.forEachIndexed { index, option ->
                val chosen = option == selected
                val text = label(option)
                ToggleButton(
                    checked = chosen,
                    onCheckedChange = { if (!chosen) onSelect(option) },
                    modifier =
                        (if (fill) Modifier.weight(1f) else Modifier)
                            .then(if (iconOnly) Modifier.semantics { contentDescription = text } else Modifier),
                    enabled = enabled,
                    colors = connectedChoiceColors(),
                    shapes = connectedShapes(index, options.size),
                    contentPadding = if (narrow) PaddingValues(horizontal = 8.dp) else ButtonDefaults.contentPaddingFor(ButtonDefaults.MinHeight),
                ) {
                    val painter = icon?.invoke(option) ?: if (chosen && !iconOnly && !narrow) rememberVectorPainter(Icons.Rounded.Check) else null
                    if (painter != null) {
                        Icon(painter, contentDescription = null, modifier = Modifier.size(ToggleButtonDefaults.IconSize))
                        if (!iconOnly) Spacer(Modifier.size(ToggleButtonDefaults.IconSpacing))
                    }
                    if (!iconOnly) {
                        // Two lines rather than a cut-off word when the text is large.
                        Text(text, style = labelStyle(option), maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                    }
                }
            }
        }
    }
}

/** Below this width per button (at normal text size) the check and full padding no longer fit beside a word. */
private val NarrowButtonWidth = 112.dp

/** The outer ends round, the inner ends small, as the connected group's shapes do. */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun connectedShapes(
    index: Int,
    count: Int,
): ToggleButtonShapes =
    when (index) {
        0 -> ButtonGroupDefaults.connectedLeadingButtonShapes()
        count - 1 -> ButtonGroupDefaults.connectedTrailingButtonShapes()
        else -> ButtonGroupDefaults.connectedMiddleButtonShapes()
    }

/**
 * The unchosen buttons get the tonal secondary container. Material's default for them is
 * surfaceContainer, the same tone as the settings tiles, so on a tile they looked like plain text.
 */
@OptIn(ExperimentalMaterial3ExpressiveApi::class)
@Composable
private fun connectedChoiceColors() =
    ToggleButtonDefaults.colors(
        containerColor = MaterialTheme.colorScheme.secondaryContainer,
        contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
    )
