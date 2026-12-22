package to.wim.timetracker.service

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.os.*
import androidx.core.app.NotificationCompat
import to.wim.timetracker.LocaleHelper
import to.wim.timetracker.MainActivity
import to.wim.timetracker.TimeTrackerApp
import to.wim.timetracker.R
import to.wim.timetracker.data.models.ActiveTimer
import to.wim.timetracker.data.models.PropertyMap
import to.wim.timetracker.data.models.Workspace
import to.wim.timetracker.data.repository.StopRequirements
import to.wim.timetracker.data.repository.StopStart
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first

class TimerForegroundService : Service() {

    companion object {
        const val CHANNEL_ID = "notion_timer_channel"
        const val NOTIFICATION_ID = 1001
        const val ACTION_START = "ACTION_START_TIMER"
        const val ACTION_STOP = "ACTION_STOP_TIMER"
        const val ACTION_TIMER_STOPPED = "to.wim.timetracker.TIMER_STOPPED"
        /** Opens the app from the notification's Stop while something required is missing. */
        const val ACTION_STOP_IN_APP = "to.wim.timetracker.STOP_IN_APP"
        const val EXTRA_PAGE_ID = "extra_page_id"
        const val EXTRA_ROUNDED_START = "extra_rounded_start"
        const val EXTRA_RAW_START = "extra_raw_start"
        const val EXTRA_WORKSPACE_NAME = "extra_workspace_name"
        const val EXTRA_DESCRIPTION = "extra_description"
        const val EXTRA_ROUNDING_MINUTES = "extra_rounding_minutes"
        const val EXTRA_TITLE_PROP = "extra_title_prop"
        const val EXTRA_DATE_PROP = "extra_date_prop"
        const val EXTRA_STATUS_PROP = "extra_status_prop"
        const val EXTRA_STATUS_DONE = "extra_status_done"
        const val EXTRA_WORKSPACE_COLOR = "extra_workspace_color"

        fun buildStartIntent(
            context: Context,
            timer: ActiveTimer,
            workspaceName: String,
            roundingMinutes: Int,
            workspaceColor: String? = null
        ) = Intent(context, TimerForegroundService::class.java).apply {
            action = ACTION_START
            putExtra(EXTRA_PAGE_ID, timer.notionPageId)
            putExtra(EXTRA_ROUNDED_START, timer.roundedStart)
            putExtra(EXTRA_RAW_START, timer.rawStart)
            putExtra(EXTRA_WORKSPACE_NAME, workspaceName)
            putExtra(EXTRA_DESCRIPTION, timer.description)
            putExtra(EXTRA_ROUNDING_MINUTES, roundingMinutes)
            putExtra(EXTRA_TITLE_PROP, timer.propertyMap.timeEntryTitleProp)
            putExtra(EXTRA_DATE_PROP, timer.propertyMap.timeEntryDateProp)
            putExtra(EXTRA_STATUS_PROP, timer.propertyMap.timeEntryStatusProp)
            putExtra(EXTRA_STATUS_DONE, timer.propertyMap.timeEntryStatusDone)
            putExtra(EXTRA_WORKSPACE_COLOR, workspaceColor)
        }
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private var pageId: String = ""
    private var roundedStart: String = ""
    private var workspaceName: String = ""
    private var description: String = ""
    private var roundingMinutes: Int = 15
    private var workspaceColor: String? = null
    private var propertyMap: PropertyMap = PropertyMap()
    private var startMillis: Long = 0L
    /** Set when a Stop from the notification could not reach Notion. */
    private var stopFailed: Boolean = false
    /** Set when a Stop from the notification was refused: a required description or field is empty. */
    private var stopRefused: Boolean = false

    // The timer and workspaces as stored on the phone, kept up to date while the service
    // lives. They say whether the notification's Stop may stop the entry (StopRequirements).
    private var storedTimer: ActiveTimer? = null
    private var storedWorkspaces: List<Workspace> = emptyList()

    private fun watchStopRequirements() {
        val repo = (application as? TimeTrackerApp)?.settingsRepository ?: return
        serviceScope.launch {
            combine(repo.activeTimerFlow, repo.workspacesFlow) { timer, workspaces -> timer to workspaces }
                .catch { e -> android.util.Log.w("TimerForegroundService", "Could not read the stored timer", e) }
                .collect { (timer, workspaces) ->
                    storedTimer = timer
                    storedWorkspaces = workspaces
                }
        }
    }

    /** What the shown timer still needs before it may be stopped, or null (also when unknown). */
    private fun stopBlockedReason(): String? {
        val timer = storedTimer?.takeIf { it.notionPageId == pageId } ?: return null
        return StopRequirements.blockedReason(timer, storedWorkspaces)
    }

    private val handler = Handler(Looper.getMainLooper())
    private val ticker = object : Runnable {
        override fun run() {
            updateNotification()
            handler.postDelayed(this, 1000L)
        }
    }

    /**
     * Resources in the language chosen in Settings. A Service's own context
     * follows the *system* language; only the Activity is locale-wrapped,
     * so the notification's title and Stop button used to stay in the phone's
     * language even when the app was set to another one.
     */
    private var localised: Context = this
    private var localisedFor: String? = null
    private fun refreshLocalisedContext() {
        val repo = (application as? TimeTrackerApp)?.settingsRepository ?: return
        val code = runCatching { runBlocking { repo.localeFlow.first() } }.getOrDefault("system")
        if (code == localisedFor) return
        localised = LocaleHelper.wrap(this, code)
        localisedFor = code
    }

    override fun onCreate() {
        super.onCreate()
        refreshLocalisedContext()
        createNotificationChannel()
        watchStopRequirements()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        // Picks up a language switch made while the timer was already running.
        refreshLocalisedContext()
        when (intent?.action) {
            ACTION_START -> {
                val shownPageId = pageId
                pageId = intent.getStringExtra(EXTRA_PAGE_ID) ?: ""
                if (pageId != shownPageId) {
                    stopRefused = false
                    stopFailed = false
                }
                roundedStart = intent.getStringExtra(EXTRA_ROUNDED_START) ?: ""
                workspaceName = intent.getStringExtra(EXTRA_WORKSPACE_NAME) ?: ""
                description = intent.getStringExtra(EXTRA_DESCRIPTION) ?: ""
                roundingMinutes = intent.getIntExtra(EXTRA_ROUNDING_MINUTES, 15)
                workspaceColor = intent.getStringExtra(EXTRA_WORKSPACE_COLOR)
                propertyMap = PropertyMap(
                    timeEntryTitleProp = intent.getStringExtra(EXTRA_TITLE_PROP) ?: "",
                    timeEntryDateProp = intent.getStringExtra(EXTRA_DATE_PROP) ?: "",
                    timeEntryStatusProp = intent.getStringExtra(EXTRA_STATUS_PROP) ?: "",
                    timeEntryStatusDone = intent.getStringExtra(EXTRA_STATUS_DONE) ?: ""
                )

                val rawStart = intent.getStringExtra(EXTRA_RAW_START) ?: ""
                // A start the app can't read (a date without a time, set by hand in Notion) must not
                // crash the service, which would then crash again on every launch.
                startMillis = runCatching { parseIso(rawStart) }.getOrElse { System.currentTimeMillis() }

                val elapsed = (System.currentTimeMillis() - startMillis) / 1000L
                startForegroundCompat(buildNotification(elapsed.coerceAtLeast(0L)))
                handler.removeCallbacks(ticker)
                handler.post(ticker)
            }
            ACTION_STOP -> {
                handleStop()
            }
            // Android restarted the service after ending the app's process.
            null -> restoreStoredTimer()
        }
        return START_STICKY
    }

    /** The notification of the timer stored on the phone, or none when there is nothing to show. */
    private fun restoreStoredTimer() {
        serviceScope.launch {
            val app = application as TimeTrackerApp
            val timer = if (!app.notionSession.isSignedIn()) null else {
                runCatching { app.settingsRepository.getActiveTimer() }.getOrNull()
            }
            val workspace = timer?.let {
                runCatching { app.settingsRepository.getWorkspaces() }.getOrDefault(emptyList()).firstOrNull { w -> w.id == it.workspaceId }
            }
            // The app may have started a timer meanwhile.
            if (pageId.isNotBlank()) return@launch
            if (timer == null || workspace == null) {
                stopSelf()
                return@launch
            }
            // Android may refuse to show it while the app is in the background; opening the app brings it back.
            runCatching {
                onStartCommand(buildStartIntent(app, timer, workspace.name, workspace.roundingMinutes, workspace.color), 0, 0)
            }.onFailure { e ->
                android.util.Log.w("TimerForegroundService", "Could not show the timer again", e)
                stopSelf()
            }
        }
    }

    /** True while a Stop is being sent, so a second tap doesn't write another end time. */
    private var stopping = false

    private fun handleStop() {
        if (stopping) return
        stopping = true
        handler.removeCallbacks(ticker)
        stopFailed = false
        stopRefused = false
        serviceScope.launch {
            val app = application as TimeTrackerApp
            val pageId = pageId
            if (pageId.isNotBlank()) {
                // The Stop button opens the app while something required is missing, but the
                // notification on screen can be a moment behind: check what is stored now.
                val stored = runCatching { app.settingsRepository.getActiveTimer() }.getOrNull()
                    ?.takeIf { it.notionPageId == pageId }
                val workspaces = runCatching { app.settingsRepository.getWorkspaces() }.getOrDefault(emptyList())
                if (stored != null && StopRequirements.blockedReason(stored, workspaces) != null) {
                    // The entry keeps running; the notification says what to fill in and its
                    // Stop now opens the app.
                    storedTimer = stored
                    storedWorkspaces = workspaces
                    stopRefused = true
                    val elapsed = (System.currentTimeMillis() - startMillis) / 1000L
                    startForegroundCompat(buildNotification(elapsed.coerceAtLeast(0L)))
                    handler.removeCallbacks(ticker)
                    handler.post(ticker)
                    return@launch
                }

                // The start may have been changed on another device or in Notion: read it
                // again, so the stop doesn't put the old one back (same as the Stop button).
                val entry = if (propertyMap.timeEntryDateProp.isBlank()) null else {
                    runCatching { app.notionRepository.fetchEntryState(pageId, propertyMap) }.getOrNull()
                }
                // A start changed on this phone that Notion never got is the right one.
                val notionStart = if (stored?.startUnsaved == true) stored.rawStart else entry?.start

                val rounding = roundingMinutes
                val rawStartMs = StopStart.resolve(startMillis, notionStart)
                val startMs = if (rounding == 0) rawStartMs else roundToNearest(rawStartMs, rounding)
                val nowMs = System.currentTimeMillis()
                val endMs = if (rounding == 0) nowMs
                else {
                    val minEnd = startMs + rounding * 60_000L
                    val rounded = roundToNearest(nowMs, rounding)
                    if (rounded < minEnd) minEnd else rounded
                }
                val startISO = toNotionDateTime(startMs)
                val endISO = toNotionDateTime(endMs)

                val stopped = runCatching {
                    // Stopped on another device or in Notion: the end time it got there stays.
                    if (StopStart.alreadyStopped(entry, propertyMap.timeEntryStatusRunning)) return@runCatching
                    app.notionRepository.stopTimeEntry(
                        pageId = pageId,
                        startISO = startISO,
                        endISO = endISO,
                        propertyMap = propertyMap
                    )
                }
                if (stopped.isFailure) {
                    // The entry is still running in Notion. Clearing the local
                    // timer here would lose it silently; offline, that meant
                    // one tap on Stop and the entry ran on forever with nobody
                    // tracking it. Keep the timer and say so on the
                    // notification instead, so it can be stopped again.
                    android.util.Log.e("TimerForegroundService", "Stop failed", stopped.exceptionOrNull())
                    stopFailed = true
                    val elapsed = (System.currentTimeMillis() - startMillis) / 1000L
                    startForegroundCompat(buildNotification(elapsed.coerceAtLeast(0L)))
                    handler.removeCallbacks(ticker)
                    handler.post(ticker)
                    return@launch
                }
                val activeTimer = app.settingsRepository.getActiveTimer()
                if (activeTimer != null && activeTimer.notionPageId == pageId) {
                    app.settingsRepository.clearActiveTimer()
                }
                // Explicit package: only this app's own receiver (MainActivity) gets the page ID.
                sendBroadcast(Intent(ACTION_TIMER_STOPPED).apply {
                    setPackage(packageName)
                    putExtra(EXTRA_PAGE_ID, pageId)
                })
            }
            // Another timer was started while this one was being stopped: it keeps its notification.
            if (this@TimerForegroundService.pageId == pageId) stopSelf()
        }.invokeOnCompletion { stopping = false }
    }

    private fun updateNotification() {
        if (pageId.isBlank()) return
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val elapsed = (System.currentTimeMillis() - startMillis) / 1000L
        nm.notify(NOTIFICATION_ID, buildNotification(elapsed.coerceAtLeast(0L)))
    }

    override fun onDestroy() {
        handler.removeCallbacks(ticker)
        serviceScope.cancel()
        super.onDestroy()
    }

    private fun buildNotification(elapsedSecs: Long): Notification {
        val contentTitle = if (description.isNotBlank())
            "⏱ $workspaceName – $description" else "⏱ $workspaceName"
        val elapsedStr = formatElapsed(elapsedSecs)
        val blockedReason = stopBlockedReason()
        val contentText = when {
            stopFailed -> "$elapsedStr · ${localised.getString(R.string.error_stop_from_notification_failed)}"
            stopRefused && blockedReason == StopRequirements.DESCRIPTION ->
                "$elapsedStr · ${localised.getString(R.string.toast_description_before_stopping)}"
            stopRefused && blockedReason != null ->
                "$elapsedStr · ${localised.getString(R.string.toast_required_before_stopping)}"
            else -> elapsedStr
        }

        val openIntent = PendingIntent.getActivity(
            this, 0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        // While a required description or field is empty, Stop opens the app on the running
        // timer, which says what to fill in, instead of stopping (as the Windows app refuses
        // to stop). It has to be decided here: a service started from a notification button
        // may not open a screen itself (Android 12 and later).
        val stopIntent = if (blockedReason != null) {
            PendingIntent.getActivity(
                this, 2,
                Intent(this, MainActivity::class.java).apply {
                    action = ACTION_STOP_IN_APP
                    putExtra(EXTRA_PAGE_ID, pageId)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        } else {
            PendingIntent.getService(
                this, 1,
                Intent(this, TimerForegroundService::class.java).apply { action = ACTION_STOP },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }

        val stopAction = NotificationCompat.Action.Builder(
            R.drawable.ic_notification,
            localised.getString(R.string.notification_action_stop),
            stopIntent
        ).build()

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(contentTitle)
            .setContentText(contentText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(openIntent)
            .addAction(stopAction)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)

        workspaceColor?.ifBlank { null }?.let { colorStr ->
            runCatching {
                val parsedColor = Color.parseColor(if (colorStr.startsWith("#")) colorStr else "#$colorStr")
                builder.setColor(parsedColor)
                builder.setColorized(true)
            }
        }

        // No progress bar: a timer has no target time, so there is nothing to fill.
        return builder.build()
    }

    private fun createNotificationChannel() {
        val channel = NotificationChannel(
            CHANNEL_ID,
            localised.getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = localised.getString(R.string.notification_channel_description)
            setShowBadge(false)
        }
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(channel)
    }



    override fun onBind(intent: Intent?) = null

    private fun formatElapsed(totalSeconds: Long): String {
        val h = totalSeconds / 3600
        val m = (totalSeconds % 3600) / 60
        val s = totalSeconds % 60
        return "%02d:%02d:%02d".format(h, m, s)
    }



    private fun roundToNearest(ms: Long, minutes: Int): Long {
        val intervalMs = minutes * 60_000L
        return Math.round(ms.toDouble() / intervalMs) * intervalMs
    }

    private fun parseIso(iso: String): Long {
        return java.time.OffsetDateTime.parse(iso).toInstant().toEpochMilli()
    }

    // Seconds are dropped to match the rest of the app (and the desktop one).
    private fun toNotionDateTime(ms: Long): String {
        val odt = java.time.Instant.ofEpochMilli(ms).atZone(java.time.ZoneId.systemDefault())
            .withSecond(0).withNano(0)
        return java.time.format.DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(odt)
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }
}

