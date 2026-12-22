package to.wim.timetracker.data.repository

import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

/**
 * The settings of Notion accounts that were used on this phone before the one signed in now, so a
 * change that was not synced yet is not lost by signing in as someone else for a moment. Only
 * [SettingsRepository] reads them, and only for the account they belong to. The same as
 * `otherAccountsData` in the Windows app (`windows/electron/accountData.cjs`).
 */
object OtherAccounts {
    private val format = MapSerializer(String.serializer(), MapSerializer(String.serializer(), String.serializer()))

    /** [stored]: what to keep from now on, null when nothing. [restored]: the new account's own settings, null when unknown. */
    data class Switched(val stored: String?, val restored: Map<String, String>?)

    /**
     * Sets [mine], the settings of [from] by name, aside and takes out those of [to]. An account
     * whose user isn't known is neither kept nor given anything: it could be a colleague in the
     * same Notion workspace.
     */
    fun switch(stored: String?, from: AccountKey?, mine: Map<String, String>, to: AccountKey): Switched {
        val all = stored?.let { runCatching { Json.decodeFromString(format, it) }.getOrNull() }.orEmpty().toMutableMap()
        if (from?.userId != null && mine.isNotEmpty()) all[from.encode()] = mine
        val restored = if (to.userId != null) all.remove(to.encode()) else null
        return Switched(all.takeIf { it.isNotEmpty() }?.let { Json.encodeToString(format, it) }, restored)
    }
}
