package to.wim.timetracker.ui.theme

// Design kit for this app. Plain Kotlin, so it is unit tested (TilePositionTest).

/** Where a tile sits in its group. The outer corners of a group are large, the inner ones small. */
enum class TilePosition(val roundTop: Boolean, val roundBottom: Boolean) {
    Single(roundTop = true, roundBottom = true),
    First(roundTop = true, roundBottom = false),
    Middle(roundTop = false, roundBottom = false),
    Last(roundTop = false, roundBottom = true),
}

/** The position of row [index] in a group of [count] rows, for lists that draw their own tiles. */
fun tilePosition(
    index: Int,
    count: Int,
): TilePosition =
    when {
        count <= 1 -> TilePosition.Single
        index <= 0 -> TilePosition.First
        index >= count - 1 -> TilePosition.Last
        else -> TilePosition.Middle
    }
