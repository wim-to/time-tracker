package to.wim.timetracker.viewmodel

import android.app.Application
import android.content.Intent
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import to.wim.timetracker.TimeTrackerApp
import to.wim.timetracker.data.api.NotSignedInException
import to.wim.timetracker.data.api.isPageDeletedError
import to.wim.timetracker.data.api.objOrNull
import to.wim.timetracker.data.models.*
import to.wim.timetracker.ShortcutHelper
import to.wim.timetracker.data.models.Preset
import to.wim.timetracker.data.repository.EntryResult
import to.wim.timetracker.data.repository.EntryToWrite
import to.wim.timetracker.data.repository.SessionEvent
import to.wim.timetracker.data.repository.StopRequirements
import to.wim.timetracker.service.TimerForegroundService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

/** Every date format offered in Settings. */
private val DATE_FORMATS = listOf("DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD")

/** How long a locally-stopped timer stays hidden from the running-timer list
 *  while Notion's query catches up. */
private const val RECENTLY_STOPPED_TTL_MS = 60_000L

/**
 * Keys for the messages the timer screen can show. The view model cannot
 * translate them itself: its Application context follows the *system*
 * language, not the one chosen in Settings, so it emits a key and the
 * composables resolve it against their (locale-wrapped) resources. A key may
 * carry Notion's own message after a `|`, which is appended as detail.
 */
object UiError {
    const val NOT_SIGNED_IN = "not_signed_in"
    const val START_FAILED = "start_failed"
    const val STOP_FAILED = "stop_failed"
    const val UPDATE_FAILED = "update_failed"
    const val DELETE_FAILED = "delete_failed"
    const val RUNNING_TIMERS_FAILED = "running_timers_failed"
    const val START_IN_FUTURE = "start_in_future"
    const val END_BEFORE_START = "end_before_start"
    const val EXTRAS_FAILED = "extras_load_failed"
}

private fun uiError(key: String, detail: String?): String =
    if (detail.isNullOrBlank()) key else "$key|$detail"

/** "Not signed in" (the sign-in expired or was removed) is its own message, whatever was being done. */
private fun uiError(key: String, cause: Throwable): String =
    if (cause is NotSignedInException) UiError.NOT_SIGNED_IN else uiError(key, cause.message)

class TimerViewModel(private val app: Application) : AndroidViewModel(app) {

    data class UiState(
        /** False until the stored settings have been read, so the setup screen doesn't flash at start. */
        val settingsLoaded: Boolean = false,
        val signedIn: Boolean = false,
        val workspaces: List<Workspace> = emptyList(),
        val selectedWorkspaceId: String? = null,
        val projects: List<NamedOption> = emptyList(),
        val selectedProjectId: String? = null,
        val description: String = "",
        val extraFieldDefs: List<ExtraFieldDef> = emptyList(),
        val extraValues: Map<String, String> = emptyMap(),
        val running: Boolean = false,
        val activeTimer: ActiveTimer? = null,
        /** Extra fields changed on screen and not known to be in Notion yet. */
        val unsavedExtras: UnsavedExtras? = null,
        val elapsedSeconds: Long = 0L,
        val error: String? = null,
        val stopError: String? = null,
        val isStarting: Boolean = false,
        val isStopping: Boolean = false,
        val extrasLoading: Boolean = false,
        val extrasError: String? = null,
        /** The extra fields could not be loaded: which ones there are isn't known, which is not the same as none. */
        val extrasFailed: Boolean = false,
        val runningTimers: List<RunningTimerInfo> = emptyList(),
        val runningTimersLoading: Boolean = false,
        val runningTimersError: String? = null,
        val recentEntries: List<RecentEntryInfo> = emptyList(),
        val recentEntriesLoading: Boolean = false,
        /** The last load failed and there is nothing to show ([RecentEntriesLoad]). */
        val recentEntriesFailed: Boolean = false,
        val deleteConfirmInfo: DeleteConfirmInfo? = null,
        val deletedPageDialogVisible: Boolean = false,
        val deletedPageDialogTitle: String? = null,
        /** The entry that dialog is about. */
        val deletedPageId: String? = null,
        val infoToast: String? = null,
        val showAlreadyRunningWarning: Boolean = false,
        val locale: String = "system",
        val dateFormat: String = "DD/MM/YYYY",
        val timeFormat: String = "24h",
        val showNotionLink: Boolean = true,
        val showArchiveAction: Boolean = true,
        val presetEditor: PresetEditor? = null
    ) {
        /** The unsaved extra fields of the entry [pageId]; those of another entry don't count. */
        fun unsavedExtrasOf(pageId: String): Map<String, String> =
            unsavedExtras?.takeIf { it.pageId == pageId }?.values.orEmpty()
    }

    /** Unsaved extra field [values] of the running entry [pageId]. */
    data class UnsavedExtras(val pageId: String, val values: Map<String, String>) {
        /** These edits minus the ones in [done] for entry [donePageId]; one changed again since stays. */
        fun without(donePageId: String, done: Map<String, String>): UnsavedExtras =
            if (donePageId != pageId) this else copy(values = values.filter { (name, value) -> done[name] != value })
    }

    /** A preset being created ([presetId] null) or edited in the preset editor. */
    data class PresetEditor(
        val presetId: String?,
        val workspaceId: String,
        val name: String = "",
        val pageTitle: String = "",
        val extraValues: Map<String, String> = emptyMap(),
        val fieldDefs: List<ExtraFieldDef> = emptyList(),
        val fieldsLoading: Boolean = false,
        val fieldsError: String? = null
    )

    private val _uiState = MutableStateFlow(UiState())
    val uiState: StateFlow<UiState> = _uiState.asStateFlow()

    /** The running entry's page and its description as it stands in the input. */
    private var descriptionDraft: DescriptionDraft? = null

    /** The running entry's page and the end time picked for it but not used yet. */
    private var pickedEnd: Pair<String, Long>? = null

    private val settingsRepo get() = (app as TimeTrackerApp).settingsRepository
    private val notionRepo get() = (app as TimeTrackerApp).notionRepository
    private val syncer get() = (app as TimeTrackerApp).settingsSyncer
    private val session get() = (app as TimeTrackerApp).notionSession

    /**
     * Everything that reads or writes the signed-in account's Notion data runs here. It is ended
     * on sign-out and when another account signs in, so an answer that comes in late never shows
     * or stores the previous account's data.
     */
    private var accountScope = newAccountScope()

    private fun newAccountScope() =
        CoroutineScope(viewModelScope.coroutineContext + SupervisorJob(viewModelScope.coroutineContext[Job]))

    /** Every write to an entry goes through it, in turn; the notification's Stop uses the same one. */
    private val entryWriter = (app as TimeTrackerApp).entryWriter

    /** Goes up around every write of the running entry: what was read from Notion meanwhile may be from before it. */
    private var entryWriteCount = 0

    /**
     * True from the tap on a preset (or "play") until its timer starts, stopping the old one
     * included. A refresh must not put another running timer in the form meanwhile.
     */
    private var preparingStart = false

    private var tickJob: Job? = null
    private var tickStartMs: Long = 0L

    // Loading a workspace's extra fields hits the network several times (schema,
    // related-database entries, users). Switching workspace while one of those is
    // in flight used to let the older, slower load finish last and write another
    // workspace's fields into the UI, so every new load cancels the previous one.
    private var extrasJob: Job? = null

    // A preset launched from a home-screen / launcher shortcut before workspaces
    // finished loading (cold start). Applied once loadInitialState() completes.
    private var pendingPreset: Pair<String, String>? = null

    // pageId -> when it was stopped on this device. Notion's running-timer query
    // can keep returning a just-stopped entry for a moment (replication lag);
    // without this the very next refresh adopted it again as the active timer,
    // putting the notification back and re-starting a timer the user had
    // deliberately stopped.
    private val recentlyStopped = mutableMapOf<String, Long>()

    // pageId -> when it was started on this device. The same lag works the other
    // way: a page created a moment ago can be missing from the running-timer
    // query, which read as "stopped elsewhere" and dropped the timer that was
    // just started.
    private val recentlyStarted = mutableMapOf<String, Long>()

    private fun wasJustStarted(pageId: String): Boolean {
        val now = System.currentTimeMillis()
        recentlyStarted.entries.removeAll { now - it.value >= RECENTLY_STOPPED_TTL_MS }
        return recentlyStarted.containsKey(pageId)
    }

    private fun markStopped(pageId: String) {
        if (pageId.isBlank()) return
        recentlyStopped[pageId] = System.currentTimeMillis()
    }

    /** Drops just-stopped entries, and prunes the guard map as it goes. */
    private fun withoutRecentlyStopped(timers: List<RunningTimerInfo>): List<RunningTimerInfo> {
        val now = System.currentTimeMillis()
        recentlyStopped.entries.removeAll { now - it.value >= RECENTLY_STOPPED_TTL_MS }
        return timers.filterNot { recentlyStopped.containsKey(it.pageId) }
    }

    init {
        viewModelScope.launch { loadInitialState() }
        // Signed in or out in Settings, or the sign-in expired: the timer screen follows.
        viewModelScope.launch {
            session.account.collect { account ->
                val signedOut = _uiState.value.signedIn && account == null
                _uiState.update { it.copy(signedIn = account != null) }
                // The stored timer stays: signing in as the same account brings it back.
                if (signedOut) {
                    resetScreen()
                    refreshSettings()
                }
            }
        }
        // Another Notion account signed in: what this screen still holds of the previous one
        // (the stored data was already set aside, see AccountSwitch) must not be shown or acted on.
        viewModelScope.launch {
            session.events.collect { event ->
                if (event !is SessionEvent.SignedIn) return@collect
                if (event.accountChanged) resetScreen()
                refreshSettings()
                reconcileActiveTimer()
            }
        }
        // Settings that came in through any sync, also one started by a change or by Settings.
        viewModelScope.launch { syncer.applied.collect { refreshSettings() } }
        // Auto-refresh every 60s
        viewModelScope.launch {
            while (true) {
                delay(60_000L)
                val state = _uiState.value
                if (state.signedIn && state.workspaces.isNotEmpty()) {
                    accountScope.launch {
                        if (state.running) {
                            checkActiveTimerStillRunning()
                            if (_uiState.value.running) refreshActiveTimerFieldsIfRunning()
                        }
                        loadRunningTimers()
                        loadRecentEntries()
                    }.join()
                }
                if (state.signedIn && settingsRepo.isSyncEnabled()) {
                    runCatching { syncer.syncNow() }
                }
            }
        }
    }

    private fun resetScreen() {
        accountScope.cancel()
        accountScope = newAccountScope()
        tickJob?.cancel()
        extrasJob?.cancel()
        presetFieldsJob?.cancel()
        pendingPreset = null
        pendingActionAfterWarning = null
        preparingStart = false
        descriptionDraft = null
        recentlyStopped.clear()
        recentlyStarted.clear()
        _uiState.update { old ->
            UiState(
                settingsLoaded = old.settingsLoaded,
                signedIn = old.signedIn,
                locale = old.locale,
                dateFormat = old.dateFormat,
                timeFormat = old.timeFormat,
                showNotionLink = old.showNotionLink,
                showArchiveAction = old.showArchiveAction,
            )
        }
    }

