package to.wim.timetracker.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import to.wim.timetracker.TimeTrackerApp
import to.wim.timetracker.data.models.*
import to.wim.timetracker.ShortcutHelper
import to.wim.timetracker.data.api.AuthServer
import to.wim.timetracker.data.repository.NotionAccount
import to.wim.timetracker.data.repository.SessionEvent
import to.wim.timetracker.data.repository.SyncMerge
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID

class SettingsViewModel(private val app: Application) : AndroidViewModel(app) {

    data class UiState(
        /** The signed-in Notion workspace, or null. The token itself stays in NotionSession. */
        val account: NotionAccount? = null,
        val workspaces: List<Workspace> = emptyList(),
        val timerRunning: Boolean = false,
        val snackbarMessage: String? = null,
        val themeMode: ThemeMode = ThemeMode.AUTO,
        val dynamicColor: Boolean = false,
        val locale: String = "system",
        val dateFormat: String = "DD/MM/YYYY",
        val timeFormat: String = "24h",
        val showNotionLink: Boolean = true,
        val showArchiveAction: Boolean = true,
        /** Whether this device syncs its settings through the sign-in server (device-only, on by default). */
        val syncEnabled: Boolean = true,
        val syncing: Boolean = false,
        val syncError: String? = null
    )

    data class WorkspaceEditState(
        val isNew: Boolean = true,
        /** The workspace as it was when the form opened, or null for a new one. */
        val opened: Workspace? = null,
        val workspaceId: String = UUID.randomUUID().toString(),
        val name: String = "",
        val color: String = "",
        val databases: List<NamedOption> = emptyList(),
        val databasesLoading: Boolean = false,
        val databasesError: String? = null,
        val timeEntriesDbId: String = "",
        val schema: Map<String, SchemaProperty> = emptyMap(),
        val schemaLoading: Boolean = false,
        val schemaError: String? = null,
        val timeEntryDateProp: String = "",
        val timeEntryStatusProp: String = "",
        val timeEntryStatusRunning: String = "",
        val timeEntryStatusDone: String = "",
        val extraProps: List<ExtraProp> = emptyList(),
        val descriptionRequired: Boolean = false,
        val roundingMinutes: Int = 15,
        val saving: Boolean = false,
        val saveError: String? = null,
        /** Identifies this editing session. Async loads carry the token they were
         *  started with and only apply while it still matches, so a response for a
         *  workspace (or database) the user has since left can never land in the
         *  form that is open now. */
        val session: Long = 0L
    )

    private val _uiState = MutableStateFlow(UiState())
    val uiState: StateFlow<UiState> = _uiState.asStateFlow()

    private val _editState = MutableStateFlow<WorkspaceEditState?>(null)
    val editState: StateFlow<WorkspaceEditState?> = _editState.asStateFlow()

    private var editSessionCounter = 0L

    /** Applies [transform] only if the edit form is still the one identified by
     *  [session] (and, when given, still pointing at [dbId]). */
    private fun updateEditIfCurrent(
        session: Long,
        dbId: String? = null,
        transform: (WorkspaceEditState) -> WorkspaceEditState
    ) {
        _editState.update { state ->
            if (state == null || state.session != session) state
            else if (dbId != null && state.timeEntriesDbId != dbId) state
            else transform(state)
        }
    }

    private val settingsRepo get() = (app as TimeTrackerApp).settingsRepository
    private val notionRepo get() = (app as TimeTrackerApp).notionRepository
    private val syncer get() = (app as TimeTrackerApp).settingsSyncer
    private val session get() = (app as TimeTrackerApp).notionSession

