package to.wim.timetracker

import android.app.Application
import android.content.Intent
import to.wim.timetracker.data.api.NotionClient
import to.wim.timetracker.data.repository.AccountData
import to.wim.timetracker.data.repository.AccountKey
import to.wim.timetracker.service.TimerForegroundService
import to.wim.timetracker.data.api.AuthClient
import to.wim.timetracker.data.api.DeviceClient
import to.wim.timetracker.data.api.SyncClient
import to.wim.timetracker.data.repository.EntryWriter
import to.wim.timetracker.data.repository.NotionRepository
import to.wim.timetracker.data.repository.NotionSession
import to.wim.timetracker.data.repository.PushRegistrar
import to.wim.timetracker.data.repository.SessionEvent
import to.wim.timetracker.data.repository.SettingsRepository
import to.wim.timetracker.data.repository.SettingsSyncer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import to.wim.timetracker.service.FirebasePushTokens
import to.wim.timetracker.service.PrefsRegisteredPushToken
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.Dispatchers

class TimeTrackerApp : Application() {
    lateinit var settingsRepository: SettingsRepository
    lateinit var notionSession: NotionSession
    lateinit var notionRepository: NotionRepository
    /** Writes every start and end, for the app's screen and the notification (one at a time). */
    lateinit var entryWriter: EntryWriter
    lateinit var settingsSyncer: SettingsSyncer
    lateinit var pushRegistrar: PushRegistrar

    /** For work that must finish even when the screen that started it is gone (finishing a sign-in). */
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    override fun onCreate() {
        super.onCreate()
        settingsRepository = SettingsRepository(this)
        settingsRepository.removeLegacyApiKey()
        val notionClient = NotionClient()
        notionSession = NotionSession(
            settingsRepository,
            AuthClient(),
            accountData = LocalAccountData(),
            userIdOf = { accessToken -> notionClient.signedInUserId(accessToken) },
            whileNotSyncing = { switch -> settingsSyncer.paused(switch) },
        )
        notionRepository = NotionRepository(notionSession, notionClient)
        entryWriter = EntryWriter(notionRepository.entryPages())
        settingsSyncer = SettingsSyncer(settingsRepository, SyncClient(notionSession))
        pushRegistrar = PushRegistrar(
            wanted = { notionSession.isSignedIn() && settingsRepository.isSyncEnabled() },
            notionToken = { notionSession.token() },
            tokens = FirebasePushTokens(),
            api = DeviceClient(notionSession),
            registered = PrefsRegisteredPushToken(this),
        )
        // Timers started on Windows show here: register this phone now and after each sign-in.
        updatePushRegistration()
        appScope.launch {
            notionSession.events.collect { event ->
                when (event) {
                    is SessionEvent.SignedIn -> {
                        syncSettings()
                        if (event.accountChanged) runCatching { pushRegistrar.accountChanged() } else updatePushRegistration()
                    }
                    // The sign-in is gone, so the server can't be told. Dropping the push address
                    // makes sure a timer of this account no longer reaches the phone when
                    // someone else signs in next.
                    SessionEvent.Expired -> {
                        // The notification's Stop can't reach Notion any more; signing in again brings it back.
                        stopService(Intent(this@TimeTrackerApp, TimerForegroundService::class.java))
                        runCatching { pushRegistrar.signedOut("") }
                    }
                    is SessionEvent.SignInFailed -> Unit
                }
            }
        }
        appScope.launch { runCatching { notionSession.claimAccountData() } }
        // A changed setting is synced shortly after the change, whatever screen is open by then.
        appScope.launch {
            settingsRepository.unsyncedChangeFlow.distinctUntilChanged().collectLatest { change ->
                if (change == null) return@collectLatest
                delay(SYNC_AFTER_CHANGE_MS)
                syncSettings()
            }
        }
    }

    /** Syncs now, unless signed out. Failures are left for the next sync, which reports them. */
    fun syncSettings() {
        if (notionSession.isSignedIn()) appScope.launch { runCatching { settingsSyncer.syncNow() } }
    }

    /** What on this phone belongs to the signed-in Notion account (see AccountSwitch). */
    private inner class LocalAccountData : AccountData {
        override suspend fun owner(): AccountKey? = settingsRepository.getAccountOwner()

        override suspend fun setOwner(key: AccountKey) = settingsRepository.saveAccountOwner(key)

        override suspend fun switchTo(key: AccountKey) {
            settingsRepository.switchAccountData(key)
            notionRepository.invalidateMetadataCache()
            entryWriter.forget()
            // The running-timer notification, whose Stop button would write to the old entry.
            stopService(Intent(this@TimeTrackerApp, TimerForegroundService::class.java))
            ShortcutHelper.updateShortcuts(this@TimeTrackerApp, settingsRepository.getWorkspaces())
        }
    }

    /** Registers this phone for timer notifications, or removes it, as the settings say. */
    fun updatePushRegistration() {
        appScope.launch { runCatching { pushRegistrar.update() } }
    }

    private companion object {
        /** Same pause as the Windows app (SYNC_AFTER_CHANGE_MS in useStore.js). */
        const val SYNC_AFTER_CHANGE_MS = 2_000L
    }
}