    private suspend fun loadInitialState() {
        // Replaced when another account signs in: what was read here is not that account's then.
        val scope = accountScope
        try {
            val signedIn = session.isSignedIn()
            val workspaces = settingsRepo.getWorkspaces()
            val lastId = settingsRepo.lastWorkspaceIdFlow.first()
            // Signed out (also on a new phone with restored settings) nothing can be done with it.
            val activeTimer = if (signedIn) settingsRepo.getActiveTimer() else null
            val locale = settingsRepo.localeFlow.first()
            val dateFormat = settingsRepo.dateFormatFlow.first()
            val timeFormat = settingsRepo.timeFormatFlow.first()
            val showNotionLink = settingsRepo.showNotionLinkFlow.first()
            val showArchiveAction = settingsRepo.showArchiveActionFlow.first()
            if (scope !== accountScope) return

            _uiState.update { state ->
                state.copy(
                    settingsLoaded = true,
                    signedIn = signedIn,
                    workspaces = workspaces,
                    locale = locale,
                    dateFormat = dateFormat,
                    timeFormat = timeFormat,
                    showNotionLink = showNotionLink,
                    showArchiveAction = showArchiveAction
                )
            }

            ShortcutHelper.updateShortcuts(app, workspaces)

            if (activeTimer != null) {
                val workspace = workspaces.firstOrNull { it.id == activeTimer.workspaceId }
                if (workspace != null) {
                    _uiState.update { state ->
                        state.copy(
                            running = true,
                            activeTimer = activeTimer,
                            selectedWorkspaceId = activeTimer.workspaceId,
                            selectedProjectId = activeTimer.projectId,
                            description = activeTimer.description,
                            extraValues = activeTimer.extraValues
                        )
                    }
                    loadExtraFieldDefsAndWait(workspace)
                    if (scope !== accountScope) return
                    // Stopped or changed while the fields were loading: only what is on screen now counts.
                    val shown = _uiState.value.activeTimer?.takeIf { it.notionPageId == activeTimer.notionPageId }
                    if (shown != null) {
                        val rawStartMs = runCatching { parseIso(shown.rawStart) }.getOrElse { System.currentTimeMillis() }
                        tickStartMs = rawStartMs
                        startTicking(rawStartMs)
                        runCatching {
                            app.startForegroundService(
                                TimerForegroundService.buildStartIntent(app, shown, workspace.name, workspace.roundingMinutes, workspace.color)
                            )
                        }.onFailure { e ->
                            android.util.Log.e("TimerViewModel", "Failed to start foreground service on launch", e)
                        }
                    }
                }
                if (signedIn && workspaces.isNotEmpty()) {
                    accountScope.launch { checkActiveTimerStillRunning() }
                    loadRunningTimers()
                    loadRecentEntries()
                }
            } else {
                val firstId = (workspaces.firstOrNull { it.id == lastId } ?: workspaces.firstOrNull())?.id
                if (firstId != null) selectWorkspace(firstId)
                if (signedIn && workspaces.isNotEmpty()) { loadRunningTimers(); loadRecentEntries() }
            }

            val pending = pendingPreset
            if (pending != null) {
                pendingPreset = null
                applyPresetById(pending.first, pending.second)
            }

            if (signedIn && settingsRepo.isSyncEnabled()) {
                runCatching { syncer.syncNow() }
            }
        } catch (e: Exception) {
            android.util.Log.e("TimerViewModel", "Failed to load initial state", e)
            _uiState.update { it.copy(settingsLoaded = true) }
        }
    }

    fun refreshSettings() {
        viewModelScope.launch {
            val previousWorkspace = _uiState.value.workspaces.firstOrNull { it.id == _uiState.value.selectedWorkspaceId }
            val signedIn = session.isSignedIn()
            val workspaces = settingsRepo.getWorkspaces()
            val locale = settingsRepo.localeFlow.first()
            val dateFormat = settingsRepo.dateFormatFlow.first()
            val timeFormat = settingsRepo.timeFormatFlow.first()
            val showNotionLink = settingsRepo.showNotionLinkFlow.first()
            val showArchiveAction = settingsRepo.showArchiveActionFlow.first()
            _uiState.update { it.copy(
                settingsLoaded = true,
                signedIn = signedIn,
                workspaces = workspaces,
                locale = locale,
                dateFormat = dateFormat,
                timeFormat = timeFormat,
                showNotionLink = showNotionLink,
                showArchiveAction = showArchiveAction
            ) }
            ShortcutHelper.updateShortcuts(app, workspaces)
            val current = _uiState.value.selectedWorkspaceId
            val currentWorkspace = workspaces.firstOrNull { it.id == current }
            if (currentWorkspace == null) {
                val firstId = workspaces.firstOrNull()?.id
                if (firstId != null) selectWorkspace(firstId)
            } else if (previousWorkspace?.extraProps != currentWorkspace.extraProps ||
                previousWorkspace.timeEntriesDbId != currentWorkspace.timeEntriesDbId
            ) {
                // The extra-field configuration changed (edited here or pulled in from
                // another device by the sync); the form on screen is describing the
                // old configuration, so rebuild it.
                extrasJob?.cancel()
                extrasJob = accountScope.launch { loadExtraFieldDefs(currentWorkspace) }
            }
            loadRunningTimers()
            loadRecentEntries()
        }
    }

    fun selectWorkspace(id: String) {
        val workspace = _uiState.value.workspaces.firstOrNull { it.id == id } ?: return
        val active = _uiState.value.activeTimer
        val currentDesc = if (active != null && active.workspaceId == id) active.description else ""
        val currentProj = if (active != null && active.workspaceId == id) active.projectId else null
        val currentExtras = if (active != null && active.workspaceId == id) active.extraValues else emptyMap()

        _uiState.update {
            it.copy(
                selectedWorkspaceId = id,
                description = currentDesc,
                selectedProjectId = currentProj,
                extraFieldDefs = emptyList(),
                extraValues = currentExtras,
                extrasLoading = workspace.extraProps.isNotEmpty(),
                extrasError = null,
                extrasFailed = false,
            )
        }
        extrasJob?.cancel()
        extrasJob = accountScope.launch {
            settingsRepo.saveLastWorkspaceId(id)
            loadExtraFieldDefs(workspace)
        }
    }

    /** True while [workspace] is still the one the UI is showing. Every async
     *  field load checks this before writing, so a load that was overtaken by a
     *  workspace switch can never put its fields or values on screen. */
    private fun isStillSelected(workspace: Workspace) =
        _uiState.value.selectedWorkspaceId == workspace.id

    /** Loads [workspace]'s extra fields as the current extras load (superseding any
     *  in flight) and waits for it, so callers that need the definitions before they
     *  can act (presets, shortcuts, "play" on a recent entry) get them. */
    private suspend fun loadExtraFieldDefsAndWait(workspace: Workspace) {
        extrasJob?.cancel()
        val job = accountScope.launch { loadExtraFieldDefs(workspace) }
        extrasJob = job
        job.join()
    }

    /**
     * Builds the input definitions for [workspace]'s extra properties: the live
     * Notion type of each configured property plus the options it can be set to.
     *
     * Two rules keep the result honest. Nothing is written unless [workspace] is
     * still the selected one, so a load overtaken by a workspace switch cannot
     * show another workspace's fields. And a failure never silently empties the
     * form: without a schema there is no way to tell a deleted property from an
     * unreachable API, so the current fields stay on screen and the failure is
     * reported instead.
     */
    private suspend fun loadExtraFieldDefs(workspace: Workspace) {
        if (workspace.extraProps.isEmpty() || workspace.timeEntriesDbId.isBlank()) {
            if (!isStillSelected(workspace)) return
            _uiState.update { it.copy(extraFieldDefs = emptyList(), extrasLoading = false, extrasError = null, extrasFailed = false) }
            initExtraValues(workspace.extraProps, emptyList())
            return
        }

        val result = buildExtraFieldDefs(workspace)
        if (result == null) {
            if (!isStillSelected(workspace)) return
            _uiState.update { it.copy(extrasLoading = false, extrasError = UiError.EXTRAS_FAILED, extrasFailed = true) }
            return
        }

        if (!isStillSelected(workspace)) return
        _uiState.update { it.copy(
            extraFieldDefs = result.defs,
            extrasLoading = false,
            extrasError = result.error,
            extrasFailed = false,
        ) }
        initExtraValues(workspace.extraProps, result.defs)
    }

    /**
     * Waits for [workspace]'s extra fields, and loads them again when that failed before (the app
     * was opened offline). False when they still can't be loaded: an entry started or stopped
     * without knowing them would silently lack its values. Same as Windows.
     */
    private suspend fun extraFieldsReady(workspace: Workspace): Boolean {
        extrasJob?.join()
        if (_uiState.value.extrasFailed && isStillSelected(workspace)) loadExtraFieldDefsAndWait(workspace)
        return !_uiState.value.extrasFailed
    }

    /**
     * Whether [timer]'s required fields can be checked. Fields that couldn't be loaded, or values
     * that were never read, look like "nothing required" or "empty", so they are read again first.
     * False when that fails: the entry keeps running. Same as Windows.
     */
    private suspend fun requiredFieldsKnown(timer: ActiveTimer): Boolean {
        val workspace = _uiState.value.workspaces.firstOrNull { it.id == timer.workspaceId } ?: return true
        if (!mustReadFields(_uiState.value, timer)) return true
        // With another workspace selected, the loaded fields aren't this entry's: only its values count.
        if (_uiState.value.selectedWorkspaceId == workspace.id && !extraFieldsReady(workspace)) return false
        val shown = _uiState.value.activeTimer?.takeIf { it.notionPageId == timer.notionPageId } ?: return true
        if (!StopRequirements.valuesUnread(workspace, shown.extraValues)) return true
        refreshActiveTimerFieldsIfRunning()
        val read = _uiState.value.activeTimer?.takeIf { it.notionPageId == timer.notionPageId } ?: return true
        return !StopRequirements.valuesUnread(workspace, read.extraValues)
    }

    private fun mustReadFields(state: UiState, timer: ActiveTimer): Boolean {
        val workspace = state.workspaces.firstOrNull { it.id == timer.workspaceId } ?: return false
        if (workspace.extraProps.none { it.required }) return false
        val fieldsUnknown = state.selectedWorkspaceId == workspace.id && (state.extrasLoading || state.extrasFailed)
        return fieldsUnknown || StopRequirements.valuesUnread(workspace, timer.extraValues)
    }

    /** [workspace]'s extra field definitions, and the problem to report with them (options that
     *  could not be loaded, configured properties missing from the database), if any. */
    private class ExtraDefsResult(val defs: List<ExtraFieldDef>, val error: String?)

    /** Builds [workspace]'s extra field definitions from Notion; null when its schema can't be
     *  read. Shared by the timer form and the preset editor. */
    private suspend fun buildExtraFieldDefs(workspace: Workspace): ExtraDefsResult? {
        if (workspace.extraProps.isEmpty() || workspace.timeEntriesDbId.isBlank()) return ExtraDefsResult(emptyList(), null)
        val schema = retryNotionCall { notionRepo.getDatabaseSchema(workspace.timeEntriesDbId) } ?: return null

        var optionsIncomplete = false
        val defs = workspace.extraProps.mapNotNull { prop ->
            val schemaProp = schema[prop.propName] ?: return@mapNotNull null
            val type = schemaProp.type
            // A property whose type the app cannot write (a formula, a rollup, …)
            // would render as a text box whose value is dropped on save, so it is
            // left out and reported together with the missing ones.
            if (type !in WRITABLE_EXTRA_TYPES) return@mapNotNull null

            val options: List<NamedOption> = when (type) {
                // getDatabaseSchema() only populates selectOptions for select/multi_select
                // (statusOptions is status-only); reading statusOptions here left every
                // select/multi_select field with no options at all, so nothing (default,
                // preset, or synced) could ever show as selected.
                "select", "multi_select" -> schemaProp.selectOptions.map { NamedOption(it.name, it.name) }
                "status" -> schemaProp.statusOptions.map { NamedOption(it.name, it.name) }
                // An empty option list hides the stored value (the dropdown can only
                // show a value it has an option for), so these are retried as well and
                // a failure is reported rather than passed off as "no options".
                "people" -> retryNotionCall { notionRepo.listUsers() }
                    ?: emptyList<NamedOption>().also { optionsIncomplete = true }
                "relation" -> {
                    val relDbId = schemaProp.relationDatabaseId ?: ""
                    if (relDbId.isNotBlank()) {
                        retryNotionCall { notionRepo.fetchDatabasePages(relDbId) }
                            ?: emptyList<NamedOption>().also { optionsIncomplete = true }
                    } else emptyList()
                }
                else -> emptyList()
            }
            ExtraFieldDef(
                propName = prop.propName,
                type = type,
                required = prop.required,
                defaultValue = prop.defaultValue,
                options = options,
                statusOptions = schemaProp.statusOptions
            )
        }

        // A configured property that isn't in the schema (renamed or deleted in
        // Notion, or a relation to a database not shared with the app, which Notion
        // leaves out) is dropped from the form; say so instead of just showing
        // fewer fields than the workspace is configured with. Same rule as Windows
        // (src/lib/schema.js, countMissingExtraProps).
        val missing = workspace.extraProps.count { prop ->
            prop.propName.isNotBlank() && (schema[prop.propName]?.type ?: "") !in WRITABLE_EXTRA_TYPES
        }

        return ExtraDefsResult(
            defs,
            when {
                optionsIncomplete -> "extras_load_failed"
                missing > 0 -> "extras_missing_props"
                else -> null
            }
        )
    }

