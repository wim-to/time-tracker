package to.wim.timetracker.data.repository

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import to.wim.timetracker.data.api.PushResult
import to.wim.timetracker.data.api.SyncApi
import to.wim.timetracker.data.models.SyncPayload
import to.wim.timetracker.data.models.Workspace
import java.time.Instant

class SettingsSyncerTest {
    private val t1 = "2026-10-31T10:00:00.000Z"
    private val t2 = "2026-10-31T11:00:00.000Z"
    private val t3 = "2026-10-31T12:00:00.000Z"
    private val now = Instant.parse("2026-10-31T13:00:00.000Z").toEpochMilli()

    private fun ws(id: String, name: String = id) = Workspace(id = id, name = name)

    private fun settings(at: String, vararg workspaces: Workspace) = SyncPayload(updatedAt = at, workspaces = workspaces.toList())

    /** Stores as SettingsRepository does: a change made since the state was read is never overwritten. */
    private class FakeStore(var workspaces: List<Workspace>, var changedAt: String?, var synced: SyncPayload?) : SyncStore {
        var enabled = true
        var sent: SyncPayload? = null

        fun edit(at: String, workspaces: List<Workspace>) {
            this.workspaces = workspaces
            changedAt = at
        }

        override suspend fun isSyncEnabled() = enabled

        override suspend fun syncState() = SyncState(SyncPayload(changedAt.orEmpty(), workspaces), changedAt, synced?.updatedAt, synced, sent)

        override suspend fun applySynced(seen: SyncState, settings: SyncPayload, remote: SyncPayload): Boolean {
            if (changedAt != seen.settingsUpdatedAt) return false
            workspaces = settings.workspaces
            changedAt = settings.updatedAt
            synced = remote
            sent = null
            return true
        }

        override suspend fun markPushed(seen: SyncState, pushed: SyncPayload) {
            if (changedAt == seen.settingsUpdatedAt) changedAt = pushed.updatedAt
            synced = pushed
            sent = null
        }

        override suspend fun markSending(sent: SyncPayload?) {
            this.sent = sent
        }

        override suspend fun stopSyncing() {
            enabled = false
            synced = null
            sent = null
        }

        override suspend fun removeOldSyncPage() = Unit
    }

    private class FakeServer(var stored: SyncPayload? = null) : SyncApi {
        val puts = mutableListOf<SyncPayload>()
        var beforePut: suspend () -> Unit = {}
        var afterGet: suspend () -> Unit = {}
        /** The date the server stores a push under when the phone's clock is wrong. */
        var ownDate: String? = null
        /** The next push is stored, but its answer never arrives. */
        var loseAnswer = false

        override suspend fun get() = stored.also { afterGet() }

        override suspend fun put(payload: SyncPayload, base: String?): PushResult {
            beforePut()
            if (stored?.updatedAt != base) return PushResult(false, stored)
            puts += payload
            stored = payload.copy(updatedAt = ownDate ?: payload.updatedAt)
            if (loseAnswer) {
                loseAnswer = false
                throw java.io.IOException("connection lost")
            }
            return PushResult(true, stored)
        }

        override suspend fun delete() {
            stored = null
        }
    }

    private fun syncer(store: SyncStore, api: SyncApi) = SettingsSyncer(store, api) { now }

    @Test
    fun `newer settings are taken over`() = runBlocking {
        val store = FakeStore(listOf(ws("a")), t1, settings(t1, ws("a")))
        syncer(store, FakeServer(settings(t2, ws("a"), ws("b")))).syncNow()
        assertEquals(listOf("a", "b"), store.workspaces.map { it.id })
        assertEquals(t2, store.changedAt)
        assertEquals(t2, store.synced?.updatedAt)
    }