    init {
        viewModelScope.launch {
            loadSettings()
            if (session.isSignedIn() && _uiState.value.syncEnabled) syncNow()
        }
        viewModelScope.launch {
            // Settings that came in through any sync, also one the timer screen or a change started.
            syncer.applied.collect { loadSettings() }
        }
        viewModelScope.launch {
            session.account.collect { account -> _uiState.update { it.copy(account = account) } }
        }
        // The outcome of "Sign in with Notion", which finishes when the browser opens the app again.
        viewModelScope.launch {
            session.events.collect { event ->
                val message = when (event) {
                    is SessionEvent.SignedIn -> {
                        // Cached schemas and options may belong to pages no longer shared.
                        notionRepo.invalidateMetadataCache()
                        if (event.accountChanged) {
                            // An open form holds a workspace of the previous account.
                            closeWorkspaceEdit()
                            loadSettings()
                        }
                        "signed_in:${event.workspaceName}"
                    }
                    is SessionEvent.SignInFailed -> "sign_in_failed:${event.message}"
                    SessionEvent.Expired -> "sign_in_expired"
                }
                _uiState.update { it.copy(snackbarMessage = message) }
            }
        }
        viewModelScope.launch {
            settingsRepo.workspacesFlow.collect { workspaces ->
                _uiState.update { it.copy(workspaces = workspaces) }
            }
        }
    }

    private suspend fun loadSettings() {
        val workspaces = settingsRepo.getWorkspaces()
        val themeMode = settingsRepo.themeModeFlow.first()
        val dynamicColor = settingsRepo.dynamicColorFlow.first()
        val locale = settingsRepo.localeFlow.first()
        val dateFormat = settingsRepo.dateFormatFlow.first()
        val timeFormat = settingsRepo.timeFormatFlow.first()
        val showNotionLink = settingsRepo.showNotionLinkFlow.first()
        val showArchiveAction = settingsRepo.showArchiveActionFlow.first()
        val syncEnabled = settingsRepo.isSyncEnabled()
        _uiState.update { it.copy(
            account = session.account.value,
            workspaces = workspaces,
            themeMode = themeMode,
            dynamicColor = dynamicColor,
            locale = locale,
            dateFormat = dateFormat,
            timeFormat = timeFormat,
            showNotionLink = showNotionLink,
            showArchiveAction = showArchiveAction,
            syncEnabled = syncEnabled
        ) }
    }

    fun setShowNotionLink(enabled: Boolean) {
        _uiState.update { it.copy(showNotionLink = enabled) }
        viewModelScope.launch { settingsRepo.saveShowNotionLink(enabled) }
    }

    fun setShowArchiveAction(enabled: Boolean) {
        _uiState.update { it.copy(showArchiveAction = enabled) }
        viewModelScope.launch { settingsRepo.saveShowArchiveAction(enabled) }
    }

    fun setThemeMode(mode: ThemeMode) {
        _uiState.update { it.copy(themeMode = mode) }
        viewModelScope.launch { settingsRepo.saveThemeMode(mode) }
    }

    fun setDynamicColor(enabled: Boolean) {
        // Device-local, not part of the synced payload.
        _uiState.update { it.copy(dynamicColor = enabled) }
        viewModelScope.launch { settingsRepo.saveDynamicColor(enabled) }
    }

    fun setLocale(locale: String, onSaved: () -> Unit = {}) {
        _uiState.update { it.copy(locale = locale) }
        viewModelScope.launch {
            // Persist before notifying, so a subsequent Activity.recreate() reads the
            // new locale in attachBaseContext() (otherwise the change needs an app restart).
            settingsRepo.saveLocale(locale)
            onSaved()
        }
    }

    fun setDateFormat(format: String) {
        _uiState.update { it.copy(dateFormat = format) }
        viewModelScope.launch { settingsRepo.saveDateFormat(format) }
    }

    fun setTimeFormat(format: String) {
        _uiState.update { it.copy(timeFormat = format) }
        viewModelScope.launch { settingsRepo.saveTimeFormat(format) }
    }

    fun setTimerRunning(running: Boolean) = _uiState.update { it.copy(timerRunning = running) }

    /**
     * Starts "Sign in with Notion" and returns the page the screen opens in the browser. The
     * browser comes back to MainActivity, which finishes the sign-in; the outcome arrives on
     * NotionSession.events.
     */
    fun signInUrl(): String = session.beginSignIn(AuthServer.platform(app.packageName))