    private fun initExtraValues(extraProps: List<ExtraProp>, defs: List<ExtraFieldDef>) {
        val active = _uiState.value.activeTimer
        if (active != null) {
            _uiState.update { it.copy(extraValues = active.extraValues) }
            return
        }
        val current = _uiState.value.extraValues
        val values = extraProps.associate { prop ->
            // Loading the definitions takes a network round trip; anything already
            // filled in (or applied from a preset) while it ran is kept rather than
            // reset to the configured default.
            val existing = current[prop.propName]?.takeIf { it.isNotBlank() }
            val def = defs.firstOrNull { it.propName == prop.propName }
            val value = when {
                existing != null -> existing
                prop.defaultValue != null -> prop.defaultValue
                def?.type == "checkbox" -> "false"
                else -> ""
            }
            prop.propName to value
        }
        _uiState.update { it.copy(extraValues = values) }
    }

    /** No running entry: an empty form with the fields' defaults, as before a first timer. */
    private fun showIdle() {
        tickJob?.cancel()
        _uiState.update {
            it.copy(
                running = false,
                activeTimer = null,
                elapsedSeconds = 0L,
                description = "",
                selectedProjectId = null,
                extraValues = emptyMap(),
                stopError = null,
            )
        }
        val state = _uiState.value
        val workspace = state.workspaces.firstOrNull { it.id == state.selectedWorkspaceId } ?: return
        initExtraValues(workspace.extraProps, state.extraFieldDefs)
    }

    fun setDescription(text: String) {
        _uiState.update { it.copy(description = text) }
    }

    fun setExtraValue(propName: String, value: String) {
        _uiState.update { it.copy(extraValues = it.extraValues + (propName to value)) }
    }

    fun clearError() = _uiState.update { it.copy(error = null) }
    fun clearInfoToast() = _uiState.update { it.copy(infoToast = null) }

    fun dismissDeletedPage() {
        val state = _uiState.value
        // Another timer may be on screen by now; that one goes on.
        state.deletedPageId?.takeIf { it == state.activeTimer?.notionPageId }?.let { pageId ->
            stopService()
            entryWriter.forget(pageId)
            accountScope.launch { settingsRepo.clearActiveTimer(pageId) }
            showIdle()
        }
        _uiState.update { it.copy(deletedPageDialogVisible = false, deletedPageDialogTitle = null, deletedPageId = null) }
        loadRunningTimers()
        loadRecentEntries()
    }

    fun refreshAll() {
        val state = _uiState.value
        if (!state.signedIn || state.workspaces.isEmpty()) return
        // The fields failed to load earlier, for instance when the app was opened offline.
        if (state.extrasFailed) {
            state.workspaces.firstOrNull { it.id == state.selectedWorkspaceId }?.let { workspace ->
                extrasJob?.cancel()
                extrasJob = accountScope.launch { loadExtraFieldDefs(workspace) }
            }
        }
        if (state.running && state.activeTimer != null) {
            accountScope.launch {
                checkActiveTimerStillRunning()
                if (_uiState.value.running) refreshActiveTimerFieldsIfRunning()
            }
        }
        accountScope.launch {
            if (settingsRepo.isSyncEnabled()) {
                runCatching { syncer.syncNow() }
            }
        }
        loadRunningTimers()
        loadRecentEntries()
    }

    private suspend fun checkActiveTimerStillRunning() {
        val timer = _uiState.value.activeTimer ?: return
        val workspace = _uiState.value.workspaces.firstOrNull { it.id == timer.workspaceId } ?: return
        val pm = workspace.propertyMap
        if (workspace.timeEntriesDbId.isBlank() || pm.timeEntryStatusProp.isBlank() || pm.timeEntryStatusRunning.isBlank()) return
        val result = notionCall {
            notionRepo.fetchRunningTimers(workspace.timeEntriesDbId, pm.timeEntryStatusProp, pm.timeEntryStatusRunning, pm.timeEntryDateProp)
        }
        if (result.isFailure) {
            // Keep timer running on network/temporary failure
            return
        }
        val running = result.getOrThrow()
        // Started a moment ago, perhaps on another device: Notion's list can still miss it.
        val startedAgoMs = runCatching { System.currentTimeMillis() - parseIso(timer.rawStart) }.getOrDefault(Long.MAX_VALUE)
        if (startedAgoMs in 0..RECENTLY_STOPPED_TTL_MS) return
        if (running.none { it.pageId == timer.notionPageId } && !wasJustStarted(timer.notionPageId)) {
            // Switched to another timer while Notion was asked: this answer isn't about that one.
            // One being stopped here is cleared by that stop.
            if (_uiState.value.activeTimer?.notionPageId != timer.notionPageId || _uiState.value.isStopping) return
            // Its start became a date without a time in Notion: not in the list, but still running.
            val entry = notionCall { notionRepo.fetchEntryState(timer.notionPageId, pm) }.getOrNull()
            if (entry?.status == pm.timeEntryStatusRunning && entry.start?.contains('T') == false) return
            if (_uiState.value.activeTimer?.notionPageId != timer.notionPageId || _uiState.value.isStopping) return
            stopService()
            finishStoppedElsewhere(timer.notionPageId)

            // Same replication-lag guard as the list refresh: never promote an
            // entry this device has just stopped.
            val next = running.firstOrNull { it.pageId !in recentlyStopped }
            if (next != null && !_uiState.value.isStarting && !preparingStart) {
                val nextInfo = RunningTimerInfo(
                    pageId = next.pageId,
                    title = next.title,
                    startISO = next.startISO,
                    url = next.url,
                    workspaceId = workspace.id,
                    workspaceName = workspace.name,
                    propertyMap = pm
                )
                loadRunningTimer(nextInfo)
            }
        }
    }

    /** An extra field of the running entry was changed on screen; the screen saves it a moment later. */
    fun editExtraField(name: String, value: String) = _uiState.update { state ->
        val pageId = state.activeTimer?.notionPageId ?: return@update state
        state.copy(unsavedExtras = UnsavedExtras(pageId, state.unsavedExtrasOf(pageId) + (name to value)))
    }

    /** The description as it is being typed, so "Stop and start new" can save it too. */
    fun noteDescriptionDraft(pageId: String, text: String) {
        val saved = _uiState.value.activeTimer?.takeIf { it.notionPageId == pageId }?.description ?: return
        descriptionDraft = DescriptionDraft(pageId, text, saved)
    }

    /** What was typed as description for [pageId] and isn't in Notion yet, or null. */
    fun unsavedDescription(pageId: String): String? = descriptionDraft?.takeIf { it.pageId == pageId }?.unsaved

    /**
     * The running view goes off the screen (Settings, the phone turned): the delay after which it
     * saves ends with it, so what was typed goes to Notion now. The draft stays until it is there.
     */
    fun saveEditsOnLeave() {
        val state = _uiState.value
        val pageId = state.activeTimer?.notionPageId ?: return
        // An emptied description is only saved on Done or Stop.
        val description = unsavedDescription(pageId)?.takeIf { it.isNotBlank() }
        val extraEdits = state.unsavedExtrasOf(pageId)
        if (state.isStopping || (description == null && extraEdits.isEmpty())) return
        updateTimerDetails(description, extraEdits)
    }

    /** The end time in the running view's End time field (null: none), so "Stop and start new" uses it too. */
    fun notePickedEnd(pageId: String, endMs: Long?) {
        pickedEnd = endMs?.let { pageId to it }
    }

    private fun pickedEndOf(pageId: String): Long? = pickedEnd?.takeIf { it.first == pageId }?.second

    /** Drops edits of [pageId] that are saved or refused, except those changed again since. */
    private fun forgetExtraEdits(pageId: String, done: Map<String, String>) =
        _uiState.update { it.copy(unsavedExtras = it.unsavedExtras?.without(pageId, done)) }

    /** The description as it stands on screen, saved or not. */
    private fun shownDescription(state: UiState, timer: ActiveTimer): String =
        unsavedDescription(timer.notionPageId) ?: state.description

    /** Another entry is about to be shown: what was typed for the current one goes to Notion now. */
    private fun saveEditsBeforeSwitchTo(nextPageId: String) {
        val shown = _uiState.value.activeTimer?.notionPageId ?: return
        if (shown != nextPageId) saveEditsOf(shown)
    }

    /** What was typed for the entry on screen, if that is [pageId], goes to Notion now, also when it is cleared next. */
    private fun saveEditsOf(pageId: String) {
        val state = _uiState.value
        val timer = state.activeTimer?.takeIf { it.notionPageId == pageId } ?: return
        updateTimerDetails(shownDescription(state, timer), state.unsavedExtrasOf(timer.notionPageId))
    }

    fun quickSaveDescription(description: String) = updateTimerDetails(description, emptyMap())

    /** Saves the running entry's description (null: unchanged) and the extra fields in [extraEdits]. */
    fun updateTimerDetails(description: String?, extraEdits: Map<String, String>) {
        val asked = _uiState.value
        val timer = asked.activeTimer ?: return
        accountScope.launch {
            when (val result = saveDetails(timer.notionPageId, description, extraEdits, asked)) {
                is SaveResult.Saved -> if (result.wrote) {
                    syncServiceNotifications()
                    loadRunningTimers()
                    loadRecentEntries()
                }
                // Only for the entry on screen: closing the dialog clears the running timer.
                SaveResult.Deleted -> if (_uiState.value.activeTimer?.notionPageId == timer.notionPageId) {
                    showDeletedPage(timer.notionPageId, description ?: timer.description)
                }
                is SaveResult.Refused -> _uiState.update { it.copy(error = result.message) }
                is SaveResult.Failed -> _uiState.update { it.copy(error = result.message) }
            }
        }
    }

    private fun showDeletedPage(pageId: String, title: String?) =
        _uiState.update { it.copy(deletedPageDialogVisible = true, deletedPageDialogTitle = title?.ifBlank { null }, deletedPageId = pageId) }

    private sealed interface SaveResult {
        data class Saved(val wrote: Boolean) : SaveResult
        data object Deleted : SaveResult
        /** Notion will never take one of the edits; the others are saved. Must not block a stop. */
        data class Refused(val message: String) : SaveResult
        data class Failed(val message: String) : SaveResult
    }

