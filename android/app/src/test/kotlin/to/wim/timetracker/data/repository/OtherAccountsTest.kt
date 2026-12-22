package to.wim.timetracker.data.repository

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OtherAccountsTest {
    private val alice = AccountKey("ws-1", "alice")
    private val bob = AccountKey("ws-1", "bob")
    private val aliceData = mapOf("workspaces" to "[1]", "theme_mode" to "dark")
    private val bobData = mapOf("workspaces" to "[2]")

    @Test
    fun `an account gets its own settings back after another one was used`() {
        val toBob = OtherAccounts.switch(null, alice, aliceData, bob)
        assertNull(toBob.restored)
        val toAlice = OtherAccounts.switch(toBob.stored, bob, bobData, alice)
        assertEquals(aliceData, toAlice.restored)
        val again = OtherAccounts.switch(toAlice.stored, alice, aliceData, bob)
        assertEquals(bobData, again.restored)
        // What is in use is not kept twice: an old copy could come back later.
        assertNull(OtherAccounts.switch(again.stored, null, bobData, alice).stored)
    }

    @Test
    fun `an account whose user isn't known is neither kept nor given anything`() {
        assertNull(OtherAccounts.switch(null, AccountKey("ws-1", null), aliceData, bob).stored)
        val stored = OtherAccounts.switch(null, alice, aliceData, bob).stored
        assertNull(OtherAccounts.switch(stored, bob, emptyMap(), AccountKey("ws-1", null)).restored)
        assertNull(OtherAccounts.switch(stored, bob, emptyMap(), AccountKey("ws-1", "carol")).restored)
    }

    @Test
    fun `nothing to keep, or something unreadable, is no problem`() {
        assertEquals(OtherAccounts.Switched(null, null), OtherAccounts.switch(null, alice, emptyMap(), bob))
        assertEquals(OtherAccounts.Switched(null, null), OtherAccounts.switch("broken", null, emptyMap(), bob))
    }
}
