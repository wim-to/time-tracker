package to.wim.timetracker.data.repository

import to.wim.timetracker.data.models.ExtraProp
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import to.wim.timetracker.data.models.Preset
import to.wim.timetracker.data.models.SyncPayload
import to.wim.timetracker.data.models.Workspace

/** The same cases as `windows/src/lib/syncDecision.test.js`: both apps must merge alike. */
class SyncMergeTest {
    private val t1 = "2026-10-31T10:00:00.000Z"
    private val t2 = "2026-10-31T11:00:00.000Z"
    private val t3 = "2026-10-31T12:00:00.000Z"

    private fun preset(id: String) = Preset(id = id, name = id)

    private fun ws(id: String, name: String = id, presets: List<Preset> = emptyList()) =
        Workspace(id = id, name = name, presets = presets)

    private fun settings(at: String, vararg workspaces: Workspace, theme: String? = "auto", locale: String? = "system") =
        SyncPayload(updatedAt = at, workspaces = workspaces.toList(), theme = theme, locale = locale)

    @Test
    fun `a merge keeps what each side changed since they were last in step`() {
        val base = settings(t1, ws("a"), ws("b"))
        val local = settings(t3, ws("a", "A here"), ws("b"), theme = "dark")
        val remote = settings(t2, ws("a"), ws("b", "B there", listOf(preset("p"))), ws("c"), locale = "nl")
        val merged = SyncMerge.merge(base, local, remote)
        assertEquals(listOf(ws("a", "A here"), ws("b", "B there", listOf(preset("p"))), ws("c")), merged.workspaces)
        assertEquals("dark", merged.theme)
        assertEquals("nl", merged.locale)
    }

    @Test
    fun `presets added on both sides to the same workspace are all kept`() {
        val base = settings(t1, ws("a", presets = listOf(preset("p1"))))
        val local = settings(t3, ws("a", presets = listOf(preset("p1"), preset("p2"))))
        val remote = settings(t2, ws("a", presets = listOf(preset("p1"), preset("p3"))))
        assertEquals(listOf("p1", "p2", "p3"), SyncMerge.merge(base, local, remote).workspaces[0].presets.map { it.id })
    }

    @Test
    fun `what one side deleted stays deleted, unless the other side changed it`() {
        val base = settings(t1, ws("a"), ws("b"), ws("c"))
        val local = settings(t3, ws("a"))
        val remote = settings(t2, ws("a"), ws("b"), ws("c", "C changed"))
        assertEquals(listOf("a", "c"), SyncMerge.merge(base, local, remote).workspaces.map { it.id })
        assertEquals(listOf("a", "c"), SyncMerge.merge(base, remote, local).workspaces.map { it.id })
    }

    @Test
    fun `the same thing changed on both sides takes the newer change`() {
        val base = settings(t1, ws("a"))
        val older = settings(t2, ws("a", "Older"), theme = "light")
        val newer = settings(t3, ws("a", "Newer"), theme = "dark")
        for (merged in listOf(SyncMerge.merge(base, older, newer), SyncMerge.merge(base, newer, older))) {
            assertEquals("Newer", merged.workspaces[0].name)
            assertEquals("dark", merged.theme)
        }
    }

    @Test
    fun `without a copy from when they were last in step, nothing is dropped`() {
        val local = settings(t3, ws("a", presets = listOf(preset("p1"))), ws("mine"))
        val remote = settings(t2, ws("theirs"), ws("a", presets = listOf(preset("p2"))))
        val merged = SyncMerge.merge(null, local, remote)
        assertEquals(listOf("a", "mine", "theirs"), merged.workspaces.map { it.id })
        assertEquals(listOf("p1", "p2"), merged.workspaces[0].presets.map { it.id })
    }

    @Test
    fun `a new order of the workspaces survives a merge`() {
        val base = settings(t1, ws("a"), ws("b"))
        val local = settings(t3, ws("a", "A here"), ws("b"))
        val remote = settings(t2, ws("b"), ws("a"))
        assertEquals(listOf("b", "A here"), SyncMerge.merge(base, local, remote).workspaces.map { it.name })
    }

    @Test
    fun `a setting the other side does not know is not lost`() {
        val merged = SyncMerge.merge(null, settings(t2).copy(timeFormat = "12h"), settings(t3))
        assertEquals("12h", merged.timeFormat)
    }

    @Test
    fun `sameSettings ignores the date`() {
        assertTrue(SyncMerge.sameSettings(settings(t1, ws("a")), settings(t2, ws("a"))))
        assertFalse(SyncMerge.sameSettings(settings(t1, ws("a")), settings(t1, ws("b"))))
    }

    @Test
    fun `a new name here and a new color there are both kept`() {
        val base = settings(t1, ws("a").copy(color = "#111111", timeEntriesDbId = "db"))
        val local = settings(t2, ws("a", "Renamed").copy(color = "#111111", timeEntriesDbId = "db"))
        val remote = settings(t3, ws("a").copy(color = "#222222", timeEntriesDbId = "db2", roundingMinutes = 5))
        for (merged in listOf(SyncMerge.merge(base, local, remote), SyncMerge.merge(base, remote, local))) {
            assertEquals(ws("a", "Renamed").copy(color = "#222222", timeEntriesDbId = "db2", roundingMinutes = 5), merged.workspaces.single())
        }
    }

    @Test
    fun `a new order made here is not undone by something added there`() {
        val base = settings(t1, ws("a"), ws("b"))
        val local = settings(t2, ws("b"), ws("a"))
        val remote = settings(t3, ws("a"), ws("b"), ws("c"))
        assertEquals(listOf("b", "a", "c"), SyncMerge.merge(base, local, remote).workspaces.map { it.id })
        assertEquals(listOf("b", "a", "c"), SyncMerge.merge(base, remote, local).workspaces.map { it.id })
    }

    @Test
    fun `what the server has from an unanswered push is no change by another device`() {
        val base = settings(t1, ws("a"))
        val sent = settings(t2, ws("a", "Sent"), ws("b"), theme = "dark")
        // Deleted, renamed and changed again here since; another device added one to what was sent.
        val local = settings(t2, ws("a", "Later"), theme = "light")
        val remote = settings(t3, ws("a", "Sent"), ws("b"), ws("c"), theme = "dark")
        val merged = SyncMerge.merge(base, local, remote, sent)
        assertEquals(listOf("Later", "c"), merged.workspaces.map { it.name })
        assertEquals("light", merged.theme)
    }

    @Test
    fun `what a sync brought in while the workspace form was open stays, unless changed in the form`() {
        val opened = Workspace(id = "w", name = "Work", roundingMinutes = 15, extraProps = listOf(ExtraProp(propName = "Client")))
        val stored = opened.copy(
            name = "Renamed",
            roundingMinutes = 30,
            extraProps = listOf(ExtraProp(propName = "Client", required = true)),
            presets = listOf(Preset(id = "p", name = "Stand-up")),
        )
        val saved = SyncMerge.mergeEdited(opened, opened.copy(color = "#ff0000", roundingMinutes = 5), stored)
        assertEquals("Renamed", saved.name)
        assertEquals("#ff0000", saved.color)
        assertEquals(5, saved.roundingMinutes)
        assertEquals(true, saved.extraProps.single().required)
        assertEquals(listOf("p"), saved.presets.map { it.id })
    }
}