    /**
     * Writes the description (null: leave it) and the extra fields in [extraEdits] of the running
     * entry [pageId] to Notion, after any write that is still under way, and keeps them here once
     * Notion has them. When another entry is shown by the time it's this write's turn, the edit
     * still goes to the entry it was made on, compared with what that one had ([asked]).
     */
    private suspend fun saveDetails(
        pageId: String,
        description: String?,
        extraEdits: Map<String, String>,
        asked: UiState = _uiState.value,
    ): SaveResult =
        entryWriter.inTurn {
            val state = _uiState.value.takeIf { it.activeTimer?.notionPageId == pageId } ?: asked
            val timer = state.activeTimer?.takeIf { it.notionPageId == pageId } ?: return@inTurn SaveResult.Saved(false)
            val newDescription = (description ?: timer.description).trim()
            val startMs = runCatching { parseIso(timer.rawStart) }.getOrDefault(System.currentTimeMillis())
            val properties = TimerDetails.changes(
                timer, asked.extraFieldDefs, newDescription, extraEdits, emptyTitle = fallbackDescription(startMs, state.dateFormat),
            )
            val outcome = if (properties.isEmpty()) null else TimerDetails.writeAccepted(properties) { writeEntry(pageId, it) }
            val error = outcome?.error
            val refused = outcome?.refused.orEmpty()
            if (error != null && refused.isEmpty()) {
                return@inTurn if (isPageDeletedError(error.message)) SaveResult.Deleted
                else SaveResult.Failed(uiError(UiError.UPDATE_FAILED, error))
            }
            // A field Notion refuses for good goes back to its old value: kept, it would block every Stop.
            val savedExtras = extraEdits - refused
            val savedDescription = if (timer.propertyMap.timeEntryTitleProp in refused) timer.description else newDescription
            // Stopped or switched while the write was under way: its values must not come back.
            _uiState.update { now ->
                val current = now.activeTimer?.takeIf { it.notionPageId == pageId } ?: return@update now
                now.copy(
                    activeTimer = current.copy(description = savedDescription, extraValues = current.extraValues + savedExtras),
                    description = savedDescription,
                    extraValues = now.extraValues + savedExtras,
                )
            }
            descriptionDraft = descriptionDraft?.savedAs(pageId, newDescription)
            forgetExtraEdits(pageId, extraEdits)
            storeActiveTimer(pageId)
            if (error == null) return@inTurn SaveResult.Saved(properties.isNotEmpty())
            accountScope.launch { reloadExtraFieldsAfterRefusal(pageId) }
            SaveResult.Refused(uiError(UiError.UPDATE_FAILED, error))
        }

    /** The database changed in Notion: a field that is gone must not stay required on screen. */
    private suspend fun reloadExtraFieldsAfterRefusal(pageId: String) {
        val state = _uiState.value
        val timer = state.activeTimer?.takeIf { it.notionPageId == pageId } ?: return
        val workspace = state.workspaces.firstOrNull { it.id == timer.workspaceId } ?: return
        notionRepo.invalidateMetadataCache()
        loadExtraFieldDefsAndWait(workspace)
        refreshActiveTimerFieldsIfRunning()
    }

    private suspend fun writeEntry(pageId: String, properties: Map<String, Any?>): Result<Unit> =
        writingEntry { notionCall { notionRepo.updatePageProperties(pageId, properties) } }

    /** Counts a write, so a refresh that read the entry before or during it isn't used. */
    private suspend fun <T> writingEntry(write: suspend () -> T): T {
        entryWriteCount++
        try {
            return write()
        } finally {
            entryWriteCount++
        }
    }

    /** Keeps the running entry on the phone as it is on screen, if [pageId] is still that entry. */
    private suspend fun storeActiveTimer(pageId: String) {
        val timer = _uiState.value.activeTimer?.takeIf { it.notionPageId == pageId } ?: return
        settingsRepo.saveActiveTimer(timer)
    }

    /** [runCatching] that lets the end of the account's scope through instead of calling it a failure. */
    private inline fun <T> notionCall(block: () -> T): Result<T> =
        runCatching(block).onFailure { if (it is CancellationException) throw it }

    /**
     * Starts a timer now, or at [startAtMs] when the user picked a start time on the idle screen
     * (for a timer they forgot to start). A picked time later than now is taken as yesterday's.
     */
    fun startTimer(startAtMs: Long? = null) {
        val initial = _uiState.value
        // A second tap (preset, recent entry, shortcut) while the first start is still being sent
        // would create a second running entry in Notion.
        if (initial.isStarting) return
        val workspace = initial.workspaces.firstOrNull { it.id == initial.selectedWorkspaceId } ?: return
        if (!initial.signedIn) { _uiState.update { it.copy(error = UiError.NOT_SIGNED_IN) }; return }

        // No validation on start (validated on stop instead)

        _uiState.update { it.copy(isStarting = true, error = null) }

        accountScope.launch {
            // The field definitions decide which extra properties get written, so a
            // start fired while they are still loading (preset, launcher shortcut, or
            // a fast tap right after switching workspace) waits for them first,
            // otherwise every extra value, required ones included, is silently
            // dropped from the new entry.
            if (!extraFieldsReady(workspace)) {
                _uiState.update { it.copy(isStarting = false, selectedProjectId = null, error = UiError.EXTRAS_FAILED) }
                return@launch
            }
            val state = _uiState.value
            notionCall {
                val currentMs = System.currentTimeMillis()
                val nowMs = startAtMs?.let { if (it > currentMs) ClockTimes.plusDays(it, -1) else it } ?: currentMs
                val rawStartISO = toNotionDateTime(nowMs)

                // When the relation is also an extra field, that field alone says what is linked.
                val relationIsExtraField = state.extraFieldDefs.any { it.propName == workspace.propertyMap.timeEntryRelationProp }
                val projectId = state.selectedProjectId.takeUnless { relationIsExtraField }
                val projectName = state.projects.firstOrNull { it.id == projectId }?.name ?: ""
                // An empty description becomes the start date on the Notion page;
                // the description input stays empty so nothing is pre-filled.
                val description = state.description.trim()
                val title = description.ifBlank { fallbackDescription(nowMs, state.dateFormat) }

                val extraNotionValues = buildExtraNotionValues(state.extraFieldDefs, state.extraValues)

                val pageId = notionRepo.createTimeEntry(
                    dbId = workspace.timeEntriesDbId,
                    title = title,
                    startISO = rawStartISO,
                    projectId = projectId,
                    propertyMap = workspace.propertyMap,
                    extra = extraNotionValues
                )

                val timer = ActiveTimer(
                    notionPageId = pageId,
                    roundedStart = rawStartISO,
                    rawStart = rawStartISO,
                    workspaceId = workspace.id,
                    projectId = projectId,
                    projectName = projectName,
                    description = description,
                    propertyMap = workspace.propertyMap,
                    extraValues = state.extraValues
                )
                settingsRepo.saveActiveTimer(timer)

                runCatching {
                    app.startForegroundService(
                        TimerForegroundService.buildStartIntent(app, timer, workspace.name, workspace.roundingMinutes, workspace.color)
                    )
                }.onFailure { e ->
                    android.util.Log.e("TimerViewModel", "Failed to start foreground service on startTimer", e)
                }

                timer to nowMs
            }.onSuccess { (timer, startMs) ->
                recentlyStarted[timer.notionPageId] = System.currentTimeMillis()
                tickStartMs = startMs
                if (_uiState.value.selectedWorkspaceId != workspace.id) {
                    // Another workspace was picked while the entry was being made: back to the one it is in.
                    extrasJob?.cancel()
                    _uiState.update {
                        it.copy(
                            selectedWorkspaceId = workspace.id,
                            selectedProjectId = state.selectedProjectId,
                            description = state.description,
                            extraFieldDefs = state.extraFieldDefs,
                            extraValues = state.extraValues,
                            extrasLoading = false,
                            extrasError = state.extrasError,
                            extrasFailed = false,
                        )
                    }
                }
                // What was typed since the tap isn't in the new entry yet: it is saved to it now.
                val now = _uiState.value
                val typedExtras = TimerDetails.typedSince(state.extraValues, now.extraValues, state.extraFieldDefs)
                val typed = now.description.trim() != timer.description || typedExtras.isNotEmpty()
                _uiState.update {
                    it.copy(
                        running = true,
                        activeTimer = timer,
                        description = if (typed) now.description else timer.description,
                        unsavedExtras = if (typedExtras.isEmpty()) it.unsavedExtras else UnsavedExtras(timer.notionPageId, typedExtras),
                        isStarting = false,
                        elapsedSeconds = 0L,
                    )
                }
                startTicking(startMs)
                if (typed) {
                    noteDescriptionDraft(timer.notionPageId, now.description)
                    updateTimerDetails(now.description, typedExtras)
                }
                loadRunningTimers()
                loadRecentEntries()
                syncServiceNotifications()
            }.onFailure { err ->
                _uiState.update { it.copy(
                    isStarting = false,
                    // The project of a "play" isn't shown in the form, so it must not end up in the next entry.
                    selectedProjectId = null,
                    error = uiError(UiError.START_FAILED, err),
                ) }
                // Notion may have made the entry all the same (the answer got lost): show it then.
                loadRunningTimers()
            }
        }
    }

    private sealed class StopResult {
        object Success : StopResult()
        object Deleted : StopResult()
        data class Failed(val message: String) : StopResult()
    }

    /** This timer as [EntryWriter] needs it, with its own workspace's rounding. */
    private fun ActiveTimer.toWrite() = EntryToWrite(
        pageId = notionPageId,
        propertyMap = propertyMap,
        start = rawStart,
        startUnsaved = startUnsaved,
        roundingMinutes = roundingOf(workspaceId),
    )

    private fun roundingOf(workspaceId: String): Int =
        _uiState.value.workspaces.firstOrNull { it.id == workspaceId }?.roundingMinutes ?: 15

    /**
     * Stops the entry of [timer], the timer on screen when Stop was tapped ([tappedAtMs]), and
     * clears it from the screen and the phone. Does not touch `runningTimers` or the foreground
     * service; callers decide what happens next (promote another running timer, leave idle, or
     * immediately start a new one).
     */
    private suspend fun stopEntry(timer: ActiveTimer, tappedAtMs: Long, manualEndMs: Long? = null): StopResult {
        val pageId = timer.notionPageId
        return when (val result = entryWriter.stop(timer.toWrite(), tappedAtMs, manualEndMs)) {
            EntryResult.Done, EntryResult.Outdated -> {
                clearStopped(pageId)
                StopResult.Success
            }
            EntryResult.StoppedElsewhere -> {
                finishStoppedElsewhere(pageId)
                StopResult.Success
            }
            EntryResult.EndBeforeStart -> StopResult.Failed(UiError.END_BEFORE_START)
            is EntryResult.Failed -> if (isPageDeletedError(result.error.message)) {
                clearStopped(pageId)
                StopResult.Deleted
            } else {
                StopResult.Failed(uiError(UiError.STOP_FAILED, result.error))
            }
        }
    }

    /** The entry [pageId] no longer runs: off the phone, and off the screen if it is still shown there. */
    private suspend fun clearStopped(pageId: String) {
        markStopped(pageId)
        entryWriter.forget(pageId)
        if (_uiState.value.activeTimer?.notionPageId == pageId) showIdle()
        settingsRepo.clearActiveTimer(pageId)
    }

    /** The running entry turned out to be stopped on another device or in Notion: its end time there stays. */
    private suspend fun finishStoppedElsewhere(pageId: String) {
        // What was typed for it still goes to that entry.
        saveEditsOf(pageId)
        clearStopped(pageId)
        _uiState.update { it.copy(infoToast = "timer_stopped_elsewhere") }
    }

    /**
     * What still has to be filled in before [timer] may be stopped, or null. Every way of
     * stopping asks this first (the Stop button, "Stop and start new", Stop in the notification).
     */
    private fun stopBlockedReason(state: UiState, timer: ActiveTimer, description: String, extraValues: Map<String, String>): String? {
        val workspace = state.workspaces.firstOrNull { it.id == timer.workspaceId }
        return StopRequirements.blockedReason(
            descriptionRequired = workspace?.descriptionRequired == true,
            description = description,
            requiredProps = state.extraFieldDefs.filter { it.required }.map { it.propName },
            extraValues = extraValues,
        )
    }

