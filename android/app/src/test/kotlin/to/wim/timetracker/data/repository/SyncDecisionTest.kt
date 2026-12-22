package to.wim.timetracker.data.repository

import to.wim.timetracker.data.api.SyncClient
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import to.wim.timetracker.data.models.SyncPayload
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class SyncDecisionTest {
    private val t1 = "2026-10-31T10:00:00.000Z"
    private val t2 = "2026-10-31T11:00:00.000Z"
    private val t3 = "2026-10-31T12:00:00.000Z"

    @Test
    fun `newer settings on the server are pulled`() {
        assertEquals(SyncDecision.Pull, SyncDecision.of(t1, t1, hasSettings = true, remoteUpdatedAt = t2))
        assertEquals(SyncDecision.Pull, SyncDecision.of(null, null, hasSettings = false, remoteUpdatedAt = t1))
    }

    @Test
    fun `local edits made on the copy the server still has are pushed`() {
        assertEquals(SyncDecision.Push, SyncDecision.of(t2, t1, hasSettings = true, remoteUpdatedAt = t1))
        // Deleting the last workspace is an edit like any other.
        assertEquals(SyncDecision.Push, SyncDecision.of(t2, t1, hasSettings = false, remoteUpdatedAt = t1))
        // A slow clock doesn't make an edit disappear.
        assertEquals(SyncDecision.Push, SyncDecision.of(t1, t2, hasSettings = true, remoteUpdatedAt = t2))
    }

    @Test
    fun `edits on both sides are merged, whichever is newer`() {
        assertEquals(SyncDecision.Merge, SyncDecision.of(t3, t1, hasSettings = true, remoteUpdatedAt = t2))
        assertEquals(SyncDecision.Merge, SyncDecision.of(t2, t1, hasSettings = true, remoteUpdatedAt = t3))
        // Never synced here, with workspaces of its own.
        assertEquals(SyncDecision.Merge, SyncDecision.of(t2, null, hasSettings = true, remoteUpdatedAt = t1))
        assertEquals(SyncDecision.Merge, SyncDecision.of(null, null, hasSettings = true, remoteUpdatedAt = t1))
    }

    @Test
    fun `a new phone where only the theme or language was changed takes the synced settings`() {
        // Its newer date used to win, and its empty workspace list wiped everyone's.
        assertEquals(SyncDecision.Pull, SyncDecision.of(t2, null, hasSettings = false, remoteUpdatedAt = t1))
    }

    @Test
    fun `a server copy with an older date than the one this phone is in step with is merged`() {
        // The copy was deleted and another device stored its own, perhaps old, one since. Taking
        // that one over used to remove everything it didn't have from this phone.
        assertEquals(SyncDecision.Merge, SyncDecision.of(t2, t2, hasSettings = true, remoteUpdatedAt = t1))
        assertEquals(SyncDecision.Merge, SyncDecision.of(t3, t2, hasSettings = true, remoteUpdatedAt = t1))
        assertTrue(SyncDecision.startedAgain(t2, t1))
        assertFalse(SyncDecision.startedAgain(t1, t1))
        assertFalse(SyncDecision.startedAgain(null, t1))
    }

    @Test
    fun `a new date is always later than the ones it follows`() {
        val now = Instant.parse(t2).toEpochMilli()
        assertEquals(t2, SyncStamp.next(now, t1, null))
        // This phone's clock is a few minutes slow.
        assertEquals("2026-10-31T11:05:00.001Z", SyncStamp.next(now, t1, "2026-10-31T11:05:00.000Z"))
        // The server refuses dates far in the future, so those are not followed.
        assertEquals(t2, SyncStamp.next(now, "2031-01-01T00:00:00.000Z", "nonsense"))
    }

    @Test
    fun `an empty server gets the settings of this device`() {
        assertEquals(SyncDecision.Push, SyncDecision.of(t1, t1, hasSettings = true, remoteUpdatedAt = null))
        assertEquals(SyncDecision.Push, SyncDecision.of(null, null, hasSettings = true, remoteUpdatedAt = null))
    }

    @Test
    fun `a new install with nothing to share never pushes`() {
        assertEquals(SyncDecision.None, SyncDecision.of(null, null, hasSettings = false, remoteUpdatedAt = null))
        // Also when its theme was changed: the copy on the server may just have been deleted.
        assertEquals(SyncDecision.None, SyncDecision.of(t1, null, hasSettings = false, remoteUpdatedAt = null))
        // A phone that was in step and removed its last workspace does share that.
        assertEquals(SyncDecision.Push, SyncDecision.of(t2, t1, hasSettings = false, remoteUpdatedAt = null))
    }

    @Test
    fun `in step, nothing to do`() {
        assertEquals(SyncDecision.None, SyncDecision.of(t1, t1, hasSettings = true, remoteUpdatedAt = t1))
    }

    @Test
    fun `server answers are read, including a refused push that returns the newer settings`() {
        val payload = """{"updatedAt":"$t2","workspaces":[{"id":"w","name":"Work","timeEntriesDbId":"db"}],"theme":"dark"}"""
        val accepted = SyncClient.parsePush(200, Json.parseToJsonElement("""{"accepted":true,"payload":$payload}""").jsonObject)
        assertTrue(accepted.accepted)
        val refused = SyncClient.parsePush(409, Json.parseToJsonElement("""{"accepted":false,"payload":$payload}""").jsonObject)
        assertFalse(refused.accepted)
        assertEquals(t2, refused.payload?.updatedAt)
        assertEquals("Work", refused.payload?.workspaces?.single()?.name)
        assertNull(SyncClient.payloadOf(Json.parseToJsonElement("""{"payload":null}""").jsonObject))
    }

    @Test
    fun `stored settings this version can't read are an error, not an empty server`() {
        assertThrows(Exception::class.java) {
            SyncClient.payloadOf(Json.parseToJsonElement("""{"payload":{"something":"else"}}""").jsonObject)
        }
    }

    @Test
    fun `a push says which copy it was made on`() {
        val body = Json.parseToJsonElement(SyncClient.putBody(SyncPayload(t2), t1)).jsonObject
        assertEquals(t1, body.getValue("base").jsonPrimitive.content)
        assertEquals(t2, body.getValue("payload").jsonObject.getValue("updatedAt").jsonPrimitive.content)
        assertEquals(JsonNull, Json.parseToJsonElement(SyncClient.putBody(SyncPayload(t2), null)).jsonObject["base"])
    }
}
