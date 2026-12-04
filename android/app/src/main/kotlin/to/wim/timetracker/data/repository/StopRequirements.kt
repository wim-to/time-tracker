package to.wim.timetracker.data.repository

import to.wim.timetracker.data.models.ActiveTimer
import to.wim.timetracker.data.models.Workspace

/**
 * What still has to be filled in before a running entry may be stopped. Every way of stopping
 * shares it: the Stop button, "Stop and start new" and Stop in the notification. Same rule as
 * the Windows app (`stopBlockedReason` in `windows/src/store/useStore.js`).
 */
object StopRequirements {
    /** The workspace asks for a description and there is none. */
    const val DESCRIPTION = "description_before_stopping"

    /** A required extra field is empty. */
    const val FIELDS = "required_fields_before_stopping"

    /** The reason the entry may not be stopped yet, or null when it may. */
    fun blockedReason(
        descriptionRequired: Boolean,
        description: String,
        requiredProps: List<String>,
        extraValues: Map<String, String>,
    ): String? = when {
        descriptionRequired && description.isBlank() -> DESCRIPTION
        requiredProps.any { extraValues[it].isNullOrBlank() } -> FIELDS
        else -> null
    }

    /**
     * The same, from what is stored on the phone, for the notification (the app may be closed).
     * A timer whose workspace is gone has no rules left to break.
     */
    fun blockedReason(timer: ActiveTimer, workspaces: List<Workspace>): String? {
        val workspace = workspaces.firstOrNull { it.id == timer.workspaceId } ?: return null
        return blockedReason(
            descriptionRequired = workspace.descriptionRequired,
            description = timer.description,
            requiredProps = workspace.extraProps.filter { it.required }.map { it.propName },
            extraValues = timer.extraValues,
        )
    }
}
