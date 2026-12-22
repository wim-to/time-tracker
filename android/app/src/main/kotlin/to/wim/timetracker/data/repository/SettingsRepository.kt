package to.wim.timetracker.data.repository

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.core.handlers.ReplaceFileCorruptionHandler
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import to.wim.timetracker.data.api.decodeSyncPayload
import to.wim.timetracker.data.api.encodeSyncPayload
import to.wim.timetracker.data.models.ActiveTimer
import to.wim.timetracker.data.models.SyncPayload
import to.wim.timetracker.data.models.ThemeMode
import to.wim.timetracker.data.models.Workspace
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

private val Context.dataStore: DataStore<Preferences> by preferencesDataStore(
    name = DataFiles.SETTINGS,
    // A file damaged by a crash or a full disk: start fresh (sync brings the settings back)
    // instead of crashing at every start.
    corruptionHandler = ReplaceFileCorruptionHandler { emptyPreferences() },
)

class SettingsRepository(private val context: Context) : TokenStore, SyncStore {

    // Applies @Serializable defaults for missing
    // fields and ignores unknown keys, so workspaces saved by older versions
    // (e.g. before `color`/`presets` existed) deserialize without crashing.
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

    private val WORKSPACES_KEY = stringPreferencesKey("workspaces_json")
    private val LAST_WORKSPACE_KEY = stringPreferencesKey("last_workspace_id")
    private val ACTIVE_TIMER_KEY = stringPreferencesKey("active_timer_json")
    private val THEME_MODE_KEY = stringPreferencesKey("theme_mode")
    private val DYNAMIC_COLOR_KEY = booleanPreferencesKey("dynamic_color")
    private val LOCALE_KEY = stringPreferencesKey("locale")
    private val DATE_FORMAT_KEY = stringPreferencesKey("date_format")
    private val TIME_FORMAT_KEY = stringPreferencesKey("time_format")
    private val SHOW_NOTION_LINK_KEY = booleanPreferencesKey("show_notion_link")
    private val SHOW_ARCHIVE_ACTION_KEY = booleanPreferencesKey("show_archive_action")
    // From when settings synced through a Notion page; only read to remove them.
    private val OLD_SYNC_PAGE_ID_KEY = stringPreferencesKey("sync_page_id")
    private val OLD_SYNC_PAGE_TITLE_KEY = stringPreferencesKey("sync_page_title")
    private val SYNC_ENABLED_KEY = booleanPreferencesKey("sync_enabled")
    private val SETTINGS_UPDATED_AT_KEY = stringPreferencesKey("settings_updated_at")
    private val LAST_SYNCED_UPDATED_AT_KEY = stringPreferencesKey("last_synced_updated_at")
    private val SYNCED_SETTINGS_KEY = stringPreferencesKey("synced_settings")
    private val SENT_SETTINGS_KEY = stringPreferencesKey("sent_settings")
    private val ACCOUNT_OWNER_KEY = stringPreferencesKey("account_owner")
    private val OTHER_ACCOUNTS_KEY = stringPreferencesKey("other_accounts")

    /** What belongs to a Notion account and is set aside for it, besides the synced preferences. */
    private val accountKeys = listOf(
        WORKSPACES_KEY, LAST_WORKSPACE_KEY, SETTINGS_UPDATED_AT_KEY, LAST_SYNCED_UPDATED_AT_KEY, SYNCED_SETTINGS_KEY, SENT_SETTINGS_KEY,
    )
    private val preferenceKeys = listOf(THEME_MODE_KEY, LOCALE_KEY, DATE_FORMAT_KEY, TIME_FORMAT_KEY)
    private val preferenceSwitchKeys = listOf(SHOW_NOTION_LINK_KEY, SHOW_ARCHIVE_ACTION_KEY)

