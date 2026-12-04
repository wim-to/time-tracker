package to.wim.timetracker.ui

/**
 * The pages of Settings, in the order of the list that opens them. Plain Kotlin, so it is unit
 * tested (SettingsPageTest).
 */
enum class SettingsPage {
    Notion,
    Sync,
    Workspaces,
    NotionActions,
    Appearance,
    Language,
    ;

    /** Where this page sits in the navigation graph. */
    val route: String get() = "$SETTINGS_ROUTE/$name"

    companion object {
        /** The list of pages. */
        const val SETTINGS_ROUTE = "settings"

        /** The name of the page in a page's route. */
        const val PAGE_ARGUMENT = "page"

        /** The route of any page, for the navigation graph. */
        const val PAGE_ROUTE = "$SETTINGS_ROUTE/{$PAGE_ARGUMENT}"

        /** The page saved under [name], or null when a newer or older version saved another name. */
        fun fromName(name: String?): SettingsPage? = entries.firstOrNull { it.name == name }
    }
}
