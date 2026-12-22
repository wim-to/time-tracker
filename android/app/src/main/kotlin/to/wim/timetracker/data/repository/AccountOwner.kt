package to.wim.timetracker.data.repository

/**
 * Which Notion account something on this phone belongs to: the Notion workspace and the user in
 * it, the same pair the sign-in server files synced settings under. The user is null when Notion
 * could not be asked (offline right after sign-in, or a sign-in from before this was recorded).
 */
data class AccountKey(val workspaceId: String, val userId: String?) {
    /**
     * False only when the two are known to differ. An unknown user counts as the same one, so
     * settings are never thrown away on a guess ([mayBelongToSomeoneElse] stops the sign-in then).
     */
    fun sameAccountAs(other: AccountKey): Boolean =
        workspaceId == other.workspaceId && (userId == null || other.userId == null || userId == other.userId)

    /**
     * True when this account's data is on the phone and [signedIn] is in the same Notion workspace,
     * but Notion didn't say as whom. Keeping the data could show it to a colleague, removing it
     * could take it from its owner, so signing in has to wait until Notion answers.
     */
    fun mayBelongToSomeoneElse(signedIn: AccountKey?): Boolean =
        signedIn != null && userId != null && signedIn.userId == null && signedIn.workspaceId == workspaceId

    fun encode(): String = "$workspaceId:${userId.orEmpty()}"

    companion object {
        /** Null when the workspace is unknown: then nothing can be compared. */
        fun of(workspaceId: String?, userId: String?): AccountKey? =
            workspaceId?.takeIf { it.isNotBlank() }?.let { AccountKey(it, userId?.takeIf(String::isNotBlank)) }

        fun decode(stored: String?): AccountKey? {
            val parts = stored?.split(":", limit = 2) ?: return null
            return of(parts[0], parts.getOrNull(1))
        }
    }
}

/**
 * Everything on this phone that belongs to one Notion account: workspaces with their presets and
 * field settings, the active timer and its notification, the last used workspace, the sync
 * timestamps, launcher shortcuts and cached Notion data. TimeTrackerApp implements it; tests use
 * a fake.
 */
interface AccountData {
    /** The account the stored data belongs to, or null when that was never recorded. */
    suspend fun owner(): AccountKey?

    suspend fun setOwner(key: AccountKey)

    /**
     * Makes [key] the owner: what is here is set aside for the account it belongs to, and what
     * [key] had on this phone before comes back. One step, so it is never under the wrong account.
     */
    suspend fun switchTo(key: AccountKey)
}

object AccountSwitch {
    /**
     * Called with the account that just signed in, before its sign-in is stored. Data left by
     * another account is set aside, so it is never shown to, or synced into, the new one. The same
     * account signing in again (after signing out, an expired sign-in, or on a new phone with
     * restored settings) keeps everything. Returns true when the account changed.
     *
     * [beforeSwitch] ends the previous sign-in just before its data is replaced. The two are stored
     * separately; when Android ends the app in between, nobody is signed in, instead of one account
     * with the other's data.
     */
    suspend fun onSignIn(data: AccountData, signedIn: AccountKey?, beforeSwitch: () -> Unit = {}): Boolean {
        signedIn ?: return false
        val owner = data.owner()
        return when {
            owner == null -> {
                data.setOwner(signedIn)
                false
            }
            owner.sameAccountAs(signedIn) -> {
                // Keep whichever knows the user.
                if (signedIn.userId != null && owner != signedIn) data.setOwner(signedIn)
                false
            }
            else -> {
                beforeSwitch()
                data.switchTo(signedIn)
                true
            }
        }
    }

    /**
     * For a phone already signed in when this was introduced: the data there belongs to that
     * sign-in.
     */
    suspend fun claimForCurrent(data: AccountData, current: AccountKey?) {
        if (current != null && data.owner() == null) data.setOwner(current)
    }
}
