package to.wim.timetracker.data.repository

import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter

/**
 * What a settings sync should do, given this device's state and the copy on the sync server
 * (null when there is none yet). Same rules as the Windows app (`windows/src/lib/syncDecision.js`).
 */
enum class SyncDecision {
    /** The server has other settings and nothing was changed here; take them. */
    Pull,

    /**
     * This device has changes, made on the copy the server still has; or the server is empty and
     * this device has something to share.
     */
    Push,

    /**
     * Both sides changed since they were last in step ([SyncMerge]), or the server's copy is older
     * than the one this device was in step with. The copy was deleted then, and a device that had
     * been away put its old settings there.
     */
    Merge,

    /** Nothing to do. */
    None,
    ;

    companion object {
        /**
         * A device that never synced and has no workspaces always takes the server's settings, also
         * when its theme or language was already changed: pushing its empty list would wipe the
         * other devices. For the same reason it leaves an empty server empty: the copy there may
         * just have been deleted, and devices that were in step with it still have their workspaces.
         */
        fun of(settingsUpdatedAt: String?, lastSyncedUpdatedAt: String?, hasSettings: Boolean, remoteUpdatedAt: String?): SyncDecision {
            val localAt = settingsUpdatedAt?.takeIf { it.isNotEmpty() }
            val syncedAt = lastSyncedUpdatedAt?.takeIf { it.isNotEmpty() }
            if (remoteUpdatedAt == null) return if (syncedAt != null || hasSettings) Push else None
            if (syncedAt == null && !hasSettings) return Pull
            val changedHere = if (localAt != null) localAt != syncedAt else hasSettings
            if (startedAgain(syncedAt, remoteUpdatedAt)) return Merge
            if (!changedHere) return if (remoteUpdatedAt == localAt) None else Pull
            return if (remoteUpdatedAt == syncedAt) Push else Merge
        }

        /**
         * The server's copy never gets an older date, so an older one is another copy. The one this
         * device was in step with says nothing about it: such a merge has no base.
         */
        fun startedAgain(lastSyncedUpdatedAt: String?, remoteUpdatedAt: String): Boolean =
            !lastSyncedUpdatedAt.isNullOrEmpty() && remoteUpdatedAt < lastSyncedUpdatedAt
    }
}

/** How a change to the settings is dated. Same as `nextStamp` and `isFarAhead` on Windows. */
object SyncStamp {
    /** The server refuses dates further ahead than this (worker/src/sync.js, CLOCK_SKEW_MS). */
    private const val CLOCK_SKEW_MS = 10 * 60 * 1000L

    /**
     * The exact shape the Windows app writes (`toISOString()`: UTC, always three fraction digits).
     * The apps and the server compare these as text, and `Instant.toString()` varies its precision.
     */
    private val FORMAT: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'").withZone(ZoneOffset.UTC)

    private fun millis(stamp: String?): Long? =
        stamp?.let { runCatching { Instant.parse(it).toEpochMilli() }.getOrNull() }

    /** True when the server would refuse [stamp] as being in the future. */
    fun isFarAhead(stamp: String, nowMs: Long): Boolean = (millis(stamp) ?: 0L) > nowMs + CLOCK_SKEW_MS

    /**
     * The date for a change: now, but always later than the dates it follows ([known]), so a phone
     * with a slow clock doesn't make its change look older than what it was made on.
     */
    fun next(nowMs: Long, vararg known: String?): String {
        var at = nowMs
        for (stamp in known) {
            val time = millis(stamp) ?: continue
            if (time >= at && !isFarAhead(stamp!!, nowMs)) at = time + 1
        }
        return FORMAT.format(Instant.ofEpochMilli(at))
    }
}
