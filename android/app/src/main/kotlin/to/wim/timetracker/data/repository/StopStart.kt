package to.wim.timetracker.data.repository

import to.wim.timetracker.data.api.EntryState
import java.time.OffsetDateTime

/**
 * The start a stop writes. The running entry's start can be changed on another device or in
 * Notion while this device still holds the old one, so it is read again just before stopping.
 * Same rule as the Windows app (`windows/src/lib/stopStart.js`).
 */
object StopStart {
    private const val MINUTE_MS = 60_000L

    /**
     * Notion's start when it is a time in another minute than [localStartMs], otherwise the
     * local start (Notion keeps no seconds, the local one does). A start Notion could not give,
     * or a date without a time, keeps the local one.
     */
    fun resolve(localStartMs: Long, notionStart: String?): Long {
        val fromNotion = notionStart
            ?.let { runCatching { OffsetDateTime.parse(it).toInstant().toEpochMilli() }.getOrNull() }
            ?: return localStartMs
        val sameMinute = Math.floorDiv(fromNotion, MINUTE_MS) == Math.floorDiv(localStartMs, MINUTE_MS)
        return if (sameMinute) localStartMs else fromNotion
    }

    /** The start and end a stop writes, rounded to [minutes] (0: not at all) and at least that long. */
    fun rounded(startMs: Long, endMs: Long, minutes: Int): Pair<Long, Long> {
        if (minutes <= 0) return startMs to endMs
        val interval = minutes * MINUTE_MS
        fun nearest(ms: Long) = Math.round(ms.toDouble() / interval) * interval
        val start = nearest(startMs)
        return start to maxOf(nearest(endMs), start + interval)
    }

    /**
     * Whether the entry was already stopped on another device or in Notion: it has an end time and
     * no longer the [running] status. Stopping it again would replace that end time with now.
     */
    fun alreadyStopped(entry: EntryState?, running: String): Boolean =
        entry?.end != null && entry.status != running
}
