package to.wim.timetracker.viewmodel

import java.time.Duration
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

/**
 * Times of day as the user reads and picks them: always in the phone's own time zone, whatever
 * offset Notion wrote the entry with, and by calendar day, so a day is not always 24 hours.
 */
object ClockTimes {
    /** The moment [iso] on this phone's clock, or null when it isn't a date with a time. */
    fun local(iso: String, zone: ZoneId = ZoneId.systemDefault()): ZonedDateTime? =
        runCatching { OffsetDateTime.parse(iso).atZoneSameInstant(zone) }.getOrNull()

    fun iso(time: ZonedDateTime): String = DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(time)

    /** [hour]:[minute] on the day of [referenceIso], as this phone's calendar has that day. */
    fun onDayOf(referenceIso: String, hour: Int, minute: Int, zone: ZoneId = ZoneId.systemDefault()): ZonedDateTime? =
        local(referenceIso, zone)?.toLocalDate()?.atTime(hour, minute)?.atZone(zone)

    /**
     * [hour]:[minute] for changing the start [startIso]: on the same day, unless the day before or
     * after brings it within six hours. Of a timer started at 23:50, 00:10 is twenty minutes later,
     * not almost a day earlier. Same rule as the Windows app (`nearestTime` in `format.js`).
     */
    fun nearest(startIso: String, hour: Int, minute: Int, zone: ZoneId = ZoneId.systemDefault()): ZonedDateTime? {
        val start = local(startIso, zone) ?: return null
        val sameDay = onDayOf(startIso, hour, minute, zone) ?: return null
        fun near(time: ZonedDateTime) = Duration.between(start, time).abs() <= NEAR
        if (near(sameDay)) return sameDay
        return listOf(sameDay.minusDays(1), sameDay.plusDays(1)).firstOrNull(::near) ?: sameDay
    }

    private val NEAR: Duration = Duration.ofHours(6)

    /** The same time of day [days] later (or earlier, when negative). */
    fun plusDays(ms: Long, days: Long, zone: ZoneId = ZoneId.systemDefault()): Long =
        Instant.ofEpochMilli(ms).atZone(zone).plusDays(days).toInstant().toEpochMilli()
}
