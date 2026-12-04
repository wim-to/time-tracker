package to.wim.timetracker.data.api

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NotionOwnerTest {
    private fun me(json: String) = Json.parseToJsonElement(json).jsonObject

    @Test
    fun `the signed-in user is read from Notion's answer`() {
        val answer = me("""{"object":"user","type":"bot","bot":{"owner":{"type":"user","user":{"id":"u-1"}},"workspace_id":"ws-1"}}""")
        assertEquals("u-1", ownerUserId(answer))
    }

    @Test
    fun `a token that is not a person's sign-in has no user`() {
        assertNull(ownerUserId(me("""{"bot":{"owner":{"type":"workspace","workspace":true}}}""")))
        assertNull(ownerUserId(me("""{"bot":{"owner":{"type":"user","user":null}}}""")))
        assertNull(ownerUserId(me("""{}""")))
    }
}
