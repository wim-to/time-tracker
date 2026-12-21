package to.wim.timetracker.viewmodel

import org.junit.Assert.assertEquals
import org.junit.Test
import to.wim.timetracker.data.models.ActiveTimer
import to.wim.timetracker.data.models.ExtraFieldDef
import to.wim.timetracker.data.models.NotionValues
import to.wim.timetracker.data.models.PropertyMap

class TimerDetailsTest {
    private fun field(name: String, type: String) = ExtraFieldDef(name, type, required = false, defaultValue = null)

    private val timer = ActiveTimer(
        notionPageId = "p",
        roundedStart = "2026-10-31T09:00:00+01:00",
        rawStart = "2026-10-31T09:00:00+01:00",
        workspaceId = "w",
        description = "Meeting",
        propertyMap = PropertyMap(timeEntryTitleProp = "Name"),
        extraValues = mapOf("Notes" to "Plain", "Attachment" to "", "Tag" to "a"),
    )
    private val defs = listOf(
        field("Notes", "rich_text"),
        field("Attachment", "files"),
        field("Tag", "select"),
    )

    private fun changes(description: String = "Meeting", edits: Map<String, String> = emptyMap()) =
        TimerDetails.changes(timer, defs, description, edits, emptyTitle = "31/10/2026")

    @Test
    fun `nothing changed, nothing written`() {
        assertEquals(emptyMap<String, Any?>(), changes())
        assertEquals(emptyMap<String, Any?>(), changes("Meeting ", timer.extraValues))
    }

    @Test
    fun `changing one field leaves the others alone`() {
        // Sending them all back emptied a file kept in Notion and dropped a note's formatting.
        assertEquals(mapOf("Tag" to NotionValues.build("select", "b")), changes(edits = timer.extraValues + ("Tag" to "b")))
        assertEquals(mapOf("Name" to NotionValues.title("Call")), changes("Call"))
    }

    @Test
    fun `an emptied field is cleared, and an emptied description leaves the date as title`() {
        assertEquals(mapOf("Tag" to NotionValues.empty("select")), changes(edits = mapOf("Tag" to "")))
        assertEquals(mapOf("Name" to NotionValues.title("31/10/2026")), changes(""))
    }

    @Test
    fun `a value that can't be written never clears what Notion has`() {
        val number = listOf(field("Hours", "number"))
        assertEquals(emptyMap<String, Any?>(), TimerDetails.changes(timer, number, "Meeting", mapOf("Hours" to "abc"), ""))
    }
}