    /**
     * Stop in the notification opened the app instead of stopping, because the copy of the
     * timer stored on the phone misses a required description or field. That copy can be
     * behind (a timer started on Windows arrives without its extra fields), so the entry is
     * read from Notion first. Still missing: the running view says what to fill in and the
     * entry keeps running. Nothing missing after all: it is stopped, as the tap asked.
     */
    fun stopFromNotification(pageId: String) {
        val tappedAt = System.currentTimeMillis()
        accountScope.launch {
            // On a cold start the stored timer is put on screen first.
            withTimeoutOrNull(10_000L) {
                _uiState.first { it.settingsLoaded && it.activeTimer?.notionPageId == pageId }
            } ?: return@launch
            if (_uiState.value.isStopping || _uiState.value.activeTimer?.notionPageId != pageId) return@launch
            refreshActiveTimerFieldsIfRunning()
            val state = _uiState.value
            val timer = state.activeTimer ?: return@launch
            if (state.isStopping) return@launch
            // The workspace's own settings say what is required here: the fields' details
            // from Notion may not have loaded yet, and without them nothing would count.
            val workspace = state.workspaces.firstOrNull { it.id == timer.workspaceId }
            // Edits on screen that couldn't be saved yet count, and are saved with the stop.
            val description = shownDescription(state, timer)
            val extraEdits = state.unsavedExtrasOf(pageId)
            if (workspace != null && StopRequirements.valuesUnread(workspace, timer.extraValues)) {
                _uiState.update { it.copy(stopError = UiError.EXTRAS_FAILED) }
                return@launch
            }
            val blocked = StopRequirements.blockedReason(
                descriptionRequired = workspace?.descriptionRequired == true,
                description = description,
                requiredProps = workspace?.extraProps.orEmpty().filter { it.required }.map { it.propName },
                extraValues = state.extraValues + extraEdits,
            )
            if (blocked != null) {
                _uiState.update { it.copy(stopError = blocked) }
                return@launch
            }
            stopTimer(pendingDescription = description, pendingExtras = extraEdits, tappedAtMs = tappedAt)
        }
    }

    /**
     * @param pendingDescription the description as it stands in the running
     *   view's input, which may not have been saved yet.
     * @param pendingExtras extra fields changed there and not saved yet.
     */
    fun stopTimer(
        manualEndMs: Long? = null,
        pendingDescription: String? = null,
        pendingExtras: Map<String, String> = emptyMap(),
        tappedAtMs: Long = System.currentTimeMillis(),
    ) {
        val state = _uiState.value
        if (state.isStopping) return
        val timer = state.activeTimer ?: return
        if (mustReadFields(state, timer)) {
            _uiState.update { it.copy(isStopping = true, stopError = null) }
            accountScope.launch {
                val known = requiredFieldsKnown(timer)
                _uiState.update { it.copy(isStopping = false) }
                when {
                    // Stopped or replaced while the fields were being read.
                    _uiState.value.activeTimer?.notionPageId != timer.notionPageId -> Unit
                    !known -> _uiState.update { it.copy(stopError = UiError.EXTRAS_FAILED) }
                    else -> stopTimer(manualEndMs, pendingDescription, pendingExtras, tappedAtMs)
                }
            }
            return
        }
        val description = pendingDescription?.trim() ?: state.description

        val blocked = stopBlockedReason(state, timer, description, state.extraValues + pendingExtras)
        if (blocked != null) {
            _uiState.update { it.copy(stopError = blocked) }
            return
        }

        _uiState.update { it.copy(isStopping = true, stopError = null) }

        accountScope.launch {
            val stoppedPageId = timer.notionPageId
            val stoppedTitle = description
            // What was typed but not saved yet goes first. When that fails the entry stays running,
            // so nothing is lost. A deleted page is left to the stop itself, which reports it.
            val saved = saveDetails(stoppedPageId, description, pendingExtras)
            if (saved is SaveResult.Failed) {
                _uiState.update { it.copy(isStopping = false, stopError = saved.message) }
                return@launch
            }
            if (saved is SaveResult.Refused) _uiState.update { it.copy(error = saved.message) }
            when (val result = stopEntry(timer, tappedAtMs, manualEndMs)) {
                is StopResult.Success -> {
                    val remainingRunning = _uiState.value.runningTimers.filter { it.pageId != stoppedPageId }
                    _uiState.update { it.copy(isStopping = false, runningTimers = remainingRunning, stopError = null) }
                    if (remainingRunning.isNotEmpty()) {
                        loadRunningTimer(remainingRunning.first())
                    } else {
                        stopService()
                    }
                    loadRunningTimers()
                    loadRecentEntries()
                    syncServiceNotifications()
                }
                is StopResult.Deleted -> {
                    val remainingRunning = _uiState.value.runningTimers.filter { it.pageId != stoppedPageId }
                    _uiState.update { it.copy(isStopping = false, runningTimers = remainingRunning) }
                    showDeletedPage(stoppedPageId, stoppedTitle)
                    if (remainingRunning.isNotEmpty()) {
                        loadRunningTimer(remainingRunning.first())
                    } else {
                        stopService()
                    }
                }
                is StopResult.Failed -> {
                    _uiState.update { it.copy(isStopping = false, stopError = result.message) }
                }
            }
        }
    }

    /**
     * Stops the currently active timer, then runs [onStopped]. Used by the
     * "already running" confirmation flow ("+"/presets/shortcuts): the app
     * never keeps two timers running side by side, so starting a new one
     * while one is active always stops the old one first. [onStopped] is null when no new one follows.
     */
    private fun stopActiveAndThen(onStopped: (suspend () -> Unit)?) {
        if (!_uiState.value.running) {
            onStopped?.let { startNew(it) }
            return
        }
        if (_uiState.value.isStopping) return
        if (onStopped == null) accountScope.launch { stopActive() }
        else startNew { if (stopActive()) onStopped() }
    }

    /** Runs [start], which prepares the form and starts a timer; not while another one is starting. */
    private fun startNew(start: suspend () -> Unit) {
        if (preparingStart || _uiState.value.isStarting) return
        preparingStart = true
        accountScope.launch {
            try {
                start()
            } finally {
                preparingStart = false
            }
        }
    }

    /** Stops the active timer, with what was typed for it. False when it is still running, or was deleted. */
    private suspend fun stopActive(): Boolean {
        val tappedAt = System.currentTimeMillis()
        val asked = _uiState.value.activeTimer ?: return true
        if (mustReadFields(_uiState.value, asked)) {
            _uiState.update { it.copy(isStopping = true, stopError = null) }
            val known = requiredFieldsKnown(asked)
            _uiState.update { it.copy(isStopping = false) }
            if (!known) {
                _uiState.update { it.copy(stopError = UiError.EXTRAS_FAILED) }
                return false
            }
        }
        val state = _uiState.value
        val timer = state.activeTimer ?: return true
        // Another timer took its place while the fields were being read: that one goes on.
        if (timer.notionPageId != asked.notionPageId) return false
        // Same check as the Stop button: the entry keeps running, the new one isn't
        // started, and the running view says what to fill in.
        val description = shownDescription(state, timer)
        val extraEdits = state.unsavedExtrasOf(timer.notionPageId)
        val blocked = stopBlockedReason(state, timer, description.trim(), state.extraValues + extraEdits)
        if (blocked != null) {
            _uiState.update { it.copy(stopError = blocked) }
            return false
        }
        _uiState.update { it.copy(isStopping = true, stopError = null) }
        // What was typed but not written yet goes to Notion first.
        val saved = saveDetails(timer.notionPageId, description, extraEdits)
        if (saved is SaveResult.Failed) {
            _uiState.update { it.copy(isStopping = false, stopError = saved.message) }
            return false
        }
        if (saved is SaveResult.Refused) _uiState.update { it.copy(error = saved.message) }
        val result = stopEntry(timer, tappedAt, pickedEndOf(timer.notionPageId))
        _uiState.update { it.copy(isStopping = false) }
        when (result) {
            is StopResult.Success -> {
                stopService()
                loadRunningTimers()
                loadRecentEntries()
                return true
            }
            is StopResult.Deleted -> {
                stopService()
                showDeletedPage(timer.notionPageId, null)
            }
            is StopResult.Failed -> {
                _uiState.update { it.copy(stopError = result.message) }
            }
        }
        return false
    }

    /**
     * Moves the running entry's start. False when nothing was changed: the time can't be read,
     * or it lies in the future (a message says so), as on Windows.
     */
    fun updateStartTime(newStartISO: String): Boolean {
        // Being stopped: the entry has its times by now.
        if (_uiState.value.isStopping) return false
        val timer = _uiState.value.activeTimer ?: return false
        val (moved, parsedMs) = RunningClock.withNewStart(timer, newStartISO) ?: return false
        val updated = moved.copy(startUnsaved = timer.propertyMap.timeEntryDateProp.isNotBlank())
        if (RunningClock.startsInFuture(parsedMs, System.currentTimeMillis())) {
            _uiState.update { it.copy(error = UiError.START_IN_FUTURE) }
            return false
        }
        tickStartMs = parsedMs
        // A valid start answers the "can't be in the future" message, if it is still showing.
        if (_uiState.value.error == UiError.START_IN_FUTURE) clearError()
        _uiState.update { it.copy(activeTimer = updated, elapsedSeconds = RunningClock.elapsedSeconds(parsedMs, System.currentTimeMillis())) }
        // The on-screen counter and the notification count from the start they were given,
        // so restart the counter and tell the notification (its Stop writes the end time).
        startTicking(parsedMs)
        syncServiceNotifications()
        accountScope.launch {
            storeActiveTimer(timer.notionPageId)
            if (timer.propertyMap.timeEntryDateProp.isBlank()) return@launch
            val pageId = timer.notionPageId
            when (val result = writingEntry { entryWriter.moveStart(timer.toWrite(), newStartISO) }) {
                EntryResult.Done -> {
                    _uiState.update { now ->
                        val current = now.activeTimer?.takeIf { it.notionPageId == pageId && it.rawStart == newStartISO }
                            ?: return@update now.copy(
                                // Another timer is shown by now: the list still has the old start.
                                runningTimers = now.runningTimers.map { if (it.pageId == pageId) it.copy(startISO = newStartISO) else it },
                            )
                        now.copy(activeTimer = current.copy(startUnsaved = false))
                    }
                    storeActiveTimer(pageId)
                }
                EntryResult.StoppedElsewhere -> {
                    if (_uiState.value.activeTimer?.notionPageId == pageId) stopService()
                    finishStoppedElsewhere(pageId)
                    loadRunningTimers()
                    loadRecentEntries()
                }
                is EntryResult.Failed -> when {
                    !isPageDeletedError(result.error.message) ->
                        _uiState.update { it.copy(error = uiError(UiError.UPDATE_FAILED, result.error)) }
                    _uiState.value.activeTimer?.notionPageId == pageId -> showDeletedPage(pageId, timer.description)
                }
                EntryResult.Outdated, EntryResult.EndBeforeStart -> Unit
            }
        }
        return true
    }

