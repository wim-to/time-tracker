package to.wim.timetracker.data.repository

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import to.wim.timetracker.data.api.EntryState
import to.wim.timetracker.data.models.PropertyMap
import java.time.Instant
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** The Notion calls [EntryWriter] makes. */
interface EntryPages {
    suspend fun state(pageId: String, propertyMap: PropertyMap): EntryState
    suspend fun update(pageId: String, properties: Map<String, Any?>)
    suspend fun stop(pageId: String, startISO: String, endISO: String, propertyMap: PropertyMap)
}

/** The entry a write is for, taken at the tap: what is on screen or in the notification can change while it waits. */
data class EntryToWrite(
    val pageId: String,
    val propertyMap: PropertyMap,
    /** The start this phone holds. */
    val start: String,
    /** The start was changed here and Notion doesn't have it yet. */
    val startUnsaved: Boolean = false,
    val roundingMinutes: Int = 0,
)

sealed interface EntryResult {
    /** Written. */
    data object Done : EntryResult
    /** It already had its end from another device or Notion. That end stays; nothing was written. */
    data object StoppedElsewhere : EntryResult
    /** Another start was picked for it since, or it was stopped here: nothing to write any more. */
    data object Outdated : EntryResult
    /** The end that was picked lies before the start Notion has now. */
    data object EndBeforeStart : EntryResult
    /** Nothing was changed, as far as this phone knows. */
    data class Failed(val error: Throwable) : EntryResult
}

/**
 * The one place that writes an entry's start and end, for the timer screen, the list of running
 * timers and the notification alike. The writes go out one at a time: a start is written with an
 * empty end and would otherwise take away an end written at the same moment. A write belongs to
 * the entry it was asked for and is finished for that entry, also when another timer is shown by
 * then or the screen is gone.
 *
 * Before each write the entry is read. The start may have been changed on another device or in
 * Notion, and when it was already stopped there, the end it got must stay. When it can't be read
 * none of that is known, so nothing is written. Same rules as the Windows app (`writeStart` and
 * `writeStop` in `useStore.js`).
 */
class EntryWriter(private val pages: EntryPages) {
    private val turn = Mutex()

    // pageId -> the start picked here that Notion doesn't have yet, also of a timer not on screen.
    private val unsavedStarts = mutableMapOf<String, String>()

    /** The start picked here for [pageId] that Notion doesn't have yet, or null. */
    fun unsavedStart(pageId: String): String? = synchronized(unsavedStarts) { unsavedStarts[pageId] }

    /** Another Notion account signed in, or the entry is gone. */
    fun forget(pageId: String? = null) = synchronized(unsavedStarts) {
        if (pageId == null) unsavedStarts.clear() else unsavedStarts.remove(pageId)
        Unit
    }

    /** Runs another write to an entry (its description or fields) in turn with these. */
    suspend fun <T> inTurn(block: suspend () -> T): T = turn.withLock { block() }

    /** Moves the entry's start to [startISO]. */
    suspend fun moveStart(entry: EntryToWrite, startISO: String): EntryResult {
        synchronized(unsavedStarts) { unsavedStarts[entry.pageId] = startISO }
        return write {
            if (unsavedStart(entry.pageId) != startISO) return@write EntryResult.Outdated
            val now = pages.state(entry.pageId, entry.propertyMap)
            if (StopStart.alreadyStopped(now, entry.propertyMap.timeEntryStatusRunning)) {
                forget(entry.pageId)
                return@write EntryResult.StoppedElsewhere
            }
            pages.update(
                entry.pageId,
                mapOf(entry.propertyMap.timeEntryDateProp to mapOf("date" to mapOf("start" to startISO, "end" to null))),
            )
            synchronized(unsavedStarts) { unsavedStarts.remove(entry.pageId, startISO) }
            EntryResult.Done
        }
    }

    /** Ends the entry at [pickedEndMs], or else at [tappedAtMs], when Stop was tapped. */
    suspend fun stop(entry: EntryToWrite, tappedAtMs: Long, pickedEndMs: Long? = null): EntryResult = write {
        val unsaved = unsavedStart(entry.pageId) ?: entry.start.takeIf { entry.startUnsaved }
        var start = parseStart(unsaved ?: entry.start)
        if (entry.propertyMap.timeEntryDateProp.isNotBlank()) {
            val now = pages.state(entry.pageId, entry.propertyMap)
            if (StopStart.alreadyStopped(now, entry.propertyMap.timeEntryStatusRunning)) {
                forget(entry.pageId)
                return@write EntryResult.StoppedElsewhere
            }
            if (unsaved == null) start = StopStart.resolve(start, now.start)
        }
        if (pickedEndMs != null && pickedEndMs < start) return@write EntryResult.EndBeforeStart
        val (startMs, endMs) = StopStart.rounded(start, pickedEndMs ?: tappedAtMs, entry.roundingMinutes)
        pages.stop(entry.pageId, notionTime(startMs), notionTime(endMs), entry.propertyMap)
        forget(entry.pageId)
        EntryResult.Done
    }

    /** Once its turn has come a write is finished, whatever happens to the screen that asked for it. */
    private suspend fun write(block: suspend () -> EntryResult): EntryResult = turn.withLock {
        withContext(NonCancellable) {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                EntryResult.Failed(e)
            }
        }
    }

    private companion object {
        /** A date without a time, set by hand in Notion, is that day here. */
        fun parseStart(iso: String): Long =
            runCatching { OffsetDateTime.parse(iso).toInstant() }
                .getOrElse { LocalDate.parse(iso).atStartOfDay(ZoneId.systemDefault()).toInstant() }
                .toEpochMilli()

        // Seconds are dropped, as the Windows app does.
        fun notionTime(ms: Long): String = DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(
            Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault()).withSecond(0).withNano(0),
        )
    }
}
