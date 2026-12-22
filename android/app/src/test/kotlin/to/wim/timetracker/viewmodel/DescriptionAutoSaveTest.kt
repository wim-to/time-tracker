package to.wim.timetracker.viewmodel

import org.junit.Assert.assertNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DescriptionAutoSaveTest {
    @Test
    fun `a changed description is saved`() {
        assertTrue(DescriptionAutoSave.shouldSave("Meeting with Anna", "Meeting"))
        assertTrue(DescriptionAutoSave.shouldSave("Meeting", ""))
    }

    @Test
    fun `an unchanged description is not saved again`() {
        assertFalse(DescriptionAutoSave.shouldSave("Meeting", "Meeting"))
    }

    @Test
    fun `spaces around the text do not count as a change`() {
        assertFalse(DescriptionAutoSave.shouldSave("Meeting ", "Meeting"))
        assertFalse(DescriptionAutoSave.shouldSave("  Meeting", "Meeting "))
    }

    @Test
    fun `an emptied field is not saved while typing`() {
        assertFalse(DescriptionAutoSave.shouldSave("", "Meeting"))
        assertFalse(DescriptionAutoSave.shouldSave("   ", "Meeting"))
    }

    @Test
    fun `a description changed on Windows replaces the field unless the user typed something`() {
        assertEquals("New", DescriptionAutoSave.draftAfterChange("Old", before = "Old", saved = "New", typing = true))
        assertEquals("Old and more", DescriptionAutoSave.draftAfterChange("Old and more", before = "Old", saved = "New", typing = true))
        assertEquals("New", DescriptionAutoSave.draftAfterChange("Old and more", before = "Old", saved = "New", typing = false))
    }

    @Test
    fun `a draft that isn't saved yet survives the screen being drawn again`() {
        val draft = DescriptionDraft("page", "Call with Ann", saved = "Call")
        assertEquals("Call with Ann", draft.unsaved)
        assertNull(draft.savedAs("page", "Call with Ann").unsaved)
        assertEquals("Call with Ann", draft.savedAs("other", "Call with Ann").unsaved)
    }

    @Test
    fun `an untouched field is no draft, so it can't undo a change made elsewhere`() {
        assertNull(DescriptionDraft("page", "Call ", saved = "Call").unsaved)
    }

    @Test
    fun `an emptied field is a draft`() {
        assertEquals("", DescriptionDraft("page", "", saved = "Call").unsaved)
    }
}