    /**
     * Catches up with a Stop tapped on the notification while the app was in
     * the background. The service reports that with a broadcast only the
     * visible activity receives, so the screen kept showing the timer as
     * running, and stopping it again from there overwrote the end time the
     * notification had already written. The service clears the stored active
     * timer once Notion has the stop, so a running timer with nothing stored
     * behind it was stopped elsewhere.
     */
    fun reconcileActiveTimer() {
        accountScope.launch {
            if (_uiState.value.isStopping || _uiState.value.isStarting) return@launch
            val active = _uiState.value.activeTimer
            if (!session.isSignedIn()) return@launch
            val stored = settingsRepo.getActiveTimer()
            if (active == null) {
                // Started on Windows while this screen was away (TimerPushService stored it).
                if (stored != null) {
                    showActiveTimerFromElsewhere(stored)
                    checkActiveTimerStillRunning()
                }
                return@launch
            }
            if (stored != null) {
                // Switched or changed on Windows while this screen was away. A timer picked up here is shown
                // just before it is stored, so look twice before taking the stored one.
                if (stored != active) {
                    delay(1_000L)
                    val now = _uiState.value
                    val latest = settingsRepo.getActiveTimer()
                    if (latest != null && !now.isStopping && !now.isStarting &&
                        now.activeTimer == active && latest != active
                    ) showActiveTimerFromElsewhere(latest)
                }
                // It may have been stopped elsewhere: stopping it here again would overwrite its end time.
                checkActiveTimerStillRunning()
                return@launch
            }
            if (_uiState.value.activeTimer?.notionPageId != active.notionPageId) return@launch
            handleTimerStoppedFromService(active.notionPageId)
        }
    }

    /**
     * The active timer was started or changed on another device while this screen is open
     * (TimerPushService has stored it and shown its notification): show it here too.
     */
    fun onActiveTimerChangedElsewhere() {
        accountScope.launch {
            if (_uiState.value.isStopping || _uiState.value.isStarting) return@launch
            val stored = settingsRepo.getActiveTimer() ?: return@launch
            if (stored != _uiState.value.activeTimer) showActiveTimerFromElsewhere(stored)
        }
    }

    private suspend fun showActiveTimerFromElsewhere(timer: ActiveTimer) {
        // Just stopped here: its stored copy is about to be cleared, never bring it back.
        if (recentlyStopped.containsKey(timer.notionPageId)) return
        val workspace = _uiState.value.workspaces.firstOrNull { it.id == timer.workspaceId } ?: return
        val startMs = RunningClock.withNewStart(timer, timer.rawStart)?.second ?: return
        saveEditsBeforeSwitchTo(timer.notionPageId)
        // The description was changed elsewhere: an older one kept here must not be sent later.
        if (_uiState.value.activeTimer?.let { it.notionPageId == timer.notionPageId && it.description != timer.description } == true) {
            descriptionDraft = null
        }
        tickStartMs = startMs
        _uiState.update { state ->
            state.copy(
                running = true,
                activeTimer = timer,
                selectedWorkspaceId = timer.workspaceId,
                selectedProjectId = timer.projectId,
                description = timer.description,
                extraValues = timer.extraValues,
                elapsedSeconds = RunningClock.elapsedSeconds(startMs, System.currentTimeMillis()),
            )
        }
        startTicking(startMs)
        loadExtraFieldDefsAndWait(workspace)
        // The message that brought this timer here has no extra fields; without them Stop would
        // say that required fields are missing.
        refreshActiveTimerFieldsIfRunning()
        loadRunningTimers()
    }

    fun handleTimerStoppedFromService(stoppedPageId: String? = null) {
        val state = _uiState.value
        val stopped = stoppedPageId ?: state.activeTimer?.notionPageId
        stopped?.let { markStopped(it) }
        val remaining = state.runningTimers.filter { it.pageId != stopped }
        _uiState.update { it.copy(runningTimers = remaining) }
        // Another timer may be on screen by now; it keeps running.
        if (stopped != null && state.activeTimer?.notionPageId == stopped) {
            // What was typed for it still goes to that entry.
            saveEditsOf(stopped)
            entryWriter.forget(stopped)
            _uiState.update { it.copy(isStopping = false) }
            showIdle()
            if (remaining.isNotEmpty() && !preparingStart) loadRunningTimer(remaining.first())
        }
        loadRunningTimers()
        loadRecentEntries()
        syncServiceNotifications()
    }

    suspend fun loadRunningTimersSuspending() {
        val state = _uiState.value
        if (!state.signedIn || state.workspaces.isEmpty()) return

        _uiState.update { it.copy(runningTimersLoading = true) }

        // The flag is cleared in a finally: left set by an unexpected failure it
        // would turn every later refresh (manual and periodic alike) into an
        // immediate no-op, with nothing on screen to say why.
        try {
            val allRunning = mutableListOf<RunningTimerInfo>()
            var failure: Throwable? = null
            for (ws in state.workspaces) {
                val pm = ws.propertyMap
                if (ws.timeEntriesDbId.isBlank() || pm.timeEntryStatusProp.isBlank() ||
                    pm.timeEntryStatusRunning.isBlank()) continue
                val result = notionCall {
                    notionRepo.fetchRunningTimers(
                        ws.timeEntriesDbId, pm.timeEntryStatusProp,
                        pm.timeEntryStatusRunning, pm.timeEntryDateProp
                    )
                }
                if (result.isFailure) {
                    // Keep previously fetched running timers for this workspace, and
                    // report it: a query that failed used to be indistinguishable
                    // from a workspace with nothing running.
                    failure = result.exceptionOrNull()
                    android.util.Log.e(
                        "TimerViewModel", "Could not load running timers for ${ws.name}", failure
                    )
                    val prevForWs = state.runningTimers.filter { it.workspaceId == ws.id }
                    allRunning.addAll(prevForWs)
                } else {
                    result.getOrThrow().forEach { res ->
                        allRunning.add(RunningTimerInfo(
                            pageId = res.pageId,
                            title = res.title,
                            startISO = res.startISO,
                            url = res.url,
                            workspaceId = ws.id,
                            workspaceName = ws.name,
                            propertyMap = pm
                        ))
                    }
                }
            }
            allRunning.sortByDescending { it.startISO }
            val visibleRunning = withoutRecentlyStopped(allRunning)
            // Merge deltas into the existing list instead of replacing it wholesale, so
            // entries that are still running keep their identity/position (no flicker or
            // momentary disappearance while switching timers).
            _uiState.update { it.copy(
                runningTimers = mergeById(it.runningTimers, visibleRunning) { r -> r.pageId },
                runningTimersError = failure?.let { err -> uiError(UiError.RUNNING_TIMERS_FAILED, err) }
            ) }
            syncServiceNotifications()
            val updatedState = _uiState.value
            if (!updatedState.running && updatedState.activeTimer == null && !updatedState.isStarting && !preparingStart &&
                visibleRunning.isNotEmpty()
            ) {
                loadRunningTimer(visibleRunning.first())
            }
        } finally {
            _uiState.update { it.copy(runningTimersLoading = false) }
        }
    }

    fun loadRunningTimers() {
        if (_uiState.value.runningTimersLoading) return
        accountScope.launch {
            loadRunningTimersSuspending()
        }
    }

    fun loadRecentEntries() {
        val state = _uiState.value
        if (!state.signedIn ||
            state.workspaces.isEmpty() || state.recentEntriesLoading) return

        _uiState.update { it.copy(recentEntriesLoading = true) }

        accountScope.launch {
            val allRecent = mutableListOf<RecentEntryInfo>()
            var anyFailed = false
            for (ws in state.workspaces) {
                val pm = ws.propertyMap
                if (ws.timeEntriesDbId.isBlank() || pm.timeEntryStatusProp.isBlank() ||
                    pm.timeEntryStatusDone.isBlank()) continue
                notionCall {
                    notionRepo.fetchRecentEntries(
                        ws.timeEntriesDbId, pm.timeEntryStatusProp,
                        pm.timeEntryStatusDone, pm.timeEntryDateProp
                    )
                }.onFailure { anyFailed = true }.getOrDefault(emptyList()).forEach { result ->
                    allRecent.add(RecentEntryInfo(
                        pageId = result.pageId,
                        title = result.title,
                        startISO = result.startISO,
                        endISO = result.endISO,
                        url = result.url,
                        workspaceId = ws.id,
                        workspaceName = ws.name,
                        propertyMap = pm
                    ))
                }
            }
            allRecent.sortByDescending { it.endISO ?: it.startISO ?: "" }
            val top = allRecent.take(15)
            // Merge deltas (keeping existing entries' identity), then re-apply the
            // recent ordering so newly completed entries surface without a full reload.
            _uiState.update { state ->
                val topIds = top.map { it.pageId }.toSet()
                val merged = mergeById(state.recentEntries, top) { r -> r.pageId }
                    .filter { it.pageId in topIds }
                    .sortedByDescending { it.endISO ?: it.startISO ?: "" }
                state.copy(
                    recentEntriesLoading = false,
                    recentEntries = merged,
                    recentEntriesFailed = RecentEntriesLoad.failed(anyFailed, merged.size)
                )
            }
        }
    }

    fun confirmDelete(pageId: String, title: String, isRunning: Boolean) {
        _uiState.update { it.copy(deleteConfirmInfo = DeleteConfirmInfo(pageId, title, isRunning)) }
    }

    fun cancelDelete() {
        _uiState.update { it.copy(deleteConfirmInfo = null) }
    }

