package to.wim.timetracker.data.repository

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import to.wim.timetracker.data.api.EntryState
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

    @Test
    fun `an entry with an end time that no longer runs was stopped elsewhere`() {
        val end = "2026-12-04T10:00:00.000+01:00"
        assertTrue(StopStart.alreadyStopped(EntryState(null, end, "Done"), "Running"))
        // No status to go by: the end time tells.
        assertTrue(StopStart.alreadyStopped(EntryState(null, end, null), "Running"))
        // An end time on an entry that still runs (set by hand) doesn't stop it.
        assertFalse(StopStart.alreadyStopped(EntryState(null, end, "Running"), "Running"))
        assertFalse(StopStart.alreadyStopped(EntryState(null, null, "Done"), "Running"))
        // It couldn't be read: the stop goes on, and says what is wrong.
        assertFalse(StopStart.alreadyStopped(null, "Running"))
    }

    @Test
    fun `rounding moves both ends to the nearest step and keeps at least one`() {
        val start = ms("2026-12-04T09:07:00.000+01:00")
        assertEquals(start to start + 60_000, StopStart.rounded(start, start + 60_000, 0))
        assertEquals(
            ms("2026-12-04T09:00:00.000+01:00") to ms("2026-12-04T09:15:00.000+01:00"),
            StopStart.rounded(start, start + 60_000, 15),
        )
    }
}