    fun signOut() {
        val previousToken = session.token()
        session.signOut()
        val timeTracker = app as TimeTrackerApp
        // Its Stop button can't reach Notion any more; signing in again brings it back.
        app.stopService(android.content.Intent(app, to.wim.timetracker.service.TimerForegroundService::class.java))
        timeTracker.appScope.launch { runCatching { timeTracker.pushRegistrar.signedOut(previousToken) } }
        _uiState.update { it.copy(snackbarMessage = "signed_out") }
    }

    fun clearSnackbar() = _uiState.update { it.copy(snackbarMessage = null) }

    // --- Workspace ordering ---

    /** Moves a workspace from place [from] to [to] (dragged by its handle). */
    fun moveWorkspace(from: Int, to: Int) {
        val shown = _uiState.value.workspaces.map { it.id }
        val order = shown.moved(from, to)
        if (order === shown) return
        // By id: a sync may have added or removed one since this list was drawn.
        editWorkspaces { stored -> stored.sortedBy { ws -> order.indexOf(ws.id).takeIf { it >= 0 } ?: order.size } }
    }

    fun deleteWorkspace(id: String) {
        editWorkspaces { stored -> stored.filter { it.id != id } }
    }

    // --- Workspace edit ---

    fun openAddWorkspace() {
        _editState.value = WorkspaceEditState(isNew = true, session = ++editSessionCounter)
        loadDatabases()
    }

    fun openEditWorkspace(workspace: Workspace) {
        _editState.value = WorkspaceEditState(
            isNew = false,
            opened = workspace,
            session = ++editSessionCounter,
            workspaceId = workspace.id,
            name = workspace.name,
            color = workspace.color,
            timeEntriesDbId = workspace.timeEntriesDbId,
            timeEntryDateProp = workspace.propertyMap.timeEntryDateProp,
            timeEntryStatusProp = workspace.propertyMap.timeEntryStatusProp,
            timeEntryStatusRunning = workspace.propertyMap.timeEntryStatusRunning,
            timeEntryStatusDone = workspace.propertyMap.timeEntryStatusDone,
            extraProps = workspace.extraProps,
            descriptionRequired = workspace.descriptionRequired,
            roundingMinutes = workspace.roundingMinutes
        )
        loadDatabases()
        if (workspace.timeEntriesDbId.isNotBlank()) loadSchema(workspace.timeEntriesDbId)
    }

    fun closeWorkspaceEdit() {
        // Bumping the token makes every in-flight load for this form a no-op, so it
        // cannot write into the next workspace the user opens.
        editSessionCounter++
        _editState.value = null
    }

    fun loadDatabases() {
        val session = _editState.value?.session ?: return
        _editState.update { it?.copy(databasesLoading = true, databasesError = null) }
        viewModelScope.launch {
            runCatching { notionRepo.searchDatabases() }
                .onSuccess { dbs -> updateEditIfCurrent(session) { it.copy(databases = dbs, databasesLoading = false) } }
                .onFailure { err -> updateEditIfCurrent(session) { it.copy(databasesLoading = false, databasesError = err.message) } }
        }
    }

    fun setWorkspaceName(name: String) = _editState.update { it?.copy(name = name) }

    fun setTimeEntriesDb(dbId: String) {
        _editState.update { state ->
            if (state == null || state.timeEntriesDbId == dbId) state
            else state.copy(
                timeEntriesDbId = dbId,
                schema = emptyMap(),
                schemaError = null,
                timeEntryDateProp = "",
                timeEntryStatusProp = "",
                timeEntryStatusRunning = "",
                timeEntryStatusDone = "",
                // Extra fields name properties of the previous database; keeping them
                // would save property names this database does not have, which then
                // silently disappear from the timer form.
                extraProps = if (state.timeEntriesDbId.isBlank()) state.extraProps else emptyList()
            )
        }
        if (dbId.isNotBlank()) loadSchema(dbId)
    }

