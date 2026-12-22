package to.wim.timetracker.data.repository

import kotlinx.coroutines.launch
import to.wim.timetracker.data.api.AuthApi
import to.wim.timetracker.data.api.AuthClient
import to.wim.timetracker.data.api.AuthResult
import to.wim.timetracker.data.api.AuthServer
import to.wim.timetracker.data.api.Pkce
import to.wim.timetracker.data.api.TokenResult
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.URI
import java.net.URLDecoder

class NotionSessionTest {
    private class MemoryStore(var session: StoredSession? = null) : TokenStore {
        var verifier: String? = null

        override fun loadSession() = session

        override fun saveSession(session: StoredSession?) {
            this.session = session
        }

        override fun loadPendingVerifier() = verifier

        override fun savePendingVerifier(verifier: String?) {
            this.verifier = verifier
        }
    }

    private class FakeApi(
        val onExchange: suspend (String, String, String) -> AuthResult = { _, _, _ -> error("not expected") },
        val onRefresh: suspend (String) -> AuthResult = { error("not expected") },
    ) : AuthApi {
        val refreshCalls = mutableListOf<String>()
        val exchangeCalls = mutableListOf<Triple<String, String, String>>()

        override suspend fun exchange(code: String, state: String, verifier: String): AuthResult {
            exchangeCalls += Triple(code, state, verifier)
            return onExchange(code, state, verifier)
        }

        override suspend fun refresh(refreshToken: String): AuthResult {
            refreshCalls += refreshToken
            return onRefresh(refreshToken)
        }
    }

    private val signedIn = StoredSession("old", "nrt_old", "Team", "w1")

    private fun query(url: String): Map<String, String> =
        URI(url).rawQuery.split("&").associate {
            val (k, v) = it.split("=", limit = 2)
            k to URLDecoder.decode(v, "UTF-8")
        }

    @Test
    fun `the challenge is the sha256 of the verifier, both URL-safe`() {
        val pkce = Pkce.create()
        assertTrue(pkce.verifier.matches(Regex("[A-Za-z0-9_-]{43}")))
        assertEquals(Pkce.challengeFor(pkce.verifier), pkce.challenge)
        // RFC 7636 appendix B example.
        assertEquals(
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
            Pkce.challengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
        )
    }

    @Test
    fun `the Dev build signs in through its own app link`() {
        assertEquals("android", AuthServer.platform("to.wim.timetracker"))
        assertEquals("android-debug", AuthServer.platform("to.wim.timetracker.debug"))
    }

