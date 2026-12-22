package to.wim.timetracker.data.api

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import to.wim.timetracker.data.models.PropertyMap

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

    @Test
    fun `the end and the status of an entry are read, from a status or a select property`() {
        val map = PropertyMap(timeEntryDateProp = "Date", timeEntryStatusProp = "Status")
        val date = """"Date":{"type":"date","date":{"start":"2026-12-04T08:30:00.000+01:00","end":"2026-12-04T09:30:00.000+01:00"}}"""
        assertEquals(
            EntryState("2026-12-04T08:30:00.000+01:00", "2026-12-04T09:30:00.000+01:00", "Done"),
            entryStateOf(props("""{$date,"Status":{"type":"status","status":{"name":"Done"}}}"""), map),
        )
        assertEquals("Done", entryStateOf(props("""{"Status":{"type":"select","select":{"name":"Done"}}}"""), map).status)
        assertEquals(EntryState(null, null, null), entryStateOf(props("""{"Date":{"date":null},"Status":{"status":null}}"""), map))
    }
}
