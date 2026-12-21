package to.wim.timetracker.data.api

private val PAGE_GONE = Regex(
    "could not find page|page not found|object_not_found|\\(HTTP 404\\)|can't edit .*(archived|trash)",
    RegexOption.IGNORE_CASE,
)

/** True when Notion says the entry no longer exists or is in the trash. Same wording as the Windows app checks (`errors.js`). */
fun isPageDeletedError(message: String?): Boolean = message != null && PAGE_GONE.containsMatchIn(message)

private val REFUSED = Regex("is not a property that exists|is expected to be|failed validation", RegexOption.IGNORE_CASE)

/**
 * True when Notion will never take the value: the property was renamed, removed or changed type.
 * Trying again can't help then. Same rule as the Windows app (`errors.js`).
 */
fun isRefusedEdit(message: String?): Boolean = message != null && REFUSED.containsMatchIn(message)

private val NO_CONNECTION = Regex("(^|\\()Network error")

/** True for the messages the clients in this package give when a server can't be reached. Same rule as the Windows app (`errors.js`). */
fun isConnectionError(message: String?): Boolean = message != null && NO_CONNECTION.containsMatchIn(message)

/** True for [NotSignedInException]'s message, for errors that were only kept as text. */
fun isNotSignedInError(message: String?): Boolean = message == NotSignedInException.MESSAGE