    @Test
    fun `sign-in sends the challenge, then swaps the code with the matching verifier`() = runBlocking {
        val store = MemoryStore()
        val api = FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("ntn", "nrt", "Team", "w1")) })
        val session = NotionSession(store, api)

        val url = session.beginSignIn("android", serverUrl = "https://auth.test")
        val params = query(url)
        assertTrue(url.startsWith("https://auth.test/start?"))
        assertEquals("android", params["platform"])
        val events = async(start = CoroutineStart.UNDISPATCHED) { session.events.first() }

        session.completeSignIn(code = "the-code", state = "the-state", error = null)

        val (code, state, verifier) = api.exchangeCalls.single()
        assertEquals("the-code", code)
        assertEquals("the-state", state)
        assertEquals(params["challenge"], Pkce.challengeFor(verifier))
        assertEquals(StoredSession("ntn", "nrt", "Team", "w1"), store.session)
        assertEquals(NotionAccount("Team"), session.account.value)
        assertEquals("ntn", session.token())
        assertNull(store.verifier)
        assertEquals(SessionEvent.SignedIn("Team"), events.await())
    }

    private class FakeAccountData(var owner: AccountKey? = null) : AccountData {
        var switched = 0

        /** Whether a sign-in was already stored when the data was switched. */
        var signedInWhenSwitched: Boolean? = null
        var store: MemoryStore? = null
        var storageFull = false

        override suspend fun owner() = owner

        override suspend fun setOwner(key: AccountKey) {
            owner = key
        }

        override suspend fun switchTo(key: AccountKey) {
            switched += 1
            signedInWhenSwitched = store?.session != null
            if (storageFull) throw java.io.IOException("No space left")
            owner = key
        }
    }

    private suspend fun signIn(session: NotionSession) {
        session.beginSignIn("android")
        session.completeSignIn(code = "c", state = "s", error = null)
    }

    @Test
    fun `another account signing in removes the previous account's data before its sign-in is stored`() = runBlocking {
        val store = MemoryStore()
        val data = FakeAccountData(AccountKey("w1", "alice")).also { it.store = store }
        val api = FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("ntn-bob", "nrt", "Team", "w1")) })
        val asked = mutableListOf<String>()
        val session = NotionSession(store, api, data) { token -> asked += token; "bob" }
        val events = async(start = CoroutineStart.UNDISPATCHED) { session.events.first() }

        signIn(session)

        assertEquals(listOf("ntn-bob"), asked)
        assertEquals(1, data.switched)
        assertEquals(false, data.signedInWhenSwitched)
        assertEquals(AccountKey("w1", "bob"), data.owner)
        assertEquals(SessionEvent.SignedIn("Team", accountChanged = true), events.await())
    }

    @Test
    fun `the previous sign-in is gone before its data is replaced, and the screens hear it when that fails`() = runBlocking {
        val store = MemoryStore(signedIn)
        val data = FakeAccountData(AccountKey("w1", "alice")).also { it.store = store }
        val api = FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("ntn-bob", "nrt", "Team", "w1")) })
        signIn(NotionSession(store, api, data) { "bob" })
        assertEquals(false, data.signedInWhenSwitched)
        assertEquals("ntn-bob", store.session?.accessToken)

        val fullStore = MemoryStore(signedIn)
        val full = FakeAccountData(AccountKey("w1", "alice")).also { it.store = fullStore; it.storageFull = true }
        val session = NotionSession(fullStore, api, full) { "bob" }
        val events = async(start = CoroutineStart.UNDISPATCHED) { session.events.first() }
        signIn(session)
        assertEquals(SessionEvent.SignInFailed("No space left"), events.await())
        assertNull(session.account.value)
        assertEquals(AccountKey("w1", "alice"), full.owner)
    }

    @Test
    fun `the same account signing in again after signing out keeps its data`() = runBlocking {
        val store = MemoryStore()
        val data = FakeAccountData()
        val api = FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("ntn", "nrt", "Team", "w1")) })
        val session = NotionSession(store, api, data) { "alice" }

        signIn(session)
        session.signOut()
        assertEquals(AccountKey("w1", "alice"), data.owner)
        val events = async(start = CoroutineStart.UNDISPATCHED) { session.events.first() }
        signIn(session)

        assertEquals(0, data.switched)
        assertEquals(SessionEvent.SignedIn("Team"), events.await())
    }

    @Test
    fun `when Notion can't say who signed in, the data may be a colleague's and the sign-in fails`() = runBlocking {
        val failing: suspend (String) -> String? = { throw Exception("offline") }
        val same = FakeAccountData(AccountKey("w1", "alice"))
        val store = MemoryStore()
        val session = NotionSession(store, FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("a", "r", "Team", "w1")) }), same, userIdOf = failing)
        val events = async(start = CoroutineStart.UNDISPATCHED) { session.events.first() }
        signIn(session)
        assertEquals(SessionEvent.SignInFailed("account_unknown"), events.await())
        assertEquals(0, same.switched)
        assertEquals(AccountKey("w1", "alice"), same.owner)
        assertNull(store.session)

        // Another workspace is another account for certain.
        val other = FakeAccountData(AccountKey("w1", "alice"))
        signIn(NotionSession(MemoryStore(), FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("a", "r", "Other", "w2")) }), other, userIdOf = failing))
        assertEquals(1, other.switched)
        assertEquals(AccountKey("w2", null), other.owner)
    }

    @Test
    fun `an owner looked up while someone else signs in is not written over theirs`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val data = FakeAccountData(AccountKey("w1", null))
        val api = FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("bob", "nrt_bob", "Other", "w2")) })
        var asked = 0
        val session = NotionSession(MemoryStore(signedIn), api, data) { token ->
            // The first question, about the old sign-in, is still waiting when the second person signs in.
            if (token == "old" && asked++ == 0) gate.await()
            if (token == "old") "alice" else "bob"
        }
        val claiming = async(start = CoroutineStart.UNDISPATCHED) { session.claimAccountData() }
        signIn(session)
        assertEquals(AccountKey("w2", "bob"), data.owner)
        gate.complete(Unit)
        claiming.await()
        assertEquals(AccountKey("w2", "bob"), data.owner)
    }

    @Test
    fun `a colleague signing in on top of a sign-in without a known user gets another account`() = runBlocking {
        val data = FakeAccountData(AccountKey("w1", null))
        val api = FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("bob", "nrt_bob", "Team", "w1")) })
        val session = NotionSession(MemoryStore(signedIn), api, data) { token -> if (token == "old") "alice" else "bob" }
        signIn(session)
        assertEquals(1, data.switched)
        assertEquals(AccountKey("w1", "bob"), data.owner)
    }

    @Test
    fun `a renewal that answers after signing out does not sign in again`() = runBlocking {
        for (answer in listOf(AuthResult.Success(TokenResult("new", "nrt_new", null, null)), AuthResult.Refused("invalid_grant"))) {
            val gate = CompletableDeferred<Unit>()
            val store = MemoryStore(signedIn)
            val session = NotionSession(store, FakeApi(onRefresh = { gate.await(); answer }))
            val refreshed = async(start = CoroutineStart.UNDISPATCHED) { session.refresh("old") }
            session.signOut()
            gate.complete(Unit)
            assertNull(refreshed.await())
            assertNull(store.session)
            assertNull(session.account.value)
        }
    }

    @Test
    fun `a renewal that answers after another account signed in leaves that sign-in alone`() = runBlocking {
        for (answer in listOf(AuthResult.Success(TokenResult("new", "nrt_new", null, null)), AuthResult.Refused("invalid_grant"))) {
            val gate = CompletableDeferred<Unit>()
            val store = MemoryStore(signedIn)
            val api = FakeApi(
                onExchange = { _, _, _ -> AuthResult.Success(TokenResult("bob", "nrt_bob", "Other", "w2")) },
                onRefresh = { gate.await(); answer },
            )
            val session = NotionSession(store, api)
            val refreshed = async(start = CoroutineStart.UNDISPATCHED) { session.refresh("old") }
            val switched = async(start = CoroutineStart.UNDISPATCHED) { signIn(session) }
            gate.complete(Unit)
            switched.await()
            refreshed.await()
            assertEquals(StoredSession("bob", "nrt_bob", "Other", "w2"), store.session)
        }
    }

    @Test
    fun `a phone that was already signed in claims the data it has`() = runBlocking {
        val data = FakeAccountData()
        NotionSession(MemoryStore(signedIn), FakeApi(), data).claimAccountData()
        assertEquals(AccountKey("w1", null), data.owner)

        val signedOut = FakeAccountData()
        NotionSession(MemoryStore(), FakeApi(), signedOut).claimAccountData()
        assertNull(signedOut.owner)
    }

    @Test
    fun `an owner recorded without its user learns the user, so a colleague in the same workspace is someone else`() = runBlocking {
        val alice: suspend (String) -> String? = { "alice" }
        val data = FakeAccountData(AccountKey("w1", null))
        NotionSession(MemoryStore(signedIn), FakeApi(), data, userIdOf = alice).claimAccountData()
        assertEquals(AccountKey("w1", "alice"), data.owner)
        assertEquals(false, data.owner!!.sameAccountAs(AccountKey("w1", "bob")))

        // Offline: stays as it was, and is asked again at the next start.
        val offline = FakeAccountData(AccountKey("w1", null))
        NotionSession(MemoryStore(signedIn), FakeApi(), offline) { throw Exception("offline") }.claimAccountData()
        assertEquals(AccountKey("w1", null), offline.owner)
    }

    @Test
    fun `cancelling on Notion's page or an unexpected link does nothing`() = runBlocking {
        val store = MemoryStore()
        val api = FakeApi()
        val session = NotionSession(store, api)
        session.beginSignIn("android")
        session.completeSignIn(code = null, state = "s", error = "access_denied")
        // No sign-in waiting any more: a second link (or one from elsewhere) is ignored.
        session.completeSignIn(code = "c", state = "s", error = null)
        assertTrue(api.exchangeCalls.isEmpty())
        assertNull(session.account.value)
    }

    @Test
    fun `a refused code is reported and nothing is saved`() = runBlocking {
        val store = MemoryStore()
        val session = NotionSession(store, FakeApi(onExchange = { _, _, _ -> AuthResult.Refused("invalid_grant") }))
        session.beginSignIn("android")
        val events = async(start = CoroutineStart.UNDISPATCHED) { session.events.first() }
        session.completeSignIn("c", "s", null)
        assertEquals(SessionEvent.SignInFailed("invalid_grant"), events.await())
        assertNull(store.session)
    }

    @Test
    fun `requests failing at the same time share one refresh`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val store = MemoryStore(signedIn)
        val api = FakeApi(onRefresh = {
            gate.await()
            AuthResult.Success(TokenResult("new", "nrt_new", null, null))
        })
        val session = NotionSession(store, api)

        val results = List(3) { async { session.refresh("old") } }
        gate.complete(Unit)
        assertEquals(listOf("new", "new", "new"), results.awaitAll())
        assertEquals(listOf("nrt_old"), api.refreshCalls)
        // The workspace is kept when the refresh answer leaves it out.
        assertEquals(StoredSession("new", "nrt_new", "Team", "w1"), store.session)
    }

    @Test
    fun `a request started under an earlier sign-in is not retried as the account signed in now`() = runBlocking {
        val store = MemoryStore(signedIn)
        val session = NotionSession(
            store,
            FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("other", "nrt_other", "Other", "w2")) }),
        )
        // Account A's request is on its way; meanwhile A signs out and B signs in.
        session.signOut()
        session.beginSignIn("android")
        session.completeSignIn(code = "code", state = "state", error = null)
        assertEquals("other", session.token())

        // Notion refuses A's old token: the request must fail, not run again with B's token.
        assertNull(session.refresh("old"))
        assertEquals("other", session.token())
    }

    @Test
    fun `a refused refresh token signs out and says so`() = runBlocking {
        val store = MemoryStore(signedIn)
        val session = NotionSession(store, FakeApi(onRefresh = { AuthResult.Refused("invalid_grant") }))
        val events = async(start = CoroutineStart.UNDISPATCHED) { session.events.first() }
        assertNull(session.refresh("old"))
        assertNull(store.session)
        assertNull(session.account.value)
        assertEquals(SessionEvent.Expired, events.await())
    }

    @Test
    fun `a server problem during refresh keeps the sign-in`() = runBlocking {
        val store = MemoryStore(signedIn)
        val session = NotionSession(store, FakeApi(onRefresh = { AuthResult.Failed("HTTP 502") }))
        val failure = runCatching { session.refresh("old") }.exceptionOrNull()
        assertTrue(failure?.message.orEmpty().contains("renew"))
        assertEquals(signedIn, store.session)
    }

    @Test
    fun `the server's answers are read as success, refused or failed`() {
        val ok = AuthClient.parseAuthResponse(200, """{"access_token":"a","refresh_token":"r","workspace_name":"W","workspace_id":"w"}""")
        assertEquals(AuthResult.Success(TokenResult("a", "r", "W", "w")), ok)
        assertEquals(AuthResult.Refused("invalid_grant"), AuthClient.parseAuthResponse(400, """{"error":"invalid_grant"}"""))
        assertEquals(AuthResult.Failed("notion_error"), AuthClient.parseAuthResponse(502, """{"error":"notion_error"}"""))
        assertEquals(AuthResult.Failed("HTTP 500"), AuthClient.parseAuthResponse(500, "not json"))
    }

    @Test
    fun `a renewed sign-in is kept when the request that asked for it is cancelled`() = runBlocking {
        val store = MemoryStore(signedIn)
        val asked = CompletableDeferred<Unit>()
        val answer = CompletableDeferred<AuthResult>()
        val session = NotionSession(store, FakeApi(onRefresh = { asked.complete(Unit); answer.await() }))
        val request = launch { session.refresh("old") }
        asked.await()
        request.cancel()
        answer.complete(AuthResult.Success(TokenResult("new", "nrt_new", "Team", "w1")))
        request.join()
        assertEquals("nrt_new", store.session?.refreshToken)
        assertEquals("new", session.token())
    }

    @Test
    fun `a sign-in that can't be written to the phone fails instead of lasting until the app ends`() = runBlocking {
        var stored: StoredSession? = null
        val store = object : TokenStore {
            override fun loadSession() = stored

            // As SharedPreferences: the value is there in memory although the disk refused it.
            override fun saveSession(session: StoredSession?) {
                stored = session
                if (session != null) throw java.io.IOException("full")
            }

            override fun loadPendingVerifier() = "verifier"

            override fun savePendingVerifier(verifier: String?) = Unit
        }
        val api = FakeApi(onExchange = { _, _, _ -> AuthResult.Success(TokenResult("ntn", "nrt", "Team", "w1")) })
        val signIn = NotionSession(store, api)
        val event = async(start = CoroutineStart.UNDISPATCHED) { signIn.events.first() }
        signIn.completeSignIn(code = "c", state = "s", error = null)
        assertTrue(event.await() is SessionEvent.SignInFailed)
        assertNull(signIn.account.value)
        assertEquals("", signIn.token())
    }
}
