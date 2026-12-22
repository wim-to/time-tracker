package to.wim.timetracker.data.repository

import to.wim.timetracker.data.api.AuthApi
import to.wim.timetracker.data.api.AuthResult
import to.wim.timetracker.data.api.AuthServer
import to.wim.timetracker.data.api.NotionAuth
import to.wim.timetracker.data.api.Pkce
import to.wim.timetracker.data.api.TokenResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/** The Notion sign-in as stored on this device (encrypted, never backed up). */
data class StoredSession(
    val accessToken: String,
    val refreshToken: String?,
    val workspaceName: String,
    val workspaceId: String?,
)

/** What the screens may know about the sign-in: not the token. */
data class NotionAccount(val workspaceName: String)

/** Where the sign-in is kept. SettingsRepository implements it; tests use a map. */
interface TokenStore {
    fun loadSession(): StoredSession?

    fun saveSession(session: StoredSession?)

    /** The verifier of a sign-in waiting for the browser, kept in case Android ends the app meanwhile. */
    fun loadPendingVerifier(): String?

    fun savePendingVerifier(verifier: String?)
}

sealed interface SessionEvent {
    /** [accountChanged]: another account's data was on this phone and has been set aside. */
    data class SignedIn(val workspaceName: String, val accountChanged: Boolean = false) : SessionEvent

    data class SignInFailed(val message: String) : SessionEvent

    /** Notion no longer accepts the sign-in: the user has to sign in again. */
    data object Expired : SessionEvent
}

/**
 * "Sign in with Notion" and keeping the sign-in fresh. Plain Kotlin (the browser is opened by
 * the screen, storage and the sign-in server are passed in), so it is unit tested. Same flow
 * and rules as the Windows app's electron/notionAuth.cjs.
 */
