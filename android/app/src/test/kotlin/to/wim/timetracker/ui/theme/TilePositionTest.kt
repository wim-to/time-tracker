package to.wim.timetracker.ui.theme

import org.junit.Assert.assertEquals
import org.junit.Test

class TilePositionTest {
    @Test
    fun `a single row is rounded on both sides`() {
        assertEquals(TilePosition.Single, tilePosition(0, 1))
        assertEquals(TilePosition.Single, tilePosition(0, 0))
    }

    @Test
    fun `the first and last rows carry the outer corners`() {
        assertEquals(TilePosition.First, tilePosition(0, 3))
        assertEquals(TilePosition.Middle, tilePosition(1, 3))
        assertEquals(TilePosition.Last, tilePosition(2, 3))
    }

    @Test
    fun `two rows have no middle`() {
        assertEquals(TilePosition.First, tilePosition(0, 2))
        assertEquals(TilePosition.Last, tilePosition(1, 2))
    }

    @Test
    fun `only the outer sides are rounded`() {
        assertEquals(true to false, TilePosition.First.roundTop to TilePosition.First.roundBottom)
        assertEquals(false to false, TilePosition.Middle.roundTop to TilePosition.Middle.roundBottom)
        assertEquals(false to true, TilePosition.Last.roundTop to TilePosition.Last.roundBottom)
    }
}
