package to.wim.timetracker.data

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import to.wim.timetracker.data.api.isConnectionError
import to.wim.timetracker.data.api.isPageDeletedError
import to.wim.timetracker.data.api.isRefusedEdit

class NotionErrorsTest {

    @Test
    fun `every way of not reaching a server counts as no connection`() {
        assertTrue(isConnectionError("Network error: Unable to resolve host \"api.notion.com\""))
        assertTrue(isConnectionError("Network error reaching the sync server: timeout"))
        assertTrue(isConnectionError("Could not renew the Notion sign-in (Network error reaching the sign-in server: timeout)"))
        assertFalse(isConnectionError("Could not find database"))
        assertFalse(isConnectionError(null))
    }

    @Test
    fun `a value Notion refuses for good is told apart from a failure that can pass`() {
        assertTrue(isRefusedEdit("Client is not a property that exists."))
        assertTrue(isRefusedEdit("Client is expected to be rich_text."))
        assertFalse(isRefusedEdit("Network error: timeout"))
        assertFalse(isRefusedEdit("Notion API error (HTTP 502)"))
    }

    @Test
    fun `only a page Notion says is gone counts as deleted`() {
        assertTrue(isPageDeletedError("Could not find page with ID: 1f4"))
        assertTrue(isPageDeletedError("Can't edit block that is archived. You must unarchive the block before editing."))
        assertFalse(isPageDeletedError("Could not find property 404-review"))
        assertFalse(isPageDeletedError(null))
    }
}
