package to.wim.timetracker.data.repository

import to.wim.timetracker.data.api.SyncApi
import to.wim.timetracker.data.models.SyncPayload
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The synced settings as stored on this phone, all read at the same moment. */
data class SyncState(
    val settings: SyncPayload,
    /** When a synced setting last changed here, or the date of the settings that were taken over. */
    val settingsUpdatedAt: String?,
    /** The date of the server's copy this phone was last in step with. */
    val lastSyncedUpdatedAt: String?,
    /** That copy itself, to tell who changed what since. Null when unknown. */
    val synced: SyncPayload?,
    /** What was uploaded without an answer so far (the connection dropped, the app was ended). */
    val sent: SyncPayload? = null,
)

/** Where the synced settings are kept. SettingsRepository implements it; tests use a fake. */
interface SyncStore {
    suspend fun isSyncEnabled(): Boolean

    suspend fun syncState(): SyncState

    /**
     * Stores [settings], taken from or merged with the server's copy [remote], in one step. False,
     * and nothing is stored, when a setting was changed since [seen] was read.
     */
    suspend fun applySynced(seen: SyncState, settings: SyncPayload, remote: SyncPayload): Boolean

    /**
     * The server accepted [pushed]. A setting changed since [seen] was read keeps its own date, so
     * it still counts as not sent.
     */
    suspend fun markPushed(seen: SyncState, pushed: SyncPayload)

    /** Keeps [sent] until its answer is in ([applySynced] and [markPushed] forget it); null: it was refused. */
    suspend fun markSending(sent: SyncPayload?)

    /** Turns sync off and forgets what the server had. */
    suspend fun stopSyncing()

    suspend fun removeOldSyncPage()
}

/**
 * Syncs workspaces, presets and display preferences through the sign-in server
 * (worker/src/sync.js). Shared by the Settings screen and TimerViewModel's periodic refresh, so
 * the rules ([SyncDecision], [SyncMerge], same as Windows) only live in one place.
 */
class SettingsSyncer(
    private val store: SyncStore,
    private val syncApi: SyncApi,
    private val nowMs: () -> Long = System::currentTimeMillis,
) {
    private val _applied = MutableSharedFlow<Unit>(extraBufferCapacity = 1)

    /** Emits after settings from the server were stored here: screens and caches must follow. */
    val applied: SharedFlow<Unit> = _applied.asSharedFlow()

    // The Settings screen and the timer screen's refresh both sync, and could do so at the same
    // moment; one pass at a time keeps a pull and a push from interleaving.
    private val syncMutex = Mutex()

    /** Pull, push or merge, whichever is needed. Does nothing while sync is off on this device. */
    suspend fun syncNow() = syncMutex.withLock { syncLocked() }

    /**
     * Runs [block] while no sync is under way. For switching accounts: a sync that started as one
     * account must never store its answer in, or send, the settings of the next.
     */
    suspend fun <T> paused(block: suspend () -> T): T = syncMutex.withLock { block() }

    /** Deletes the copy on the server and turns sync off on this device. */
    suspend fun deleteFromServer() = syncMutex.withLock {
        syncApi.delete()
        store.stopSyncing()
    }

    private suspend fun syncLocked() {
        store.removeOldSyncPage()
        if (!store.isSyncEnabled()) return
        var remote = syncApi.get()
        takeUnansweredPush(remote)
        // Again when a merge leaves something to push, a setting changed meanwhile, or another
        // device was faster with a push.
        repeat(MAX_ROUNDS) {
            val state = store.syncState()
            val decision = SyncDecision.of(
                settingsUpdatedAt = state.settingsUpdatedAt,
                lastSyncedUpdatedAt = state.lastSyncedUpdatedAt,
                hasSettings = state.settings.workspaces.isNotEmpty(),
                remoteUpdatedAt = remote?.updatedAt,
            )
            when (decision) {
                SyncDecision.None -> {
                    // In step since a version that didn't keep the settings it was in step with: the
                    // next merge needs them to tell who changed or deleted what.
                    if (remote != null && state.synced == null) store.markPushed(state, remote!!)
                    return
                }
                SyncDecision.Pull -> {
                    val theirs = remote!!
                    if (store.applySynced(state, theirs, theirs)) {
                        _applied.tryEmit(Unit)
                        return
                    }
                }
                SyncDecision.Merge -> {
                    val theirs = remote!!
                    val base = state.synced.takeUnless { SyncDecision.startedAgain(state.lastSyncedUpdatedAt, theirs.updatedAt) }
                    val merged = SyncMerge.merge(base, state.settings, theirs, state.sent.takeIf { base != null })
                    // Nothing of this phone's own left over: it is simply in step.
                    val updatedAt =
                        if (SyncMerge.sameSettings(merged, theirs)) theirs.updatedAt
                        else SyncStamp.next(nowMs(), state.settingsUpdatedAt, theirs.updatedAt)
                    if (store.applySynced(state, merged.copy(updatedAt = updatedAt), theirs)) _applied.tryEmit(Unit)
                }
                SyncDecision.Push -> {
                    // Settings from before sync existed have no date yet, and one the server would
                    // refuse (made while this phone's clock was wrong) or finds too old gets a new one.
                    val base = remote?.updatedAt
                    val known = state.settingsUpdatedAt
                    val usable = known != null && !SyncStamp.isFarAhead(known, nowMs()) && (base == null || base < known)
                    val pushed = state.settings.copy(updatedAt = if (usable) known!! else SyncStamp.next(nowMs(), base))
                    store.markSending(pushed)
                    val result = syncApi.put(pushed, base)
                    if (result.accepted) {
                        // The server dates it itself when this phone's clock is wrong.
                        store.markPushed(state, pushed.copy(updatedAt = result.payload?.updatedAt ?: pushed.updatedAt))
                        return
                    }
                    store.markSending(null)
                    remote = result.payload ?: return
                }
            }
        }
    }

    /**
     * The answer to an earlier push never came. When the server has exactly what was sent, this
     * phone was in step with it: what was changed here since is a change to that. Compared with the
     * copy from before it, something deleted here since the push looked like something new from
     * another device, and came back.
     */
    private suspend fun takeUnansweredPush(remote: SyncPayload?) {
        val state = store.syncState()
        val sent = state.sent ?: return
        if (remote == null) return store.markSending(null)
        if (!SyncMerge.sameSettings(remote, sent)) return
        store.markPushed(state.copy(settingsUpdatedAt = sent.updatedAt), remote)
        // Changed since, but the server's date isn't older: with that date the change would never be sent.
        val now = store.syncState()
        val changedAt = now.settingsUpdatedAt ?: return
        if (state.settingsUpdatedAt != sent.updatedAt && changedAt <= remote.updatedAt) {
            store.applySynced(now, now.settings.copy(updatedAt = SyncStamp.next(nowMs(), remote.updatedAt)), remote)
        }
    }

    private companion object {
        const val MAX_ROUNDS = 4
    }
}
