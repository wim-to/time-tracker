package to.wim.timetracker.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp

// Design kit for this app.
// Components keep Material 3's own shape scale (MaterialTheme.shapes); these are the app-level
// containers the scale has no role for.

object AppShapes {
    /** Cards, banners and other full-width containers: the outer corner of a group of tiles. */
    val Group: Shape = RoundedCornerShape(20.dp)

    /** Rows and cards inside a list. */
    val Item: Shape = RoundedCornerShape(20.dp)
}
