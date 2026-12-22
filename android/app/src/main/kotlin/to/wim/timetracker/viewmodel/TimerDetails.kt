package to.wim.timetracker.viewmodel

import to.wim.timetracker.data.api.isRefusedEdit
import to.wim.timetracker.data.models.ActiveTimer
import to.wim.timetracker.data.models.ExtraFieldDef
import to.wim.timetracker.data.models.NotionValues

/** What saving a running entry's description and extra fields sends to Notion. */
object TimerDetails {
    /**
     * The page properties to write: only what differs from what is known of the entry. The app
     * reads some fields in a simpler form than Notion keeps them (text without its formatting, one
     * file of several), and its copy can be a minute old, so sending back a field the user didn't
     * touch would damage it or undo a change made elsewhere. Same rule as the Windows app.
     *
     * The description may be cleared; the page itself then gets [emptyTitle], as a page without
     * a title reads as "Untitled" in Notion.
     */
    fun changes(
        timer: ActiveTimer,
        defs: List<ExtraFieldDef>,
        description: String,
        extraEdits: Map<String, String>,
        emptyTitle: String,
    ): Map<String, Any?> = buildMap {
        val titleProp = timer.propertyMap.timeEntryTitleProp
        if (titleProp.isNotBlank() && description.trim() != timer.description.trim()) {
            put(titleProp, NotionValues.title(description.trim().ifBlank { emptyTitle }))
        }
        for (def in defs) {
            val edited = extraEdits[def.propName] ?: continue
            if (edited == timer.extraValues[def.propName].orEmpty()) continue
            // An emptied field is cleared explicitly.
            (NotionValues.build(def.type, edited) ?: NotionValues.empty(def.type).takeIf { edited.isBlank() })
                ?.let { put(def.propName, it) }
        }
    }

    /** The extra fields that differ from what a new entry was made with ([sent]): changed while it was being made. */
    fun typedSince(sent: Map<String, String>, now: Map<String, String>, defs: List<ExtraFieldDef>): Map<String, String> =
        now.filter { (name, value) -> defs.any { it.propName == name } && value != sent[name].orEmpty() }

    /** How a write went: the properties Notion refuses for good, and why it failed, if it did. */
    data class WriteOutcome(val refused: Set<String>, val error: Throwable?)

    /**
     * Writes [properties] with [write]. Notion rejects the whole request when it refuses one of
     * them (renamed or removed there), so they are then written one by one: the rest is kept.
     * [WriteOutcome.refused] is empty when the write failed for another reason and may be tried again.
     */
    suspend fun writeAccepted(properties: Map<String, Any?>, write: suspend (Map<String, Any?>) -> Result<Unit>): WriteOutcome {
        val error = write(properties).exceptionOrNull() ?: return WriteOutcome(emptySet(), null)
        if (!isRefusedEdit(error.message)) return WriteOutcome(emptySet(), error)
        if (properties.size == 1) return WriteOutcome(properties.keys.toSet(), error)
        val refused = mutableSetOf<String>()
        var reason = error
        for ((name, value) in properties) {
            val failure = write(mapOf(name to value)).exceptionOrNull() ?: continue
            if (!isRefusedEdit(failure.message)) return WriteOutcome(emptySet(), failure)
            refused += name
            reason = failure
        }
        return WriteOutcome(refused, reason.takeIf { refused.isNotEmpty() })
    }
}