    fun deleteEntry() {
        val info = _uiState.value.deleteConfirmInfo ?: return
        _uiState.update { it.copy(deleteConfirmInfo = null) }

        accountScope.launch {
            notionCall { notionRepo.deletePage(info.pageId) }
                .onSuccess {
                    markStopped(info.pageId)
                    val isActiveTimer = _uiState.value.activeTimer?.notionPageId == info.pageId
                    when {
                        isActiveTimer -> {
                            stopService()
                            clearStopped(info.pageId)
                            _uiState.update { it.copy(runningTimers = it.runningTimers.filter { r -> r.pageId != info.pageId }) }
                        }
                        info.isRunning -> {
                            _uiState.update { it.copy(runningTimers = it.runningTimers.filter { r -> r.pageId != info.pageId }) }
                        }
                        else -> {
                            _uiState.update { it.copy(recentEntries = it.recentEntries.filter { r -> r.pageId != info.pageId }) }
                        }
                    }
                    loadRunningTimers()
                    loadRecentEntries()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(error = uiError(UiError.DELETE_FAILED, err)) }
                }
        }
    }

    fun loadRunningTimer(rt: RunningTimerInfo) {
        val state = _uiState.value
        // The timer on screen is being stopped, or a new one is being started: that is finished first.
        if (state.isStopping || state.isStarting || preparingStart) return
        val workspace = state.workspaces.firstOrNull { it.id == rt.workspaceId } ?: return
        saveEditsBeforeSwitchTo(rt.pageId)
        // A start picked for it earlier that Notion never got is still the right one.
        val unsavedStart = entryWriter.unsavedStart(rt.pageId)
        val startISO = unsavedStart ?: rt.startISO

        // If another timer was active in UI, put it back in the list (it still runs in Notion)
        val previouslyActive = if (state.running && state.activeTimer != null) {
            RunningTimerInfo(
                pageId = state.activeTimer.notionPageId,
                title = state.activeTimer.description,
                startISO = state.activeTimer.roundedStart,
                workspaceId = state.activeTimer.workspaceId,
                workspaceName = state.workspaces.firstOrNull { it.id == state.activeTimer.workspaceId }?.name ?: "",
                propertyMap = state.activeTimer.propertyMap
            )
        } else null

        tickJob?.cancel()

        val startMs = runCatching { parseIso(startISO) }.getOrElse { System.currentTimeMillis() }
        val titleStartMs = runCatching { parseIso(rt.startISO) }.getOrDefault(startMs)
        // A title this app generated for an empty description reads back as an
        // empty description, so the input is never pre-filled with a date.
        val description = if (isFallbackDescription(rt.title, titleStartMs, state.dateFormat)) "" else rt.title

        val timer = ActiveTimer(
            notionPageId = rt.pageId,
            roundedStart = startISO,
            rawStart = startISO,
            startUnsaved = unsavedStart != null,
            workspaceId = rt.workspaceId,
            projectId = null,
            projectName = "",
            description = description,
            propertyMap = rt.propertyMap
        )

        // Switch foreground service to show the loaded timer
        runCatching {
            app.startForegroundService(
                TimerForegroundService.buildStartIntent(app, timer, workspace.name, workspace.roundingMinutes, workspace.color)
            )
        }.onFailure { e ->
            android.util.Log.e("TimerViewModel", "Failed to start foreground service on loadRunningTimer", e)
        }

        tickStartMs = startMs

        val others = state.runningTimers.filter { it.pageId != rt.pageId }.toMutableList()
        if (previouslyActive != null) others.add(previouslyActive)

        _uiState.update { it.copy(
            running = true,
            activeTimer = timer,
            elapsedSeconds = 0L,
            runningTimers = others,
            description = description,
            selectedWorkspaceId = rt.workspaceId,
            stopError = null
        )}
        startTicking(startMs)
        accountScope.launch { storeActiveTimer(timer.notionPageId) }
        selectWorkspace(rt.workspaceId)
        syncServiceNotifications()

        // The running-timers list only carries title/start/url, so fetch the page's
        // full properties to restore its connected project and extra field values.
        accountScope.launch { refreshActiveTimerFieldsFromNotion(rt.pageId, workspace, rt.propertyMap) }
    }

    /**
     * Retries a Notion call up to [attempts] times with a short delay between tries.
     * Adopting a timer fires several Notion calls at once (running timers, recent
     * entries, this device's own workspace schema fetch, and this call's page
     * properties + schema fetch), a single transient failure or momentary rate
     * limit among them shouldn't leave extra field values blank until the next
     * scheduled sync. Returns null once every attempt has failed.
     */
    private suspend fun <T> retryNotionCall(attempts: Int = 3, block: suspend () -> T): T? {
        repeat(attempts) { attempt ->
            val result = notionCall { block() }
            if (result.isSuccess) return result.getOrNull()
            if (attempt < attempts - 1) delay(1000L * (attempt + 1))
        }
        return null
    }

    /**
     * Re-reads the active timer's connected project and extra field values straight
     * from its Notion page, so Notion stays the source of truth instead of whatever
     * was last cached locally (e.g. if the page was edited directly in Notion, or
     * from another device, while this device had it loaded). Called when a running
     * timer is first loaded, and on every subsequent sync (manual refresh, 60s
     * auto-refresh) while it's still the active one.
     */
    private suspend fun refreshActiveTimerFieldsFromNotion(pageId: String, workspace: Workspace, propertyMap: PropertyMap) {
        val writesBefore = entryWriteCount
        val props = retryNotionCall { notionRepo.fetchPageProperties(pageId) } ?: return
        if (_uiState.value.activeTimer?.notionPageId != pageId) return

        val relProp = propertyMap.timeEntryRelationProp
        val projectId = relProp.takeIf { it.isNotBlank() }
            ?.let { NotionValues.parse(props.objOrNull(it), "relation") }
            ?.split(",")?.firstOrNull { it.isNotBlank() }
        val projectName = if (projectId != null && workspace.projectsDbId.isNotBlank()) {
            notionCall { notionRepo.fetchDatabasePages(workspace.projectsDbId) }.getOrDefault(emptyList())
                .firstOrNull { it.id == projectId }?.name ?: ""
        } else ""

        // workspace.extraProps[].type is not a reliable source of the real Notion
        // property type (it's never populated on save); fetch the live schema,
        // same as loadExtraFieldDefs does, to know how to parse each value. If the
        // schema still can't be fetched after retrying, bail out entirely instead
        // of falling back to an empty schema: every extra value would then parse
        // as blank (prop.type is never populated either) and overwrite whatever
        // correct values were already showing; a stale-but-right value beats a
        // freshly-wrong one.
        val extraValues = if (workspace.extraProps.isEmpty() || workspace.timeEntriesDbId.isBlank()) {
            emptyMap()
        } else {
            val schema = retryNotionCall { notionRepo.getDatabaseSchema(workspace.timeEntriesDbId) } ?: return
            workspace.extraProps.associate { prop ->
                val type = schema[prop.propName]?.type ?: prop.type
                prop.propName to NotionValues.parse(props.objOrNull(prop.propName), type)
            }
        }

        // Something was saved meanwhile: what was read may be from before it. The next refresh has it.
        if (entryWriteCount != writesBefore) return
        val updatedTimer = _uiState.value.activeTimer?.takeIf { it.notionPageId == pageId }
            ?.copy(projectId = projectId, projectName = projectName, extraValues = extraValues) ?: return

        _uiState.update { it.copy(
            activeTimer = updatedTimer,
            selectedProjectId = projectId,
            extraValues = extraValues
        )}
        settingsRepo.saveActiveTimer(updatedTimer)
    }

    /** Refetches the active timer's fields from Notion, if there is one. Safe to call
     *  from any sync path (manual refresh, periodic auto-refresh). */
    private suspend fun refreshActiveTimerFieldsIfRunning() {
        val state = _uiState.value
        val timer = state.activeTimer ?: return
        val workspace = state.workspaces.firstOrNull { it.id == timer.workspaceId } ?: return
        refreshActiveTimerFieldsFromNotion(timer.notionPageId, workspace, timer.propertyMap)
    }

    fun stopOtherRunningTimer(rt: RunningTimerInfo) {
        // Shown since the list was drawn: then it is stopped like any timer on screen.
        if (_uiState.value.activeTimer?.notionPageId == rt.pageId) {
            val state = _uiState.value
            stopTimer(
                manualEndMs = pickedEndOf(rt.pageId),
                pendingDescription = state.activeTimer?.let { shownDescription(state, it) },
                pendingExtras = state.unsavedExtrasOf(rt.pageId),
            )
            return
        }
        val tappedAt = System.currentTimeMillis()
        accountScope.launch {
            val entry = EntryToWrite(rt.pageId, rt.propertyMap, rt.startISO, roundingMinutes = roundingOf(rt.workspaceId))
            when (val result = entryWriter.stop(entry, tappedAt)) {
                is EntryResult.Failed -> _uiState.update { it.copy(error = uiError(UiError.STOP_FAILED, result.error)) }
                else -> {
                    // Picked from the list while it was being stopped.
                    if (_uiState.value.activeTimer?.notionPageId == rt.pageId) stopService()
                    if (result == EntryResult.StoppedElsewhere) finishStoppedElsewhere(rt.pageId) else clearStopped(rt.pageId)
                    _uiState.update { it.copy(runningTimers = it.runningTimers.filter { t -> t.pageId != rt.pageId }) }
                    loadRunningTimers()
                    loadRecentEntries()
                }
            }
        }
    }

    private var pendingActionAfterWarning: (() -> Unit)? = null

    fun onConfirmAlreadyRunning() {
        _uiState.update { it.copy(showAlreadyRunningWarning = false) }
        val action = pendingActionAfterWarning
        pendingActionAfterWarning = null
        action?.invoke()
    }

    fun onCancelAlreadyRunning() {
        _uiState.update { it.copy(showAlreadyRunningWarning = false) }
        pendingActionAfterWarning = null
    }

    // Only reachable while a timer is running; stops it (via the confirmation
    // dialog) and drops back to the idle form so a fresh timer can be composed.
    fun onPlusButtonClicked() {
        if (!_uiState.value.running) return
        pendingActionAfterWarning = {
            stopActiveAndThen(null)
        }
        _uiState.update { it.copy(showAlreadyRunningWarning = true) }
    }

    fun applyPreset(workspaceId: String, preset: Preset) {
        val action: suspend () -> Unit = action@{
            val state = _uiState.value
            val workspace = state.workspaces.firstOrNull { it.id == workspaceId } ?: return@action
            if (state.selectedWorkspaceId != workspaceId) {
                _uiState.update { it.copy(
                    selectedWorkspaceId = workspaceId,
                    extraFieldDefs = emptyList(),
                    // A field with the same name in the other workspace is another field.
                    extraValues = emptyMap(),
                    extrasLoading = workspace.extraProps.isNotEmpty()
                )}
                settingsRepo.saveLastWorkspaceId(workspaceId)
            }
            // startTimer() only writes a property if it has a loaded def for it, so
            // this must be awaited before merging the preset's values in; otherwise,
            // if defs for this workspace are still loading (e.g. a shortcut/preset
            // fired right after launch, before the workspace's own selectWorkspace()
            // load finished), the preset's defaults would silently be dropped.
            if (_uiState.value.extraFieldDefs.isEmpty() && workspace.extraProps.isNotEmpty()) {
                loadExtraFieldDefsAndWait(workspace)
            }
            // Another workspace was picked while the fields were loading: the preset isn't for that one.
            if (_uiState.value.selectedWorkspaceId != workspaceId) return@action
            // Without the fields the preset's values can't be written.
            if (_uiState.value.extrasFailed) {
                _uiState.update { it.copy(error = UiError.EXTRAS_FAILED) }
                return@action
            }
            _uiState.update { it.copy(
                description = preset.pageTitle,
                selectedProjectId = null,
                extraValues = it.extraValues.toMutableMap().also { map ->
                    preset.extraValues.forEach { (k, v) -> map[k] = v }
                }
            )}
            startTimer()
        }

        if (_uiState.value.running) {
            pendingActionAfterWarning = {
                stopActiveAndThen { action() }
            }
            _uiState.update { it.copy(showAlreadyRunningWarning = true) }
        } else {
            startNew(action)
        }
    }

    fun applyPresetById(workspaceId: String, presetId: String) {
        val state = _uiState.value
        // Cold start: workspaces not loaded yet. Queue the request; loadInitialState()
        // applies it once the data is available (fixes home-screen shortcuts).
        if (state.workspaces.isEmpty()) {
            pendingPreset = workspaceId to presetId
            return
        }
        val workspace = state.workspaces.firstOrNull { it.id == workspaceId } ?: return
        val preset = workspace.presets.firstOrNull { it.id == presetId } ?: return
        
        accountScope.launch {
            loadRunningTimersSuspending()
            applyPreset(workspaceId, preset)
        }
    }

    /**
     * "Play" on a recent entry: starts a new timer in the same workspace, with
     * the same description, connected project and extra field values as that
     * entry, but starting now, with no end. Mirrors applyPreset's flow, except
     * the project/extra values are read from the source Notion page (its own
     * schema-backed source of truth) rather than from a saved preset.
     */
    fun startFromRecentEntry(entry: RecentEntryInfo) {
        val action: suspend () -> Unit = action@{
            val state = _uiState.value
            val workspace = state.workspaces.firstOrNull { it.id == entry.workspaceId }
            if (workspace != null) {
                if (state.selectedWorkspaceId != entry.workspaceId) {
                    _uiState.update { it.copy(
                        selectedWorkspaceId = entry.workspaceId,
                        extraFieldDefs = emptyList(),
                        extraValues = emptyMap(),
                        extrasLoading = workspace.extraProps.isNotEmpty()
                    )}
                    settingsRepo.saveLastWorkspaceId(entry.workspaceId)
                }
                // Also (re)load when the workspace is already selected but its fields
                // never made it in: startTimer() only writes properties it has a
                // definition for, so the restored values would be dropped otherwise.
                if (workspace.extraProps.isNotEmpty() &&
                    (_uiState.value.selectedWorkspaceId != workspace.id || _uiState.value.extraFieldDefs.isEmpty())
                ) {
                    loadExtraFieldDefsAndWait(workspace)
                }

                // Another workspace was picked while the fields were loading: the entry isn't for that one.
                if (_uiState.value.selectedWorkspaceId != entry.workspaceId) return@action
                if (_uiState.value.extrasFailed) {
                    _uiState.update { it.copy(error = UiError.EXTRAS_FAILED) }
                    return@action
                }

                val startMs = entry.startISO?.let { iso -> runCatching { parseIso(iso) }.getOrNull() }
                    ?: System.currentTimeMillis()
                // A title this app generated for an empty description reads back as an
                // empty description, so the input is never pre-filled with a date.
                val description = if (isFallbackDescription(entry.title, startMs, state.dateFormat)) "" else entry.title
                _uiState.update { it.copy(description = description) }

                // Restore the connected project and extra field values straight from the
                // source page, matching the current database schema (same approach as
                // refreshActiveTimerFieldsFromNotion for an already-running timer).
                val props = notionCall { notionRepo.fetchPageProperties(entry.pageId) }.getOrNull()
                if (props != null) {
                    val relProp = workspace.propertyMap.timeEntryRelationProp
                    val projectId = relProp.takeIf { it.isNotBlank() }
                        ?.let { NotionValues.parse(props.objOrNull(it), "relation") }
                        ?.split(",")?.firstOrNull { it.isNotBlank() }

                    // The stored extraProps[].type is not a reliable source of the real
                    // Notion type, so the live schema decides how each value is parsed.
                    // Without it every value would parse as blank and overwrite the
                    // defaults that were just loaded, so the values are left alone.
                    val schema = if (workspace.extraProps.isNotEmpty() && workspace.timeEntriesDbId.isNotBlank()) {
                        retryNotionCall { notionRepo.getDatabaseSchema(workspace.timeEntriesDbId) }
                    } else emptyMap()
                    if (schema != null) {
                        val extraValues = workspace.extraProps.associate { prop ->
                            val type = schema[prop.propName]?.type ?: prop.type
                            prop.propName to NotionValues.parse(props.objOrNull(prop.propName), type)
                        }
                        _uiState.update { it.copy(selectedProjectId = projectId, extraValues = extraValues) }
                    } else {
                        _uiState.update { it.copy(selectedProjectId = projectId) }
                    }
                }
                if (_uiState.value.selectedWorkspaceId != entry.workspaceId) return@action
                startTimer()
            }
        }

        if (_uiState.value.running) {
            pendingActionAfterWarning = {
                stopActiveAndThen { action() }
            }
            _uiState.update { it.copy(showAlreadyRunningWarning = true) }
        } else {
            startNew(action)
        }
    }

    private fun startTicking(startMs: Long) {
        tickJob?.cancel()
        tickJob = accountScope.launch {
            while (true) {
                val elapsed = RunningClock.elapsedSeconds(startMs, System.currentTimeMillis())
                _uiState.update { it.copy(elapsedSeconds = elapsed) }
                delay(1000L)
            }
        }
    }

    private fun stopService() {
        app.stopService(Intent(app, TimerForegroundService::class.java))
    }

    /**
     * Notion property values for a new entry's extra fields. An empty one is left out, so Notion
     * applies whatever default the database has.
     */
    private fun buildExtraNotionValues(defs: List<ExtraFieldDef>, values: Map<String, String>): Map<String, Any?> =
        defs.mapNotNull { def -> NotionValues.build(def.type, values[def.propName] ?: "")?.let { def.propName to it } }.toMap()

    /**
     * Merges [incoming] into [current] keyed by [id]: existing entries keep their
     * position and are updated in place, entries no longer present are dropped, and
     * genuinely new entries are appended. Avoids clearing/reloading the whole list.
     */
    private fun <T> mergeById(current: List<T>, incoming: List<T>, id: (T) -> String): List<T> {
        val incomingById = incoming.associateBy(id)
        val merged = current.filter { incomingById.containsKey(id(it)) }
            .map { incomingById.getValue(id(it)) }
        val existingIds = merged.map(id).toSet()
        return merged + incoming.filter { id(it) !in existingIds }
    }

    // --- Utilities (ported from JS) ---

    // Seconds are dropped so an entry's start/end read as whole minutes, the
    // same as the desktop app writes them (it always emits ":00").
    private fun toNotionDateTime(ms: Long): String {
        val odt = Instant.ofEpochMilli(ms).atZone(ZoneId.systemDefault())
            .withSecond(0).withNano(0)
        return DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(odt)
    }

    private fun parseIso(iso: String): Long =
        java.time.OffsetDateTime.parse(iso).toInstant().toEpochMilli()

    private fun formatDate(ms: Long, dateFormat: String): String {
        val cal = java.util.Calendar.getInstance().apply { timeInMillis = ms }
        val day = cal.get(java.util.Calendar.DAY_OF_MONTH)
        val month = cal.get(java.util.Calendar.MONTH) + 1
        val year = cal.get(java.util.Calendar.YEAR)
        return when (dateFormat) {
            "MM/DD/YYYY" -> "%02d/%02d/%04d".format(month, day, year)
            "YYYY-MM-DD" -> "%04d-%02d-%02d".format(year, month, day)
            else -> "%02d/%02d/%04d".format(day, month, year)
        }
    }

    /**
     * The page title written to Notion when the description is left empty: the
     * entry's own start date, in the format chosen in Settings. The description
     * input itself is never pre-filled with it; the fallback only ever exists
     * on the Notion page.
     */
    private fun fallbackDescription(startMs: Long, dateFormat: String): String =
        formatDate(startMs, dateFormat)

    /**
     * True when [title] is a title this app generated for an empty description
     * on [startMs]. Every date format is checked, not just the current one, so a
     * title written before the setting was changed is still recognised.
     */
    private fun isFallbackDescription(title: String, startMs: Long, dateFormat: String): Boolean {
        val trimmed = title.trim()
        if (trimmed.isBlank()) return false
        return (DATE_FORMATS + dateFormat).any { formatDate(startMs, it) == trimmed }
    }

    private var presetFieldsJob: Job? = null

    /** Opens the preset editor on a new preset, starting from the timer form: its workspace,
     *  description and field values, so "save what I'm doing as a preset" stays one step. */
    fun openNewPreset() {
        val state = _uiState.value
        val workspaceId = state.selectedWorkspaceId ?: state.workspaces.firstOrNull()?.id ?: return
        val fromForm = workspaceId == state.selectedWorkspaceId
        openPresetEditor(
            PresetEditor(
                presetId = null,
                workspaceId = workspaceId,
                pageTitle = if (fromForm) state.description else "",
                extraValues = if (fromForm) state.extraValues else emptyMap()
            )
        )
    }

    fun openEditPreset(workspaceId: String, presetId: String) {
        val preset = _uiState.value.workspaces.firstOrNull { it.id == workspaceId }
            ?.presets?.firstOrNull { it.id == presetId } ?: return
        openPresetEditor(
            PresetEditor(
                presetId = presetId,
                workspaceId = workspaceId,
                name = preset.name,
                pageTitle = preset.pageTitle,
                extraValues = preset.extraValues
            )
        )
    }

    /** Picks the workspace of a new preset; its fields replace the previous workspace's. */
    fun setPresetEditorWorkspace(workspaceId: String) {
        val editor = _uiState.value.presetEditor ?: return
        if (editor.presetId != null || editor.workspaceId == workspaceId) return
        openPresetEditor(editor.copy(workspaceId = workspaceId, extraValues = emptyMap()))
    }

    fun updatePresetEditor(name: String? = null, pageTitle: String? = null) {
        _uiState.update { s ->
            s.copy(presetEditor = s.presetEditor?.let { e ->
                e.copy(name = name ?: e.name, pageTitle = pageTitle ?: e.pageTitle)
            })
        }
    }

    fun setPresetEditorExtra(propName: String, value: String) {
        _uiState.update { s ->
            s.copy(presetEditor = s.presetEditor?.let { e -> e.copy(extraValues = e.extraValues + (propName to value)) })
        }
    }

    /** Removes the preset open in the editor and closes it. */
    fun deletePresetEditor() {
        val editor = _uiState.value.presetEditor ?: return
        val presetId = editor.presetId ?: return
        deletePreset(editor.workspaceId, presetId)
        closePresetEditor()
    }

    fun closePresetEditor() {
        presetFieldsJob?.cancel()
        _uiState.update { it.copy(presetEditor = null) }
    }

    /** Saves the editor's preset: a new one goes at the end of its workspace's list, an edited
     *  one keeps its place. The name is what the preset chip shows, so it's required. */
    fun savePresetEditor() {
        val editor = _uiState.value.presetEditor ?: return
        val title = editor.name.trim()
        if (title.isBlank()) return
        if (_uiState.value.workspaces.none { it.id == editor.workspaceId }) return
        val preset = Preset(
            id = editor.presetId ?: java.util.UUID.randomUUID().toString(),
            name = title,
            pageTitle = editor.pageTitle.trim(),
            extraValues = editor.extraValues
        )
        editPresets(editor.workspaceId) { presets ->
            // One that was deleted on another device while it was edited here comes back with the edit.
            if (presets.none { it.id == preset.id }) presets + preset
            else presets.map { if (it.id == preset.id) preset else it }
        }
        closePresetEditor()
    }

    private fun openPresetEditor(editor: PresetEditor) {
        val workspace = _uiState.value.workspaces.firstOrNull { it.id == editor.workspaceId } ?: return
        presetFieldsJob?.cancel()
        _uiState.update {
            it.copy(presetEditor = editor.copy(
                fieldDefs = emptyList(),
                fieldsLoading = workspace.extraProps.isNotEmpty(),
                fieldsError = null
            ))
        }
        presetFieldsJob = accountScope.launch {
            val result = buildExtraFieldDefs(workspace)
            _uiState.update { s ->
                val e = s.presetEditor
                if (e == null || e.workspaceId != workspace.id) s
                else s.copy(presetEditor = e.copy(
                    fieldDefs = result?.defs ?: emptyList(),
                    fieldsLoading = false,
                    fieldsError = result?.error ?: if (result == null) "extras_load_failed" else null
                ))
            }
        }
    }

    fun deletePreset(workspaceId: String, presetId: String) {
        editPresets(workspaceId) { presets -> presets.filter { it.id != presetId } }
    }

    /** Moves a workspace's preset from place [from] to [to] (dragged in Manage presets). */
    fun movePreset(workspaceId: String, from: Int, to: Int) {
        editPresets(workspaceId) { presets -> presets.moved(from, to) }
    }

    /**
     * Applies a preset edit made from the timer screen. The change is shown at
     * once, then applied to the *stored* workspaces rather than to this
     * screen's copy: writing the copy back undid anything a sync had pulled in
     * since it was loaded, and, with the timestamp bumped, pushed that older
     * list over the newer one on every other device.
     */
    private fun editPresets(workspaceId: String, transform: (List<Preset>) -> List<Preset>) {
        val apply = { list: List<Workspace> ->
            list.map { ws -> if (ws.id == workspaceId) ws.copy(presets = transform(ws.presets)) else ws }
        }
        _uiState.update { it.copy(workspaces = apply(it.workspaces)) }
        viewModelScope.launch {
            val stored = settingsRepo.updateWorkspaces(apply)
            _uiState.update { it.copy(workspaces = stored) }
            ShortcutHelper.updateShortcuts(app, stored)
        }
    }

    fun syncServiceNotifications() {
        val state = _uiState.value
        // Only the active timer (the one shown in the running view) has a permanent
        // notification. When there is no active timer there is nothing to surface, so
        // make sure any existing service is stopped instead. Starting a service only to
        // immediately stopSelf() risks a ForegroundServiceDidNotStartInTimeException.
        val active = state.activeTimer
        if (active == null) {
            stopService()
            return
        }
        val ws = state.workspaces.firstOrNull { it.id == active.workspaceId } ?: return
        runCatching {
            app.startForegroundService(
                TimerForegroundService.buildStartIntent(app, active, ws.name, ws.roundingMinutes, ws.color)
            )
        }.onFailure { e ->
            android.util.Log.e("TimerViewModel", "Failed to update the timer notification", e)
        }
    }

    override fun onCleared() {
        super.onCleared()
        tickJob?.cancel()
    }
}