    @Test
    fun `a change made here is sent, and only once`() = runBlocking {
        val store = FakeStore(listOf(ws("a", "Renamed")), t2, settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a")))
        val syncer = syncer(store, server)
        syncer.syncNow()
        syncer.syncNow()
        assertEquals("Renamed", server.puts.single().workspaces[0].name)
    }

    @Test
    fun `changes on both sides end up on both sides`() = runBlocking {
        val store = FakeStore(listOf(ws("a", "Renamed"), ws("b")), t3, settings(t1, ws("a"), ws("b")))
        val server = FakeServer(settings(t2, ws("a"), ws("b"), ws("c")))
        syncer(store, server).syncNow()
        assertEquals(listOf("Renamed", "b", "c"), store.workspaces.map { it.name })
        assertEquals(store.workspaces, server.stored?.workspaces)
        assertEquals(store.changedAt, server.stored?.updatedAt)
        assertTrue(server.stored!!.updatedAt > t3)
    }

    @Test
    fun `a change made while another one is being sent is sent next`() = runBlocking {
        val store = FakeStore(listOf(ws("a", "One")), t2, settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a")))
        server.beforePut = { store.edit(t3, listOf(ws("a", "Two"))) }
        val syncer = syncer(store, server)
        syncer.syncNow()
        assertEquals("One", server.stored?.workspaces?.single()?.name)
        assertEquals("Two", store.workspaces.single().name)
        server.beforePut = {}
        syncer.syncNow()
        assertEquals("Two", server.stored?.workspaces?.single()?.name)
    }

    @Test
    fun `a change made while newer settings are coming in is kept`() = runBlocking {
        val inner = FakeStore(listOf(ws("a")), t1, settings(t1, ws("a")))
        var edited = false
        val store = object : SyncStore by inner {
            override suspend fun applySynced(seen: SyncState, settings: SyncPayload, remote: SyncPayload): Boolean {
                if (!edited) {
                    edited = true
                    inner.edit(t3, listOf(ws("a", "Mine")))
                }
                return inner.applySynced(seen, settings, remote)
            }
        }
        val server = FakeServer(settings(t2, ws("a"), ws("b")))
        syncer(store, server).syncNow()
        assertEquals(listOf("Mine", "b"), inner.workspaces.map { it.name })
        assertEquals(inner.workspaces, server.stored?.workspaces)
    }

    @Test
    fun `another device that was faster with a push does not lose its change`() = runBlocking {
        val store = FakeStore(listOf(ws("a", "Mine")), t2, settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a")))
        var raced = false
        server.beforePut = {
            if (!raced) {
                raced = true
                server.stored = settings(t3, ws("a"), ws("theirs"))
            }
        }
        syncer(store, server).syncNow()
        assertEquals(listOf("Mine", "theirs"), server.stored?.workspaces?.map { it.name })
        assertEquals(server.stored?.workspaces, store.workspaces)
    }

    @Test
    fun `deleting the copy on the server turns sync off here`() = runBlocking {
        val store = FakeStore(listOf(ws("a")), t1, settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a")))
        val syncer = syncer(store, server)
        syncer.deleteFromServer()
        syncer.syncNow()
        assertNull(server.stored)
        assertEquals(listOf("a"), store.workspaces.map { it.id })
    }

    @Test
    fun `switching accounts waits for a sync that is under way`() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val store = FakeStore(listOf(ws("a")), t1, settings(t1, ws("a")))
        val server = FakeServer(settings(t2, ws("alice")))
        server.afterGet = { gate.await() }
        val syncer = syncer(store, server)
        val sync = async(start = CoroutineStart.UNDISPATCHED) { syncer.syncNow() }
        val switch = async(start = CoroutineStart.UNDISPATCHED) { syncer.paused { store.edit(t3, emptyList()) } }
        assertEquals(listOf("a"), store.workspaces.map { it.id })
        gate.complete(Unit)
        sync.await()
        switch.await()
        // The previous account's settings came in before the switch emptied the phone, not after.
        assertEquals(emptyList<Workspace>(), store.workspaces)
    }

    @Test
    fun `a push is remembered under the date the server stored it with`() = runBlocking {
        val store = FakeStore(listOf(ws("a", "New")), "2031-01-01T00:00:00.000Z", settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a")))
        server.ownDate = t2
        val syncer = syncer(store, server)
        syncer.syncNow()
        syncer.syncNow()
        assertEquals(t2, store.changedAt)
        assertEquals(t2, store.synced?.updatedAt)
        assertEquals(1, server.puts.size)
    }

    @Test
    fun `the first sync after updating keeps a common copy, so deletes stay deleted`() = runBlocking {
        val inner = FakeStore(listOf(ws("a"), ws("b")), t1, null)
        // The version before kept the date it was in step with, not the settings.
        val store = object : SyncStore by inner {
            override suspend fun syncState() = inner.syncState().let { it.copy(lastSyncedUpdatedAt = it.lastSyncedUpdatedAt ?: t1) }
        }
        val server = FakeServer(settings(t1, ws("a"), ws("b")))
        val syncer = syncer(store, server)
        syncer.syncNow()
        assertEquals(t1, inner.synced?.updatedAt)
        inner.edit(t3, listOf(ws("a")))
        server.stored = settings(t2, ws("a"), ws("b"), ws("c"))
        syncer.syncNow()
        assertEquals(listOf("a", "c"), server.stored?.workspaces?.map { it.id })
    }

    @Test
    fun `something deleted after a push whose answer got lost stays deleted`() = runBlocking {
        val store = FakeStore(listOf(ws("a"), ws("b")), t2, settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a"))).apply { loseAnswer = true }
        val syncer = syncer(store, server)
        runCatching { syncer.syncNow() }
        assertEquals(listOf("a", "b"), server.stored?.workspaces?.map { it.id })
        store.edit(t3, listOf(ws("a")))
        syncer.syncNow()
        assertEquals(listOf("a"), store.workspaces.map { it.id })
        assertEquals(listOf("a"), server.stored?.workspaces?.map { it.id })
        assertNull(store.sent)
    }

    @Test
    fun `the same when another device already built on that push`() = runBlocking {
        val store = FakeStore(listOf(ws("a"), ws("b")), t2, settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a"))).apply { loseAnswer = true }
        val syncer = syncer(store, server)
        runCatching { syncer.syncNow() }
        server.stored = settings(t3, ws("a"), ws("b"), ws("c"))
        store.edit(t3, listOf(ws("a")))
        syncer.syncNow()
        assertEquals(listOf("a", "c"), store.workspaces.map { it.id })
        assertEquals(listOf("a", "c"), server.stored?.workspaces?.map { it.id })
    }

    @Test
    fun `an unanswered push without later changes is simply in step`() = runBlocking {
        val store = FakeStore(listOf(ws("a"), ws("b")), t2, settings(t1, ws("a")))
        val server = FakeServer(settings(t1, ws("a"))).apply { loseAnswer = true }
        val syncer = syncer(store, server)
        runCatching { syncer.syncNow() }
        syncer.syncNow()
        assertEquals(1, server.puts.size)
        assertEquals(server.stored, store.synced)
        assertNull(store.sent)
    }

    @Test
    fun `an old copy put on an emptied server doesn't remove what is on this phone`() = runBlocking {
        val store = FakeStore(listOf(ws("a"), ws("b")), t2, settings(t2, ws("a"), ws("b")))
        val server = FakeServer(settings(t1, ws("a"), ws("old")))
        syncer(store, server).syncNow()
        assertEquals(setOf("a", "b", "old"), store.workspaces.map { it.id }.toSet())
        assertEquals(store.workspaces, server.stored?.workspaces)
    }

    @Test
    fun `the answer to an upload is lost and the server dated it like a change made here since, that change still goes out`() = runBlocking {
        val store = FakeStore(listOf(ws("a", "Newest")), t3, settings(t1, ws("a")))
        store.sent = settings(t2, ws("a", "Sent"))
        val server = FakeServer(settings(t3, ws("a", "Sent")))
        syncer(store, server).syncNow()
        assertEquals("Newest", server.stored!!.workspaces.single().name)
        assertEquals("Newest", store.workspaces.single().name)
    }
}
