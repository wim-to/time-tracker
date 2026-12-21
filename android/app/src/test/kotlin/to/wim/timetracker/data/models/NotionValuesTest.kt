package to.wim.timetracker.data.models

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import to.wim.timetracker.data.api.isPageDeletedError

class NotionValuesTest {
    private fun texts(value: Any?): List<String> =
        ((value as Map<*, *>).values.single() as List<*>).map { (((it as Map<*, *>)["text"]) as Map<*, *>)["content"] as String }

    @Test
    fun `long text goes in as pieces Notion accepts, without breaking an emoji`() {
        val text = "a".repeat(1999) + "😀" + "b".repeat(2500)
        val pieces = texts(NotionValues.build("rich_text", text))
        assertTrue(pieces.all { it.length <= 2000 })
        assertEquals(text, pieces.joinToString(""))
        assertEquals("a".repeat(1999), pieces[0])
        assertEquals(listOf("Short"), texts(NotionValues.title("Short")))
        assertEquals(listOf(""), texts(NotionValues.title("")))
    }

    @Test
    fun `a file kept in Notion itself is left out, its address stops working within the hour`() {
        assertNull(NotionValues.build("files", "https://prod-files-secure.s3.amazonaws.com/a.pdf?X-Amz-Algorithm=x&X-Amz-Signature=abc"))
        assertTrue(NotionValues.build("files", "https://example.com/a.pdf") != null)
    }

    @Test
    fun `a date and time without an offset gets this phone's`() {
        fun start(value: String) = ((NotionValues.build("date", value) as Map<*, *>)["date"] as Map<*, *>)["start"] as String
        assertEquals("2026-10-31", start("2026-10-31"))
        assertEquals("2026-10-31T09:00:00+02:00", start("2026-10-31T09:00:00+02:00"))
        assertTrue(start("2026-10-31T09:00").matches(Regex("2026-10-31T09:00:00(Z|[+-]\\d\\d:\\d\\d)")))
    }

    @Test
    fun `an entry that is gone is told apart from other errors`() {
        assertTrue(isPageDeletedError("Could not find page with ID: 123."))
        assertTrue(isPageDeletedError("Can't edit block that is archived. You must unarchive the block before editing."))
        assertTrue(isPageDeletedError("Notion API error (HTTP 404)"))
        assertFalse(isPageDeletedError("Network error: timeout"))
        assertFalse(isPageDeletedError("Archive is not a property that exists."))
        assertFalse(isPageDeletedError(null))
    }
}
