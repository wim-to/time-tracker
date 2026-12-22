package to.wim.timetracker.viewmodel

import kotlinx.coroutines.runBlocking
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

    /** Writes against a database in which the properties in [gone] no longer exist. */
    private fun write(properties: Map<String, Any?>, gone: Set<String>, sent: MutableList<Set<String>>) = runBlocking {
        TimerDetails.writeAccepted(properties) { props ->
            sent += props.keys.toSet()
            val bad = props.keys.firstOrNull { it in gone }
            if (bad == null) Result.success(Unit) else Result.failure(Exception("$bad is not a property that exists."))
        }
    }

    @Test
    fun `one refused property does not take the others with it`() {
        val sent = mutableListOf<Set<String>>()
        val outcome = write(mapOf("Name" to "a", "Tag" to "b", "Notes" to "c"), gone = setOf("Tag"), sent)
        assertEquals(setOf("Tag"), outcome.refused)
        assertEquals("Tag is not a property that exists.", outcome.error?.message)
        assertEquals(listOf(setOf("Name", "Tag", "Notes"), setOf("Name"), setOf("Tag"), setOf("Notes")), sent)
    }

    @Test
    fun `a lost connection refuses nothing, so the edit can be tried again`() = runBlocking {
        val outcome = TimerDetails.writeAccepted(mapOf("Name" to "a", "Tag" to "b")) { Result.failure(Exception("Network error")) }
        assertEquals(emptySet<String>(), outcome.refused)
        assertEquals("Network error", outcome.error?.message)
    }

    @Test
    fun `a finished save only drops the edits of its own entry`() {
        val unsaved = TimerViewModel.UnsavedExtras("b", mapOf("Client" to "Acme", "Tag" to "x"))
        assertEquals(unsaved, unsaved.without("a", mapOf("Client" to "Acme")))
        assertEquals(mapOf("Tag" to "x"), unsaved.without("b", mapOf("Client" to "Acme")).values)
        assertEquals(unsaved, unsaved.without("b", mapOf("Client" to "Older")))
    }

    @Test
    fun `only what was typed while the entry was being made is saved to it afterwards`() {
        val defs = listOf(field("Notes", "rich_text"), field("Tag", "select"))
        val sent = mapOf("Notes" to "", "Tag" to "x")
        assertEquals(emptyMap<String, String>(), TimerDetails.typedSince(sent, sent, defs))
        assertEquals(mapOf("Notes" to "typed"), TimerDetails.typedSince(sent, sent + ("Notes" to "typed") + ("Gone" to "y"), defs))
    }
}