    private val encryptedPrefs: SharedPreferences by lazy {
        runCatching {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                context,
                DataFiles.API_KEY,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        }.getOrElse { e ->
            android.util.Log.e("SettingsRepository", "EncryptedSharedPreferences creation failed, falling back", e)
            runCatching {
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N) {
                    context.deleteSharedPreferences(DataFiles.API_KEY)
                } else {
                    context.getSharedPreferences(DataFiles.API_KEY, Context.MODE_PRIVATE).edit().clear().apply()
                }
                val masterKey = MasterKey.Builder(context)
                    .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                    .build()
                EncryptedSharedPreferences.create(
                    context,
                    DataFiles.API_KEY,
                    masterKey,
                    EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                    EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
                )
            }.getOrElse { e2 ->
                android.util.Log.e("SettingsRepository", "Recreation of EncryptedSharedPreferences failed, using plain fallback", e2)
                context.getSharedPreferences(DataFiles.API_KEY_FALLBACK, Context.MODE_PRIVATE)
            }
        }
    }

    // ---- Notion sign-in (TokenStore for NotionSession) ----
    // In the encrypted, never backed up file. "api_key" is from versions before "Sign in with
    // Notion": it is deleted, the user signs in once instead.

    override fun loadSession(): StoredSession? {
        val access = encryptedPrefs.getString(ACCESS_TOKEN, null)
        if (access.isNullOrBlank()) return null
        return StoredSession(
            accessToken = access,
            refreshToken = encryptedPrefs.getString(REFRESH_TOKEN, null),
            workspaceName = encryptedPrefs.getString(WORKSPACE_NAME, null).orEmpty(),
            workspaceId = encryptedPrefs.getString(WORKSPACE_ID, null),
        )
    }

    override fun saveSession(session: StoredSession?) {
        // On disk before anything else happens: the switch to another account's data relies on it.
        val saved = encryptedPrefs.edit().apply {
            remove(LEGACY_API_KEY)
            if (session == null) {
                remove(ACCESS_TOKEN)
                remove(REFRESH_TOKEN)
                remove(WORKSPACE_NAME)
                remove(WORKSPACE_ID)
            } else {
                putString(ACCESS_TOKEN, session.accessToken)
                putString(REFRESH_TOKEN, session.refreshToken)
                putString(WORKSPACE_NAME, session.workspaceName)
                putString(WORKSPACE_ID, session.workspaceId)
            }
        }.commit()
        if (!saved) Log.w("SettingsRepository", "Could not store the Notion sign-in")
    }

    override fun loadPendingVerifier(): String? = encryptedPrefs.getString(PENDING_VERIFIER, null)

    override fun savePendingVerifier(verifier: String?) {
        encryptedPrefs.edit().putString(PENDING_VERIFIER, verifier).apply()
    }

    /** Deletes an API key saved by a version before "Sign in with Notion". */
    fun removeLegacyApiKey() {
        if (encryptedPrefs.contains(LEGACY_API_KEY)) encryptedPrefs.edit().remove(LEGACY_API_KEY).apply()
    }

    // ---- Which Notion account the stored data belongs to (AccountData) ----
    // Backed up with the data it describes, so settings restored on a new phone are only kept
    // for the account they came from.

    suspend fun getAccountOwner(): AccountKey? = AccountKey.decode(context.dataStore.data.first()[ACCOUNT_OWNER_KEY])

    suspend fun saveAccountOwner(key: AccountKey) {
        context.dataStore.edit { prefs -> prefs[ACCOUNT_OWNER_KEY] = key.encode() }
    }

    /**
     * Makes [to] the account of the stored data, in one step: sets the settings of the one before
     * aside and brings back those [to] had here ([OtherAccounts]). Theme, language and formats are
     * synced, so they go along: one account's would be sent to the devices of the other. An account
     * that is new here starts with the ones in use. The running timer is not kept: the app finds it
     * again in Notion. Dynamic color and the sync switch are this phone's.
     */
    suspend fun switchAccountData(to: AccountKey) {
        context.dataStore.edit { prefs ->
            val mine = buildMap {
                if (workspacesIn(prefs)?.isEmpty() == true) return@buildMap
                for (key in accountKeys + preferenceKeys) prefs[key]?.let { put(key.name, it) }
                for (key in preferenceSwitchKeys) prefs[key]?.let { put(key.name, it.toString()) }
            }
            val switched = OtherAccounts.switch(prefs[OTHER_ACCOUNTS_KEY], AccountKey.decode(prefs[ACCOUNT_OWNER_KEY]), mine, to)
            fun <T : Any> put(key: Preferences.Key<T>, value: T?) {
                if (value == null) prefs.remove(key) else prefs[key] = value
            }
            for (key in accountKeys) put(key, switched.restored?.get(key.name))
            switched.restored?.let { theirs ->
                for (key in preferenceKeys) put(key, theirs[key.name])
                for (key in preferenceSwitchKeys) put(key, theirs[key.name]?.toBooleanStrictOrNull())
            }
            prefs.remove(ACTIVE_TIMER_KEY)
            put(OTHER_ACCOUNTS_KEY, switched.stored)
            prefs[ACCOUNT_OWNER_KEY] = to.encode()
        }
    }

    /** The stored workspaces: empty when there are none, null when they can't be read. */
    private fun workspacesIn(prefs: Preferences): List<Workspace>? {
        val stored = prefs[WORKSPACES_KEY] ?: return emptyList()
        return runCatching {
            json.decodeFromString<List<Workspace>>(stored).map { it.withPresetTitles() }
        }.getOrNull()
    }

    val workspacesFlow: Flow<List<Workspace>> = context.dataStore.data.map { prefs -> workspacesIn(prefs).orEmpty() }

    suspend fun getWorkspaces(): List<Workspace> = workspacesFlow.first()

    /**
     * Changes a synced setting and dates the change, in one step, so sync can never see one
     * without the other.
     */
    private suspend fun editSynced(change: (MutablePreferences) -> Unit) {
        context.dataStore.edit { prefs ->
            change(prefs)
            prefs[SETTINGS_UPDATED_AT_KEY] = SyncStamp.next(
                System.currentTimeMillis(),
                prefs[SETTINGS_UPDATED_AT_KEY],
                prefs[LAST_SYNCED_UPDATED_AT_KEY],
            )
        }
    }

    /** Applies [transform] to the stored workspaces in one atomic edit and
     *  returns the result. Edits made from a screen's own copy of the list
     *  wrote that whole copy back, undoing anything the sync (or another
     *  screen) had stored since that copy was taken. */
    suspend fun updateWorkspaces(transform: (List<Workspace>) -> List<Workspace>): List<Workspace> {
        var updated: List<Workspace> = emptyList()
        editSynced { prefs ->
            val stored = workspacesIn(prefs)
            if (stored == null) {
                // They can't be read. The list made now isn't based on what the server has, so it
                // must be merged with that, not sent over it.
                prefs.remove(LAST_SYNCED_UPDATED_AT_KEY)
                prefs.remove(SYNCED_SETTINGS_KEY)
                prefs.remove(SENT_SETTINGS_KEY)
            }
            updated = transform(stored.orEmpty())
            prefs[WORKSPACES_KEY] = json.encodeToString(updated)
        }
        return updated
    }

    val lastWorkspaceIdFlow: Flow<String?> = context.dataStore.data.map { prefs ->
        prefs[LAST_WORKSPACE_KEY]
    }

    suspend fun saveLastWorkspaceId(id: String) {
        context.dataStore.edit { prefs ->
            prefs[LAST_WORKSPACE_KEY] = id
        }
    }

    val activeTimerFlow: Flow<ActiveTimer?> = context.dataStore.data.map { prefs ->
        val stored = prefs[ACTIVE_TIMER_KEY]?.takeIf { it.isNotBlank() } ?: return@map null
        runCatching { json.decodeFromString<ActiveTimer>(stored) }.getOrNull()
    }

    suspend fun getActiveTimer(): ActiveTimer? = activeTimerFlow.first()

    /**
     * Stores the active timer, unless its workspace isn't on this phone (any more): the answer to
     * something asked before another account signed in must not leave that account's timer here.
     */
    suspend fun saveActiveTimer(timer: ActiveTimer) {
        context.dataStore.edit { prefs ->
            if (workspacesIn(prefs).orEmpty().none { it.id == timer.workspaceId }) return@edit
            prefs[ACTIVE_TIMER_KEY] = json.encodeToString(timer)
        }
    }

    /**
     * The entry [pageId] no longer runs. Another timer that was stored meanwhile stays, so this
     * looks and clears in one go.
     */
    suspend fun clearActiveTimer(pageId: String) {
        context.dataStore.edit { prefs ->
            val stored = prefs[ACTIVE_TIMER_KEY]?.takeIf { it.isNotBlank() } ?: return@edit
            val timer = runCatching { json.decodeFromString<ActiveTimer>(stored) }.getOrNull()
            if (timer == null || timer.notionPageId == pageId) prefs[ACTIVE_TIMER_KEY] = ""
        }
    }

    private fun themeModeIn(prefs: Preferences): ThemeMode = when (prefs[THEME_MODE_KEY]) {
        "LIGHT" -> ThemeMode.LIGHT
        "DARK" -> ThemeMode.DARK
        else -> ThemeMode.AUTO
    }

    val themeModeFlow: Flow<ThemeMode> = context.dataStore.data.map(::themeModeIn)

    val dynamicColorFlow: Flow<Boolean> = context.dataStore.data.map { prefs ->
        prefs[DYNAMIC_COLOR_KEY] ?: false
    }

    suspend fun saveDynamicColor(enabled: Boolean) {
        context.dataStore.edit { prefs -> prefs[DYNAMIC_COLOR_KEY] = enabled }
    }

    suspend fun saveThemeMode(mode: ThemeMode) {
        editSynced { prefs -> prefs[THEME_MODE_KEY] = mode.name }
    }

    val localeFlow: Flow<String> = context.dataStore.data.map { prefs ->
        prefs[LOCALE_KEY] ?: "system"
    }

    suspend fun saveLocale(locale: String) {
        editSynced { prefs -> prefs[LOCALE_KEY] = locale }
    }

    val dateFormatFlow: Flow<String> = context.dataStore.data.map { prefs ->
        prefs[DATE_FORMAT_KEY] ?: "DD/MM/YYYY"
    }

    suspend fun saveDateFormat(format: String) {
        editSynced { prefs -> prefs[DATE_FORMAT_KEY] = format }
    }

    val timeFormatFlow: Flow<String> = context.dataStore.data.map { prefs ->
        prefs[TIME_FORMAT_KEY] ?: "24h"
    }

    suspend fun saveTimeFormat(format: String) {
        editSynced { prefs -> prefs[TIME_FORMAT_KEY] = format }
    }

    // Global toggles for the per-entry Notion actions on active/recent timers.
    val showNotionLinkFlow: Flow<Boolean> = context.dataStore.data.map { prefs ->
        prefs[SHOW_NOTION_LINK_KEY] ?: true
    }

    suspend fun saveShowNotionLink(enabled: Boolean) {
        editSynced { prefs -> prefs[SHOW_NOTION_LINK_KEY] = enabled }
    }

    val showArchiveActionFlow: Flow<Boolean> = context.dataStore.data.map { prefs ->
        prefs[SHOW_ARCHIVE_ACTION_KEY] ?: true
    }

    suspend fun saveShowArchiveAction(enabled: Boolean) {
        editSynced { prefs -> prefs[SHOW_ARCHIVE_ACTION_KEY] = enabled }
    }

    // ---- Settings sync (sign-in server) ----

    /** Whether this device syncs its settings. On unless turned off in Settings. */
    val syncEnabledFlow: Flow<Boolean> = context.dataStore.data.map { prefs -> prefs[SYNC_ENABLED_KEY] ?: true }
    override suspend fun isSyncEnabled(): Boolean = syncEnabledFlow.first()

    suspend fun saveSyncEnabled(enabled: Boolean) {
        context.dataStore.edit { prefs -> prefs[SYNC_ENABLED_KEY] = enabled }
    }

    /** The date of a change the server doesn't have yet, or null when there is none. */
    val unsyncedChangeFlow: Flow<String?> = context.dataStore.data.map { prefs ->
        prefs[SETTINGS_UPDATED_AT_KEY]?.takeIf { it != prefs[LAST_SYNCED_UPDATED_AT_KEY] }
    }

    override suspend fun syncState(): SyncState {
        val prefs = context.dataStore.data.first()
        val workspaces = workspacesIn(prefs)
        val readable = workspaces != null
        return SyncState(
            settings = SyncPayload(
                updatedAt = prefs[SETTINGS_UPDATED_AT_KEY].orEmpty(),
                workspaces = workspaces.orEmpty(),
                theme = when (themeModeIn(prefs)) {
                    ThemeMode.LIGHT -> "light"
                    ThemeMode.DARK -> "dark"
                    ThemeMode.AUTO -> "auto"
                },
                locale = prefs[LOCALE_KEY] ?: "system",
                dateFormat = prefs[DATE_FORMAT_KEY] ?: "DD/MM/YYYY",
                timeFormat = prefs[TIME_FORMAT_KEY] ?: "24h",
                showNotionLink = prefs[SHOW_NOTION_LINK_KEY] ?: true,
                showArchiveAction = prefs[SHOW_ARCHIVE_ACTION_KEY] ?: true,
            ),
            settingsUpdatedAt = prefs[SETTINGS_UPDATED_AT_KEY],
            // Workspaces that can't be read are fetched again, as on a new phone.
            lastSyncedUpdatedAt = prefs[LAST_SYNCED_UPDATED_AT_KEY]?.takeIf { readable },
            synced = prefs[SYNCED_SETTINGS_KEY]?.takeIf { readable }?.let(::decodeSyncPayload),
            sent = prefs[SENT_SETTINGS_KEY]?.takeIf { readable }?.let(::decodeSyncPayload),
        )
    }

    override suspend fun applySynced(seen: SyncState, settings: SyncPayload, remote: SyncPayload): Boolean {
        var applied = false
        context.dataStore.edit { prefs ->
            applied = prefs[SETTINGS_UPDATED_AT_KEY] == seen.settingsUpdatedAt
            if (!applied) return@edit
            prefs[WORKSPACES_KEY] = json.encodeToString(settings.workspaces)
            settings.theme?.let {
                prefs[THEME_MODE_KEY] = when (it.lowercase()) {
                    "light" -> ThemeMode.LIGHT
                    "dark" -> ThemeMode.DARK
                    else -> ThemeMode.AUTO
                }.name
            }
            settings.locale?.let { prefs[LOCALE_KEY] = it }
            settings.dateFormat?.let { prefs[DATE_FORMAT_KEY] = it }
            settings.timeFormat?.let { prefs[TIME_FORMAT_KEY] = it }
            settings.showNotionLink?.let { prefs[SHOW_NOTION_LINK_KEY] = it }
            settings.showArchiveAction?.let { prefs[SHOW_ARCHIVE_ACTION_KEY] = it }
            prefs[SETTINGS_UPDATED_AT_KEY] = settings.updatedAt
            rememberSynced(prefs, remote)
        }
        return applied
    }

    override suspend fun markPushed(seen: SyncState, pushed: SyncPayload) {
        context.dataStore.edit { prefs ->
            if (prefs[SETTINGS_UPDATED_AT_KEY] == seen.settingsUpdatedAt) prefs[SETTINGS_UPDATED_AT_KEY] = pushed.updatedAt
            rememberSynced(prefs, pushed)
        }
    }

    private fun rememberSynced(prefs: MutablePreferences, server: SyncPayload) {
        prefs[LAST_SYNCED_UPDATED_AT_KEY] = server.updatedAt
        prefs[SYNCED_SETTINGS_KEY] = encodeSyncPayload(server)
        prefs.remove(SENT_SETTINGS_KEY)
    }

    override suspend fun markSending(sent: SyncPayload?) {
        context.dataStore.edit { prefs ->
            if (sent == null) prefs.remove(SENT_SETTINGS_KEY) else prefs[SENT_SETTINGS_KEY] = encodeSyncPayload(sent)
        }
    }

    override suspend fun stopSyncing() {
        context.dataStore.edit { prefs ->
            prefs[SYNC_ENABLED_KEY] = false
            prefs.remove(LAST_SYNCED_UPDATED_AT_KEY)
            prefs.remove(SYNCED_SETTINGS_KEY)
            prefs.remove(SENT_SETTINGS_KEY)
        }
    }

    /**
     * Settings used to sync through a Notion page; they now sync through the sign-in server. The
     * page is no longer read, and "last synced" referred to it, so both are forgotten.
     */
    override suspend fun removeOldSyncPage() {
        context.dataStore.edit { prefs ->
            if (prefs.contains(OLD_SYNC_PAGE_ID_KEY)) {
                prefs.remove(OLD_SYNC_PAGE_ID_KEY)
                prefs.remove(OLD_SYNC_PAGE_TITLE_KEY)
                prefs.remove(LAST_SYNCED_UPDATED_AT_KEY)
            }
        }
    }

    private companion object {
        const val LEGACY_API_KEY = "api_key"
        const val ACCESS_TOKEN = "notion_access_token"
        const val REFRESH_TOKEN = "notion_refresh_token"
        const val WORKSPACE_NAME = "notion_workspace_name"
        const val WORKSPACE_ID = "notion_workspace_id"
        const val PENDING_VERIFIER = "notion_pending_verifier"
    }
}
