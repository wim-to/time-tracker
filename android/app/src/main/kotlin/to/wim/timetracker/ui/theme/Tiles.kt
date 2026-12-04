package to.wim.timetracker.ui.theme

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp

// Design kit for this app: the grouped look. Content sits on tiles in surfaceContainer over the
// lighter surface of the page. Tiles that belong together form a group: large outer corners,
// small inner corners and a thin gap that shows the page between them.

object TileDefaults {
    /** Corners on the outside of a group. */
    val OuterCorner = 20.dp

    /** Corners between two tiles of the same group. */
    val InnerCorner = 4.dp

    /** The gap between two tiles of the same group. */
    val Gap = 2.dp

    /** The space between a group and the edge of the screen. */
    val Margin = 16.dp

    val GroupShape: Shape = RoundedCornerShape(OuterCorner)
    val TileShape: Shape = RoundedCornerShape(InnerCorner)

    /** The colour of a tile. */
    val color: Color
        @Composable get() = MaterialTheme.colorScheme.surfaceContainer

    /** The shape of a tile that is not inside a [TileGroup], such as a row of a lazy list. */
    fun shape(position: TilePosition): Shape {
        val top = if (position.roundTop) OuterCorner else InnerCorner
        val bottom = if (position.roundBottom) OuterCorner else InnerCorner
        return RoundedCornerShape(topStart = top, topEnd = top, bottomStart = bottom, bottomEnd = bottom)
    }
}

/**
 * A group of tiles. Every direct child is one tile ([Tile], [TileItem] or a settings row); the
 * group rounds its outer corners, so rows that come and go need no shape of their own.
 */
@Composable
fun TileGroup(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = TileDefaults.Margin)
                .clip(TileDefaults.GroupShape),
        verticalArrangement = Arrangement.spacedBy(TileDefaults.Gap),
        content = content,
    )
}

/** One tile with free content. Inside a [TileGroup] keep the default [shape]. */
@Composable
fun Tile(
    modifier: Modifier = Modifier,
    shape: Shape = TileDefaults.TileShape,
    color: Color = TileDefaults.color,
    content: @Composable () -> Unit,
) {
    Surface(modifier = modifier.fillMaxWidth(), shape = shape, color = color, content = content)
}

/**
 * A tile that is a list row: a title, an optional summary, and optional content before and
 * after. [modifier] goes on the row inside the tile, so a click or toggle ripples within its shape.
 */
@Composable
fun TileItem(
    title: String,
    modifier: Modifier = Modifier,
    summary: String? = null,
    enabled: Boolean = true,
    shape: Shape = TileDefaults.TileShape,
    color: Color = TileDefaults.color,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    Tile(shape = shape, color = color) {
        TileRow(title, modifier, summary, enabled, leading, trailing)
    }
}

/** The row inside a tile, for a [Tile] that holds more than one thing. */
@Composable
fun TileRow(
    title: String,
    modifier: Modifier = Modifier,
    summary: String? = null,
    enabled: Boolean = true,
    leading: (@Composable () -> Unit)? = null,
    trailing: (@Composable () -> Unit)? = null,
) {
    val alpha = if (enabled) 1f else DisabledAlpha
    ListItem(
        headlineContent = { Text(title, style = MaterialTheme.typography.titleMedium, modifier = Modifier.alpha(alpha)) },
        supportingContent = summary?.let { { Text(it, modifier = Modifier.alpha(alpha)) } },
        leadingContent = leading,
        trailingContent = trailing,
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = modifier,
    )
}

private const val DisabledAlpha = 0.38f
