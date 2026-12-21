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

/**
 * Merging two sets of settings that both changed. The same rules, line by line, as `mergeSettings`
 * in the Windows app (`windows/src/lib/syncDecision.js`): both apps must get the same result.
 */
object SyncMerge {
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

    /** True when two payloads hold the same settings, whatever their dates. */
    fun sameSettings(a: SyncPayload, b: SyncPayload): Boolean =
        same(syncPayloadToJson(a).without("updatedAt"), syncPayloadToJson(b).without("updatedAt"))

    /**
     * One set of settings from two that both changed since [base], the copy they were last in step
     * with (null when unknown). What only one side changed is taken from that side; what both
     * changed from the newer one. Workspaces and presets are compared one by one, so nobody's are
     * lost; something deleted on one side stays deleted, unless the other side changed it
     * meanwhile. The result still needs a date.
     */
    fun merge(base: SyncPayload?, local: SyncPayload, remote: SyncPayload): SyncPayload {
        val localIsNewer = local.updatedAt > remote.updatedAt

        fun value(b: JsonElement?, l: JsonElement?, r: JsonElement?): JsonElement? = when {
            l == null -> r
            r == null || same(l, r) -> l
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
            mergeItem: (JsonObject?, JsonObject, JsonObject) -> JsonElement?,
        ): JsonArray {
            val inBase = byId(b)
            val here = byId(l)
            val there = byId(r)
            val order = (value(b?.let { ids(inBase) }, ids(here), ids(there)) as JsonArray)
                .map { (it as JsonPrimitive).content }
            return JsonArray(
                (order + here.keys + there.keys).distinct().mapNotNull { id ->
                    val mine = here[id]
                    val theirs = there[id]
                    if (mine != null && theirs != null) return@mapNotNull mergeItem(inBase[id], mine, theirs)
                    val only = mine ?: theirs
                    if (id in inBase && same(only, inBase[id])) null else only
                },
            )
        }

        // The database, its property names and the options belong together, so they come from one side.
        fun workspace(b: JsonObject?, l: JsonObject, r: JsonObject): JsonElement =
            JsonObject(
                (value(b?.without("presets"), l.without("presets"), r.without("presets")) as JsonObject) +
                    ("presets" to list(b?.get("presets"), l["presets"], r["presets"], ::value)),
            )

        val b = base?.let(::syncPayloadToJson)
        val l = syncPayloadToJson(local)
        val r = syncPayloadToJson(remote)
        val merged = buildMap<String, JsonElement> {
            for (key in r.keys + l.keys) {
                if (key != "workspaces") value(b?.get(key), l[key], r[key])?.let { put(key, it) }
            }
            put("workspaces", list(b?.get("workspaces"), l["workspaces"], r["workspaces"], ::workspace))
        }
        return syncPayloadFromJson(JsonObject(merged))
    }
}