    fun loadSchema(dbId: String) {
        val session = _editState.value?.session ?: return
        _editState.update { it?.copy(schemaLoading = true, schemaError = null) }
        viewModelScope.launch {
            // Always live: the whole point of this screen is to configure against the
            // database as it is right now.
            runCatching { notionRepo.getDatabaseSchema(dbId, forceRefresh = true) }
                .onSuccess { schema ->
                    updateEditIfCurrent(session, dbId) { it.copy(schema = schema, schemaLoading = false) }
                }
                .onFailure { err ->
                    updateEditIfCurrent(session, dbId) { it.copy(schemaLoading = false, schemaError = err.message) }
                }
        }
    }

    fun setDateProp(prop: String) = _editState.update { it?.copy(timeEntryDateProp = prop) }
    fun setStatusProp(prop: String) = _editState.update { it?.copy(timeEntryStatusProp = prop, timeEntryStatusRunning = "", timeEntryStatusDone = "") }
    fun setStatusRunning(opt: String) = _editState.update { it?.copy(timeEntryStatusRunning = opt) }
    fun setStatusDone(opt: String) = _editState.update { it?.copy(timeEntryStatusDone = opt) }
    fun setRounding(minutes: Int) = _editState.update { it?.copy(roundingMinutes = minutes) }
    fun setDescriptionRequired(required: Boolean) = _editState.update { it?.copy(descriptionRequired = required) }
    fun setColor(color: String) = _editState.update { it?.copy(color = color) }

    fun addExtraProp() {
        val current = _editState.value ?: return
        if (current.extraProps.size >= 5) return
        _editState.update { it?.copy(extraProps = it.extraProps + ExtraProp(propName = "")) }
    }

    fun removeExtraProp(index: Int) {
        _editState.update { it?.copy(extraProps = it.extraProps.toMutableList().also { l -> l.removeAt(index) }) }
    }

    fun setExtraPropName(index: Int, name: String) {
        _editState.update { state ->
            state?.copy(extraProps = state.extraProps.toMutableList().also { list ->
                if (index < list.size) list[index] = list[index].copy(propName = name, type = state.schema[name]?.type ?: "rich_text", defaultValue = null)
            })
        }
    }

    fun setExtraPropRequired(index: Int, required: Boolean) {
        _editState.update { state ->
            state?.copy(extraProps = state.extraProps.toMutableList().also { list ->
                if (index < list.size) list[index] = list[index].copy(required = required)
            })
        }
    }

    fun setExtraPropDefault(index: Int, default: String?) {
        _editState.update { state ->
            state?.copy(extraProps = state.extraProps.toMutableList().also { list ->
                if (index < list.size) list[index] = list[index].copy(defaultValue = default)
            })
        }
    }

