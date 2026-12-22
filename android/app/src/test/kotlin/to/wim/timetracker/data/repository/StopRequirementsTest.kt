package to.wim.timetracker.data.repository

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import to.wim.timetracker.data.models.ActiveTimer
import to.wim.timetracker.data.models.ExtraProp
import to.wim.timetracker.data.models.Workspace

class StopRequirementsTest {
    private val filled = mapOf("Client" to "Acme")

    @Test
    fun `a required description that is empty blocks stopping`() {
        assertEquals(
            StopRequirements.DESCRIPTION,
            StopRequirements.blockedReason(true, "  ", listOf("Client"), filled),
        )
        assertNull(StopRequirements.blockedReason(false, "", listOf("Client"), filled))
    }

    @Test
    fun `an empty required field blocks stopping`() {
        assertEquals(
            StopRequirements.FIELDS,
            StopRequirements.blockedReason(true, "Call", listOf("Client"), mapOf("Client" to " ")),
        )
        assertEquals(
            StopRequirements.FIELDS,
            StopRequirements.blockedReason(false, "", listOf("Client"), emptyMap()),
        )
    }

    @Test
    fun `nothing required or everything filled in lets the entry stop`() {
        assertNull(StopRequirements.blockedReason(true, "Call", listOf("Client"), filled))
        assertNull(StopRequirements.blockedReason(false, "", emptyList(), emptyMap()))
    }

    private val workspace = Workspace(
        id = "ws",
        name = "Work",
        descriptionRequired = true,
        extraProps = listOf(ExtraProp("Client", required = true), ExtraProp("Note")),
    )

    private fun timer(description: String, extraValues: Map<String, String>) = ActiveTimer(
        notionPageId = "page",
        roundedStart = "2026-12-04T09:00:00.000+01:00",
        rawStart = "2026-12-04T09:03:12.000+01:00",
        workspaceId = "ws",
        description = description,
        extraValues = extraValues,
    )

    @Test
    fun `the notification checks the stored timer against its workspace`() {
        val workspaces = listOf(workspace)
        assertEquals(StopRequirements.DESCRIPTION, StopRequirements.blockedReason(timer("", filled), workspaces))
        assertEquals(StopRequirements.FIELDS, StopRequirements.blockedReason(timer("Call", emptyMap()), workspaces))
        // Only required fields count: "Note" may stay empty.
        assertNull(StopRequirements.blockedReason(timer("Call", filled), workspaces))
    }

    @Test
    fun `a timer whose workspace is gone can be stopped`() {
        assertNull(StopRequirements.blockedReason(timer("", emptyMap()), emptyList()))
    }

    @Test
    fun `a required field that was never read is not the same as an empty one`() {
        val workspace = Workspace(id = "w", name = "Work", timeEntriesDbId = "db", extraProps = listOf(ExtraProp(propName = "Client", required = true), ExtraProp(propName = "Tag")))
        assertTrue(StopRequirements.valuesUnread(workspace, emptyMap()))
        assertFalse(StopRequirements.valuesUnread(workspace, mapOf("Client" to "")))
        assertFalse(StopRequirements.valuesUnread(workspace.copy(extraProps = workspace.extraProps.drop(1)), emptyMap()))
    }
}
