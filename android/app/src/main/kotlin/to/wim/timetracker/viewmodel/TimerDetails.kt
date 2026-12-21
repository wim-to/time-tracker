package to.wim.timetracker.viewmodel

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
}
