package to.wim.timetracker.ui.components

import android.content.res.Resources
import to.wim.timetracker.R
import to.wim.timetracker.data.api.isConnectionError
import to.wim.timetracker.data.api.isNotSignedInError

/**
 * [message] as people should read it. "Can't connect" and "not signed in" are shown in their
 * language, without the technical detail; anything else is the service's own message, as it is.
 */
fun Resources.readableError(message: String): String = when {
    isConnectionError(message) -> getString(R.string.error_no_connection)
    isNotSignedInError(message) -> getString(R.string.error_not_signed_in)
    else -> message
}