    fun saveWorkspace() {
        val edit = _editState.value ?: return
        if (!isEditValid(edit)) { _editState.update { it?.copy(saveError = "incomplete") }; return }

        val validExtraProps = edit.extraProps.filter { it.propName.isNotBlank() }

        _editState.update { it?.copy(saving = true) }
        viewModelScope.launch {
            val existing = settingsRepo.getWorkspaces().firstOrNull { it.id == edit.workspaceId }

            // The title property and the "project" relation are derived from the live
            // schema, which is not always there; reopening a saved workspace while
            // offline (or rate limited) leaves it empty. Deriving from an empty schema
            // wrote back a title property of "Name" and an empty relation, quietly
            // breaking a workspace that was configured correctly, so an unavailable
            // schema keeps whatever was saved before instead.
            val schemaAvailable = edit.schema.isNotEmpty()
            val titleProp = if (schemaAvailable) {
                edit.schema.entries.firstOrNull { it.value.type == "title" }?.key ?: "Name"
            } else {
                existing?.propertyMap?.timeEntryTitleProp?.takeIf { it.isNotBlank() } ?: "Name"
            }
            val relPropName = if (schemaAvailable) {
                edit.schema.entries.firstOrNull { it.value.type == "relation" }?.key ?: ""
            } else {
                existing?.propertyMap?.timeEntryRelationProp ?: ""
            }
            val projectsDbId = if (schemaAvailable) {
                edit.schema[relPropName]?.relationDatabaseId ?: ""
            } else {
                existing?.projectsDbId ?: ""
            }

            val workspace = Workspace(
                id = edit.workspaceId,
                name = edit.name.trim(),
                color = edit.color.trim(),
                timeEntriesDbId = edit.timeEntriesDbId,
                projectsDbId = projectsDbId,
                roundingMinutes = edit.roundingMinutes,
                descriptionRequired = edit.descriptionRequired,
                propertyMap = PropertyMap(
                    timeEntryTitleProp = titleProp,
                    timeEntryDateProp = edit.timeEntryDateProp,
                    timeEntryStatusProp = edit.timeEntryStatusProp,
                    timeEntryStatusRunning = edit.timeEntryStatusRunning,
                    timeEntryRelationProp = relPropName,
                    timeEntryStatusDone = edit.timeEntryStatusDone
                ),
                extraProps = validExtraProps,
            )

            storeWorkspaces { stored ->
                // What a sync brought in while the form was open stays, unless it was changed in the form.
                if (stored.none { it.id == workspace.id }) stored + workspace
                else stored.map { if (it.id == workspace.id) SyncMerge.mergeEdited(edit.opened, workspace, it) else it }
            }
            // The timer screen builds its fields from the cached schema; the database
            // this workspace points at may just have changed.
            notionRepo.invalidateMetadataCache()
            editSessionCounter++
            _editState.value = null
            _uiState.update { it.copy(snackbarMessage = if (edit.isNew) "workspace_added:${workspace.name}" else "workspace_saved:${workspace.name}") }
        }
    }

    fun isEditValid(edit: WorkspaceEditState? = _editState.value): Boolean {
        edit ?: return false
        if (edit.name.isBlank() ||
            edit.timeEntriesDbId.isBlank() ||
            edit.timeEntryDateProp.isBlank() ||
            edit.timeEntryStatusProp.isBlank() ||
            edit.timeEntryStatusRunning.isBlank() ||
            edit.timeEntryStatusDone.isBlank() ||
            edit.timeEntryStatusRunning == edit.timeEntryStatusDone
        ) return false
        return true
    }

    private suspend fun storeWorkspaces(transform: (List<Workspace>) -> List<Workspace>) {
        ShortcutHelper.updateShortcuts(app, settingsRepo.updateWorkspaces(transform))
    }

    private fun editWorkspaces(transform: (List<Workspace>) -> List<Workspace>) {
        viewModelScope.launch { storeWorkspaces(transform) }
    }

    // ---- Settings sync (sign-in server) ----

    /** Turns syncing on or off on this device. Turning it on syncs straight away. */
    fun setSyncEnabled(enabled: Boolean) {
        _uiState.update { it.copy(syncEnabled = enabled, syncError = null) }
        viewModelScope.launch {
            settingsRepo.saveSyncEnabled(enabled)
            (app as TimeTrackerApp).updatePushRegistration()
            if (enabled) syncNow()
        }
    }

    /** Deletes the copy on the server and stops syncing on this device. */
    fun deleteSyncedSettings() {
        viewModelScope.launch {
            try {
                syncer.deleteFromServer()
                (app as TimeTrackerApp).updatePushRegistration()
                _uiState.update { it.copy(syncEnabled = false, syncError = null, snackbarMessage = "sync_deleted") }
            } catch (e: Exception) {
                _uiState.update { it.copy(snackbarMessage = e.message) }
            }
        }
    }

    /** Brings this phone and the server in step (SyncDecision, same rules as Windows). */
    fun syncNow() {
        if (!_uiState.value.syncEnabled || _uiState.value.syncing || !session.isSignedIn()) return
        _uiState.update { it.copy(syncing = true, syncError = null) }
        viewModelScope.launch {
            try {
                syncer.syncNow()
                loadSettings()
                _uiState.update { it.copy(syncing = false) }
            } catch (e: Exception) {
                _uiState.update { it.copy(syncing = false, syncError = e.message) }
            }
        }
    }
}
