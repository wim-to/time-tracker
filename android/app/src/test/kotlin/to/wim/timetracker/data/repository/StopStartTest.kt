package to.wim.timetracker.data.repository

import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.OffsetDateTime

class StopStartTest {
    private fun ms(iso: String) = OffsetDateTime.parse(iso).toInstant().toEpochMilli()

    private val local = ms("2026-12-04T09:07:40.000+01:00")

    @Test
    fun `a start changed in Notion or on another device is the one a stop writes`() {
        assertEquals(
            ms("2026-12-04T08:30:00.000+01:00"),
            StopStart.resolve(local, "2026-12-04T08:30:00.000+01:00"),
        )
        // The same moment written in another time zone is still that moment.
        assertEquals(
            ms("2026-12-04T08:30:00.000+01:00"),
            StopStart.resolve(local, "2026-12-04T07:30:00.000Z"),
        )
    }

    @Test
    fun `an unchanged start keeps the local one, seconds included`() {
        assertEquals(local, StopStart.resolve(local, "2026-12-04T09:07:00.000+01:00"))
    }

    @Test
    fun `a start Notion cannot give keeps the local one`() {
        assertEquals(local, StopStart.resolve(local, null))
        assertEquals(local, StopStart.resolve(local, ""))
        assertEquals(local, StopStart.resolve(local, "not a date"))
        // A date without a time can't be a timer's start.
        assertEquals(local, StopStart.resolve(local, "2026-12-04"))
    }
}
