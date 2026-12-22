package to.wim.timetracker.viewmodel

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.OffsetDateTime
import java.time.ZoneId

class ClockTimesTest {
    private val brussels = ZoneId.of("Europe/Brussels")

    private fun ms(iso: String) = OffsetDateTime.parse(iso).toInstant().toEpochMilli()

    @Test
    fun `a time is shown on the phone's clock, whatever offset it was written with`() {
        val time = ClockTimes.local("2026-07-01T23:30:00+00:00", brussels)!!
        assertEquals("2026-07-02T01:30", time.toLocalDateTime().toString())
        assertNull(ClockTimes.local("2026-07-01", brussels))
    }

    @Test
    fun `a picked time is on the phone's day of the entry`() {
        val picked = ClockTimes.onDayOf("2026-07-01T23:30:00+00:00", 9, 15, brussels)!!
        assertEquals("2026-07-02T09:15:00+02:00", ClockTimes.iso(picked))
    }

    @Test
    fun `a day later is the same time of day, also when the clock changes in between`() {
        assertEquals(ms("2026-10-25T09:00:00+01:00"), ClockTimes.plusDays(ms("2026-10-24T09:00:00+02:00"), 1, brussels))
        assertEquals(ms("2026-10-24T09:00:00+02:00"), ClockTimes.plusDays(ms("2026-10-25T09:00:00+01:00"), -1, brussels))
    }

    @Test
    fun `a start changed around midnight goes to the day nearby`() {
        fun nearest(start: String, hour: Int, minute: Int) = ClockTimes.iso(ClockTimes.nearest(start, hour, minute, brussels)!!)
        assertEquals("2026-12-05T00:10:00+01:00", nearest("2026-12-04T23:50:00+01:00", 0, 10))
        assertEquals("2026-12-04T23:50:00+01:00", nearest("2026-12-05T00:10:00+01:00", 23, 50))
        assertEquals("2026-12-04T08:30:00+01:00", nearest("2026-12-04T09:00:00+01:00", 8, 30))
        // Not nearby on any day: the same day, as before.
        assertEquals("2026-12-04T21:30:00+01:00", nearest("2026-12-04T09:00:00+01:00", 21, 30))
        assertNull(ClockTimes.nearest("2026-12-04", 9, 0, brussels))
    }
}
