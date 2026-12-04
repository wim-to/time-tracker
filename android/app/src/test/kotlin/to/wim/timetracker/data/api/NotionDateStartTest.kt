package to.wim.timetracker.data.api

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class NotionDateStartTest {
    private fun props(json: String) = Json.parseToJsonElement(json).jsonObject

    @Test
    fun `the start of an entry is read from its date property`() {
        val page = props("""{"Date":{"type":"date","date":{"start":"2026-12-04T08:30:00.000+01:00","end":null}}}""")
        assertEquals("2026-12-04T08:30:00.000+01:00", dateStartOf(page, "Date"))
    }

    @Test
    fun `an empty or missing date has no start`() {
        assertNull(dateStartOf(props("""{"Date":{"type":"date","date":null}}"""), "Date"))
        assertNull(dateStartOf(props("""{}"""), "Date"))
        assertNull(dateStartOf(props("""{"Date":{"type":"date","date":{"start":"2026-12-04"}}}"""), ""))
    }
}
