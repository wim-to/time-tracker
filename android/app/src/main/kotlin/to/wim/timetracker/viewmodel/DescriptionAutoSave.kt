package to.wim.timetracker.viewmodel

/**
 * The description field of the running entry [pageId]: what is in it ([text]) and what the entry
 * had when that was typed ([saved]). Kept outside the screen, which Android can take away and
 * draw again at any moment.
 */
data class DescriptionDraft(val pageId: String, val text: String, val saved: String) {
    /** The text when it isn't in Notion yet, or null: an untouched field must not undo a change made elsewhere. */
    val unsaved: String? get() = text.takeIf { it.trim() != saved.trim() }

    /** This draft once entry [savedPageId] has [description]; what was typed since stays unsaved. */
    fun savedAs(savedPageId: String, description: String): DescriptionDraft =
        if (savedPageId == pageId) copy(saved = description) else this
}

/**
 * When the description (page title) of a running timer is saved while the user types.
 * Same rule and delay as the Windows app (`windows/src/lib/descriptionAutoSave.js`).
 */
object DescriptionAutoSave {
    /** Pause after the last keystroke before the description is written to Notion. */
    const val DELAY_MS = 800L

    /**
     * Saves only a real change. An emptied field is not saved while typing (the page would get
     * the date as title until the next word is typed); Done or Stop saves it.
     */
    fun shouldSave(draft: String, saved: String): Boolean {
        val trimmed = draft.trim()
        return trimmed.isNotEmpty() && trimmed != saved.trim()
    }

    /**
     * What the field shows once the saved description went from [before] to [saved] (a save, a
     * refresh, a change on Windows). What was typed since stays while the user is [typing]; a field
     * they only tapped takes the new text, or the old one would be saved over it.
     */
    fun draftAfterChange(draft: String, before: String, saved: String, typing: Boolean): String =
        if (typing && draft.trim() != before.trim()) draft else saved
}
