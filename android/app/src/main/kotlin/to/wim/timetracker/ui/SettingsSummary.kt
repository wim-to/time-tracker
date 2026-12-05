package to.wim.timetracker.ui

/**
 * The state shown under a row of the Settings list that opens a page. Plain Kotlin, so it is unit
 * tested (SettingsSummaryTest).
 */
object SettingsSummary {
    /** The languages the app offers, the first being "follow the device". */
    val languageCodes = listOf("system", "en", "nl", "fr", "de", "es", "it")

    /**
     * The language code a stored locale stands for. A locale pulled in from the Windows app
     * arrives as a full tag ("en-GB", "nl-BE"), so it is matched on the language subtag; anything
     * the app does not offer reads as "system".
     */
    fun languageCode(locale: String): String {
        val language = locale.lowercase().substringBefore('-').substringBefore('_')
        return languageCodes.firstOrNull { it == language } ?: "system"
    }

    /** Sync is on only when someone is signed in and the switch is on. */
    fun syncOn(signedIn: Boolean, syncEnabled: Boolean): Boolean = signedIn && syncEnabled

    /** How many of the two Notion entry actions (open link, archive) are shown. */
    fun actionsShown(showNotionLink: Boolean, showArchiveAction: Boolean): Int =
        listOf(showNotionLink, showArchiveAction).count { it }

    const val ACTIONS_TOTAL = 2
}
