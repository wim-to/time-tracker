package to.wim.timetracker.data.models

import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.serialization.json.JsonObject
import to.wim.timetracker.data.api.arrayOrNull
import to.wim.timetracker.data.api.asObjectOrNull
import to.wim.timetracker.data.api.boolOrNull
import to.wim.timetracker.data.api.objOrNull
import to.wim.timetracker.data.api.stringOrNull

/** Extra field values: the text the app keeps, and the property values Notion wants. */
object NotionValues {
    /** Notion refuses a piece of text longer than this; longer text goes in as several pieces. */
    private const val MAX_TEXT_LENGTH = 2000

    fun title(text: String): Any = mapOf("title" to pieces(text))

    private fun pieces(text: String): List<Any> = buildList {
        var from = 0
        do {
            var to = minOf(from + MAX_TEXT_LENGTH, text.length)
            // Never through the middle of an emoji.
            if (to < text.length && text[to - 1].isHighSurrogate()) to--
            add(mapOf("text" to mapOf("content" to text.substring(from, to))))
            from = to
        } while (from < text.length)
    }

    /** True for the temporary address of a file that is kept in Notion itself; it works for an hour. */
    private fun isNotionHostedFile(value: String): Boolean =
        Regex("^https://[^ ]*[?&]X-Amz-Signature=", RegexOption.IGNORE_CASE).containsMatchIn(value.trim())

    /** A date and time without an offset (from a preset made on Windows) means this phone's own time; Notion would read it as UTC. */
    private fun withOffset(value: String): String =
        runCatching { DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(LocalDateTime.parse(value).atZone(ZoneId.systemDefault())) }
            .getOrDefault(value)

    /** The property value for [value], or null when there is nothing to write. */
    fun build(type: String, value: String): Any? {
        if (value.isBlank() && type != "checkbox") return null
        return when (type) {
            "rich_text" -> mapOf("rich_text" to pieces(value.trim()))
            "number" -> value.toDoubleOrNull()?.let { mapOf("number" to it) }
            "checkbox" -> mapOf("checkbox" to (value == "true"))
            "select" -> mapOf("select" to mapOf("name" to value.trim()))
            "status" -> mapOf("status" to mapOf("name" to value.trim()))
            "multi_select" -> {
                val names = value.split(",").map { it.trim() }.filter { it.isNotBlank() }
                if (names.isEmpty()) null
                else mapOf("multi_select" to names.map { mapOf("name" to it) })
            }
            "date" -> mapOf("date" to mapOf("start" to withOffset(value.trim())))
            "url" -> mapOf("url" to value.trim())
            "email" -> mapOf("email" to value.trim())
            "phone_number" -> mapOf("phone_number" to value.trim())
            "people" -> {
                val ids = value.split(",").map { it.trim() }.filter { it.isNotBlank() }
                if (ids.isEmpty()) null else mapOf("people" to ids.map { mapOf("id" to it) })
            }
            "relation" -> {
                val ids = value.split(",").map { it.trim() }.filter { it.isNotBlank() }
                if (ids.isEmpty()) null else mapOf("relation" to ids.map { mapOf("id" to it) })
            }
            "files" -> if (isNotionHostedFile(value)) null
            else mapOf("files" to listOf(mapOf("name" to "file", "external" to mapOf("url" to value.trim()))))
            else -> null
        }
    }

    /**
     * The Notion value that clears a property. `checkbox` is absent on
     * purpose: false is already a real value that [build]
     * writes, so there is nothing to clear.
     */
    fun empty(type: String): Any? = when (type) {
        "rich_text" -> mapOf("rich_text" to emptyList<Any>())
        "number" -> mapOf("number" to null)
        "select" -> mapOf("select" to null)
        "status" -> mapOf("status" to null)
        "multi_select" -> mapOf("multi_select" to emptyList<Any>())
        "date" -> mapOf("date" to null)
        "url" -> mapOf("url" to null)
        "email" -> mapOf("email" to null)
        "phone_number" -> mapOf("phone_number" to null)
        "people" -> mapOf("people" to emptyList<Any>())
        "relation" -> mapOf("relation" to emptyList<Any>())
        "files" -> mapOf("files" to emptyList<Any>())
        else -> null
    }

    /** Reverse of [build]: reads a Notion page property's raw JSON
     *  value back into the string format used by extraValues/ExtraFieldInput. */
    fun parse(prop: JsonObject?, type: String): String {
        prop ?: return ""
        // Every read here goes through the null-safe accessors: an empty
        // select/status/date arrives as JSON `null` and has to read as
        // "no value", not as the text "null".
        return when (type) {
            "rich_text" -> prop.arrayOrNull("rich_text")
                ?.joinToString("") { it.asObjectOrNull()?.stringOrNull("plain_text") ?: "" } ?: ""
            "number" -> prop.stringOrNull("number") ?: ""
            "checkbox" -> if (prop.boolOrNull("checkbox") == true) "true" else "false"
            "select" -> prop.objOrNull("select")?.stringOrNull("name") ?: ""
            "status" -> prop.objOrNull("status")?.stringOrNull("name") ?: ""
            "multi_select" -> prop.arrayOrNull("multi_select")
                ?.joinToString(",") { it.asObjectOrNull()?.stringOrNull("name") ?: "" } ?: ""
            "date" -> prop.objOrNull("date")?.stringOrNull("start") ?: ""
            "url" -> prop.stringOrNull("url") ?: ""
            "email" -> prop.stringOrNull("email") ?: ""
            "phone_number" -> prop.stringOrNull("phone_number") ?: ""
            "people" -> prop.arrayOrNull("people")
                ?.joinToString(",") { it.asObjectOrNull()?.stringOrNull("id") ?: "" } ?: ""
            "relation" -> prop.arrayOrNull("relation")
                ?.joinToString(",") { it.asObjectOrNull()?.stringOrNull("id") ?: "" } ?: ""
            "files" -> prop.arrayOrNull("files")?.firstOrNull()?.asObjectOrNull()
                ?.objOrNull("external")?.stringOrNull("url") ?: ""
            else -> ""
        }
    }
}
