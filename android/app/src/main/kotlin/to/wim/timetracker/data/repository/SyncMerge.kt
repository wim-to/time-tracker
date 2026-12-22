package to.wim.timetracker.data.repository

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import to.wim.timetracker.data.api.syncPayloadFromJson
import to.wim.timetracker.data.api.syncPayloadToJson
import to.wim.timetracker.data.models.SyncPayload
import to.wim.timetracker.data.models.Workspace

/**
 * Merging two sets of settings that both changed. The same rules, line by line, as `mergeSettings`
 * in the Windows app (`windows/src/lib/syncDecision.js`): both apps must get the same result.
 */
object SyncMerge {
    /** Options of a workspace that stand on their own: changed on two devices, both changes stay. */
    private val SEPARATE_FIELDS = listOf("name", "color", "roundingMinutes", "descriptionRequired")

    /** Not filled in. The apps write this differently: one leaves a field out, the other writes "" or false. */
    private fun isBlank(value: JsonElement?): Boolean = when (value) {
        null, JsonNull -> true
        is JsonObject -> value.isEmpty()
        is JsonArray -> value.isEmpty()
        is JsonPrimitive -> value.contentOrNull.let { it == "" || it == "false" }
    }

    /** Equal as data: the order of an object's fields and how "not filled in" is written don't matter. */
    private fun same(a: JsonElement?, b: JsonElement?): Boolean = when {
        a == b || (isBlank(a) && isBlank(b)) -> true
        a is JsonArray && b is JsonArray -> a.size == b.size && a.indices.all { same(a[it], b[it]) }
        a is JsonObject && b is JsonObject -> (a.keys + b.keys).all { same(a[it], b[it]) }
        else -> false
    }

    private fun JsonObject.without(key: String) = JsonObject(this - key)

    /** The rest of a workspace, without its presets. */
    private fun JsonObject.databasePart() = JsonObject(this - SEPARATE_FIELDS.toSet() - "presets")

    /** True when two payloads hold the same settings, whatever their dates. */
    fun sameSettings(a: SyncPayload, b: SyncPayload): Boolean =
        same(syncPayloadToJson(a).without("updatedAt"), syncPayloadToJson(b).without("updatedAt"))

    /**
     * What a workspace becomes when its form is saved. [opened]: as it was when the form opened,
     * [edited]: as it is in the form, [stored]: as it is now, with what a sync brought in meanwhile.
     * The same rules as a merge of two devices, where the form is the newer side. Presets aren't
     * edited in the form. Same as `mergeEditedWorkspace` on Windows.
     */
    fun mergeEdited(opened: Workspace?, edited: Workspace, stored: Workspace): Workspace {
        if (opened == null) return edited.copy(presets = stored.presets)
        return merge(
            base = SyncPayload(updatedAt = "", workspaces = listOf(opened)),
            local = SyncPayload(updatedAt = "1", workspaces = listOf(edited.copy(presets = opened.presets))),
            remote = SyncPayload(updatedAt = "0", workspaces = listOf(stored)),
        ).workspaces.single()
    }

    /**
     * One set of settings from two that both changed since [base], the copy they were last in step
     * with (null when unknown). What only one side changed is taken from that side; what both
     * changed from the newer one. Workspaces and presets are compared one by one, so nobody's are
     * lost; something deleted on one side stays deleted, unless the other side changed it
     * meanwhile. The result still needs a date.
     *
     * [sent] is what this phone uploaded without getting an answer. Whatever the server still has
     * exactly like that came from here, so it is no change by another device: something changed or
     * deleted here since the upload stays so.
     */
    fun merge(base: SyncPayload?, local: SyncPayload, remote: SyncPayload, sent: SyncPayload? = null): SyncPayload {
        val localIsNewer = local.updatedAt > remote.updatedAt

        fun value(b: JsonElement?, l: JsonElement?, r: JsonElement?, s: JsonElement?): JsonElement? = when {
            l == null -> r
            r == null || same(l, r) -> l
            s != null && same(r, s) -> l
            base != null && same(l, b) -> r
            base != null && same(r, b) -> l
            else -> if (localIsNewer) l else r
        }

        fun byId(items: JsonElement?): Map<String, JsonObject> =
            (items as? JsonArray).orEmpty().filterIsInstance<JsonObject>()
                .associateBy { (it["id"] as? JsonPrimitive)?.contentOrNull.orEmpty() }

        fun ids(items: Map<String, JsonObject>) = JsonArray(items.keys.map(::JsonPrimitive))

        fun list(
            b: JsonElement?,
            l: JsonElement?,
            r: JsonElement?,
            s: JsonElement?,
            mergeItem: (JsonObject?, JsonObject, JsonObject, JsonObject?) -> JsonElement?,
        ): JsonArray {
            val inBase = byId(b)
            val here = byId(l)
            val there = byId(r)
            val inSent = byId(s)
            // An added or deleted item is not another order: only what was there before tells who moved something.
            fun moved(side: Map<String, JsonObject>, from: Map<String, JsonObject>) =
                from.keys.filter { it in side } != side.keys.filter { it in from }
            val movedHere = moved(here, inBase)
            val movedThere = moved(there, inBase) && (s == null || moved(there, inSent))
            val order = if (b != null && movedHere != movedThere) {
                (if (movedHere) here else there).keys.toList()
            } else {
                (value(b?.let { ids(inBase) }, ids(here), ids(there), null) as JsonArray).map { (it as JsonPrimitive).content }
            }
            return JsonArray(
                (order + here.keys + there.keys).distinct().mapNotNull { id ->
                    val mine = here[id]
                    val theirs = there[id]
                    if (mine != null && theirs != null) return@mapNotNull mergeItem(inBase[id], mine, theirs, inSent[id])
                    val only = mine ?: theirs
                    if (mine == null && id in inSent && same(only, inSent[id])) return@mapNotNull null
                    if (id in inBase && same(only, inBase[id])) null else only
                },
            )
        }

        // The database, its property names and the extra fields belong together, so they come from one side.
        fun workspace(b: JsonObject?, l: JsonObject, r: JsonObject, s: JsonObject?): JsonElement {
            val database = value(b?.databasePart(), l.databasePart(), r.databasePart(), s?.databasePart()) as JsonObject
            val options = SEPARATE_FIELDS.associateWith { key ->
                value(b?.get(key) ?: JsonNull, l[key] ?: JsonNull, r[key] ?: JsonNull, s?.let { it[key] ?: JsonNull }) ?: JsonNull
            }.filterValues { it != JsonNull }
            val presets = list(b?.get("presets"), l["presets"], r["presets"], s?.get("presets"), ::value)
            return JsonObject(database + options + ("presets" to presets))
        }

        val b = base?.let(::syncPayloadToJson)
        val l = syncPayloadToJson(local)
        val r = syncPayloadToJson(remote)
        val s = sent?.let(::syncPayloadToJson)
        val merged = buildMap<String, JsonElement> {
            for (key in r.keys + l.keys) {
                if (key != "workspaces") value(b?.get(key), l[key], r[key], s?.get(key))?.let { put(key, it) }
            }
            put("workspaces", list(b?.get("workspaces"), l["workspaces"], r["workspaces"], s?.get("workspaces"), ::workspace))
        }
        return syncPayloadFromJson(JsonObject(merged))
    }
}