class NotionSession(
    private val store: TokenStore,
    private val api: AuthApi,
    /** What on this phone belongs to an account; set aside when a different account signs in. */
    private val accountData: AccountData? = null,
    /** Runs the switch to another account while no settings sync is under way. */
    private val whileNotSyncing: suspend (suspend () -> Boolean) -> Boolean = { it() },
    /** The Notion user id behind an access token, or null when Notion can't be asked. */
    private val userIdOf: suspend (accessToken: String) -> String? = { null },
) : NotionAuth {
    private val _account = MutableStateFlow(store.loadSession()?.toAccount())
    val account: StateFlow<NotionAccount?> = _account.asStateFlow()

    private val _events = MutableSharedFlow<SessionEvent>(extraBufferCapacity = 8)
    val events: SharedFlow<SessionEvent> = _events.asSharedFlow()

    private val refreshMutex = Mutex()

    /**
     * The access tokens of the current sign-in: the stored one and the ones it was renewed into.
     * A request that started under an earlier sign-in must never be retried with this one's token.
     */
    private val currentSignInTokens: MutableSet<String> =
        java.util.Collections.synchronizedSet(mutableSetOf<String>()).apply { store.loadSession()?.let { add(it.accessToken) } }

    fun isSignedIn(): Boolean = _account.value != null

    override fun token(): String = store.loadSession()?.accessToken.orEmpty()

    /** Starts a sign-in: remembers a new verifier and returns the page to open in the browser. */
    fun beginSignIn(platform: String, serverUrl: String = AuthServer.URL): String {
        val pkce = Pkce.create()
        store.savePendingVerifier(pkce.verifier)
        return AuthServer.startUrl(platform, pkce.challenge, serverUrl)
    }

    /**
     * Finishes a sign-in with what the browser sent back to the app link. Reports the outcome
     * on [events]; a sign-in the user cancelled on Notion's page is ended quietly.
     */
    suspend fun completeSignIn(code: String?, state: String?, error: String?) {
        val verifier = store.loadPendingVerifier()
        store.savePendingVerifier(null)
        when {
            error == "access_denied" -> return
            verifier == null -> return // Not started here, or already handled.
            error != null || code.isNullOrBlank() || state.isNullOrBlank() -> {
                _events.emit(SessionEvent.SignInFailed(error ?: "invalid_callback"))
                return
            }
        }
        when (val result = api.exchange(code!!, state!!, verifier!!)) {
            is AuthResult.Success -> {
                // Signed in on top of another sign-in whose user was never recorded: last chance to
                // learn it, or a colleague in the same workspace would count as the same account.
                runCatching { claimAccountData() }
                // Before the sign-in is stored, so nothing can sync or show the old data with it.
                val userId = accountData?.let { runCatching { userIdOf(result.tokens.accessToken) }.getOrNull() }
                val signedIn = AccountKey.of(result.tokens.workspaceId, userId)
                if (accountData?.owner()?.mayBelongToSomeoneElse(signedIn) == true) {
                    _events.emit(SessionEvent.SignInFailed("account_unknown"))
                    return
                }
                val accountChanged = try {
                    whileNotSyncing {
                        val changed = accountData?.let { AccountSwitch.onSignIn(it, signedIn) { store.saveSession(null) } } ?: false
                        save(result.tokens, previous = null)
                        changed
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // E.g. the storage is full. The previous sign-in may be gone already; the screens must say so.
                    if (store.loadSession() == null) signOut()
                    _events.emit(SessionEvent.SignInFailed(e.message ?: "storage"))
                    return
                }
                _events.emit(SessionEvent.SignedIn(_account.value?.workspaceName.orEmpty(), accountChanged))
            }
            is AuthResult.Refused -> _events.emit(SessionEvent.SignInFailed(result.error))
            is AuthResult.Failed -> _events.emit(SessionEvent.SignInFailed(result.message))
        }
    }

    /**
     * Marks the data on a phone that was signed in before owners were recorded as this sign-in's,
     * and adds the user to an owner recorded without one (Notion could not be asked then). Without
     * the user, someone else in the same workspace would count as the same account.
     */
    suspend fun claimAccountData() {
        val data = accountData ?: return
        val session = store.loadSession() ?: return
        AccountSwitch.claimForCurrent(data, AccountKey.of(session.workspaceId, null))
        val owner = data.owner() ?: return
        if (owner.userId != null || owner.workspaceId != session.workspaceId) return
        val userId = runCatching { userIdOf(session.accessToken) }.getOrNull() ?: return
        // Someone else can have signed in while Notion was asked: the data is theirs by then.
        whileNotSyncing {
            val sameSignIn = session.accessToken in currentSignInTokens && data.owner() == owner
            if (sameSignIn) AccountKey.of(session.workspaceId, userId)?.let { data.setOwner(it) }
            sameSignIn
        }
    }

    fun signOut() {
        store.saveSession(null)
        currentSignInTokens.clear()
        _account.value = null
    }

    /**
     * A new access token after Notion refused [failedToken], or null when the user has to sign
     * in again. Calls at the same time share one refresh; one that comes after another call
     * already renewed the token just gets the new token. A call that started under an earlier
     * sign-in (signed out, or another account signed in meanwhile) gets null: it must not run
     * again as the account that is signed in now.
     */
    override suspend fun refresh(failedToken: String): String? = refreshMutex.withLock {
        val current = store.loadSession() ?: return@withLock null
        if (current.accessToken != failedToken) {
            return@withLock current.accessToken.takeIf { failedToken in currentSignInTokens }
        }
        val refreshToken = current.refreshToken
        if (refreshToken.isNullOrBlank()) {
            expire()
            return@withLock null
        }
        val result = api.refresh(refreshToken)
        // Signed out, or someone else signed in, while Notion was asked: the answer belongs to a
        // sign-in that is gone and must not bring it back, or end the one that is there now.
        if (store.loadSession() != current) return@withLock null
        when (result) {
            is AuthResult.Success -> {
                save(result.tokens, previous = current)
                result.tokens.accessToken
            }
            is AuthResult.Refused -> {
                expire()
                null
            }
            // The server or the network had trouble: keep the sign-in, this call fails.
            is AuthResult.Failed -> throw Exception("Could not renew the Notion sign-in (${result.message})")
        }
    }

    private suspend fun expire() {
        signOut()
        _events.emit(SessionEvent.Expired)
    }

    private fun save(tokens: TokenResult, previous: StoredSession?) {
        val session = StoredSession(
            accessToken = tokens.accessToken,
            refreshToken = tokens.refreshToken ?: previous?.refreshToken,
            workspaceName = tokens.workspaceName ?: previous?.workspaceName.orEmpty(),
            workspaceId = tokens.workspaceId ?: previous?.workspaceId,
        )
        if (previous == null) currentSignInTokens.clear()
        currentSignInTokens += session.accessToken
        store.saveSession(session)
        _account.value = session.toAccount()
    }

    private fun StoredSession.toAccount() = NotionAccount(workspaceName)
}
