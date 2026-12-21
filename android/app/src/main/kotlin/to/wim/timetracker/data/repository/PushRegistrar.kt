package to.wim.timetracker.data.repository

import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** This phone's push address (Firebase Cloud Messaging registration token). */
interface PushTokens {
    /** The current token, created when needed; null when Firebase can't give one (no Play services). */
    suspend fun token(): String?

    /**
     * Forgets the token, so Firebase has no address for this phone until asked again. Throws when
     * that didn't work (offline).
     */
    suspend fun delete()
}

/** The sign-in server's /devices (worker/src/push.js). */
interface DeviceApi {
    suspend fun register(pushToken: String)

    suspend fun unregister(pushToken: String, notionToken: String)
}

/** Which push token the server has for this phone (device-only, never backed up). */
interface RegisteredPushToken {
    fun get(): String?

    fun set(token: String?)
}

/**
 * Keeps the sign-in server's list of this user's phones in line with this phone: registered while
 * signed in with settings sync on (then timers started on Windows show their notification here),
 * removed when sync is turned off or on sign-out. Failures are left for the next app start.
 */
class PushRegistrar(
    private val wanted: suspend () -> Boolean,
    private val notionToken: () -> String,
    private val tokens: PushTokens,
    private val api: DeviceApi,
    private val registered: RegisteredPushToken,
) {
    private val mutex = Mutex()

    /** Registers or removes this phone, whichever the current settings call for. */
    suspend fun update() = mutex.withLock {
        if (registered.get() == TO_BE_DROPPED) {
            tokens.delete()
            registered.set(null)
        }
        if (wanted()) {
            val token = tokens.token() ?: return@withLock
            api.register(token)
            registered.set(token)
        } else {
            removeLocked(notionToken())
        }
    }

    /** Firebase gave this phone a new address. */
    suspend fun onNewToken(token: String) = mutex.withLock {
        if (!wanted()) return@withLock
        api.register(token)
        registered.set(token)
    }

    /** On sign-out, with the sign-in that was just removed. */
    suspend fun signedOut(previousNotionToken: String) = mutex.withLock { removeLocked(previousNotionToken) }

    /**
     * Another account signed in on this phone without the previous one signing out first. The
     * server still lists this phone's address under the previous account and can't be told (its
     * sign-in is gone), so the address itself is dropped: that account's timers reach no phone,
     * and the new account registers a fresh one.
     */
    suspend fun accountChanged() {
        mutex.withLock { removeLocked("") }
        update()
    }

    private suspend fun removeLocked(notionToken: String) {
        val token = registered.get() ?: return
        // Either is enough: the server also forgets addresses Firebase reports gone.
        val unregistered =
            token != TO_BE_DROPPED && notionToken.isNotBlank() && runCatching { api.unregister(token, notionToken) }.isSuccess
        val deleted = runCatching { tokens.delete() }.isSuccess
        registered.set(if (unregistered || deleted) null else TO_BE_DROPPED)
    }

    private companion object {
        /**
         * Remembered instead of the address when neither worked (offline): the server may still
         * send that account's timers here, so the address goes before anything is registered again.
         */
        const val TO_BE_DROPPED = "to-be-dropped"
    }
}
