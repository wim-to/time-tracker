package to.wim.timetracker.data.api

private val PAGE_GONE = Regex(
    "could not find page|page not found|object_not_found|\\(HTTP 404\\)|can't edit .*(archived|trash)",
    RegexOption.IGNORE_CASE,
)

/** True when Notion says the entry no longer exists or is in the trash. Same wording as the Windows app checks (`errors.js`). */
fun isPageDeletedError(message: String?): Boolean = message != null && PAGE_GONE.containsMatchIn(message)
