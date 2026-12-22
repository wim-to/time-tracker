package to.wim.timetracker.data.repository

import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AccountSwitchTest {
    private class FakeData(var owner: AccountKey? = null) : AccountData {
        var switched = 0

        override suspend fun owner() = owner

        override suspend fun setOwner(key: AccountKey) {
            owner = key
        }

        override suspend fun switchTo(key: AccountKey) {
            switched += 1
            owner = key
        }
    }

    private val alice = AccountKey("ws-1", "alice")

    @Test
    fun `the first sign-in claims the data on the phone`() = runBlocking {
        val data = FakeData()
        assertFalse(AccountSwitch.onSignIn(data, alice))
        assertEquals(alice, data.owner)
        assertEquals(0, data.switched)
    }

    @Test
    fun `the same account signing in again keeps everything`() = runBlocking {
        val data = FakeData(alice)
        assertFalse(AccountSwitch.onSignIn(data, alice))
        assertEquals(0, data.switched)
        assertEquals(alice, data.owner)
    }

    @Test
    fun `another Notion workspace sets the previous account's data aside`() = runBlocking {
        val data = FakeData(alice)
        assertTrue(AccountSwitch.onSignIn(data, AccountKey("ws-2", "alice")))
        assertEquals(1, data.switched)
        assertEquals(AccountKey("ws-2", "alice"), data.owner)
    }

    @Test
    fun `another user in the same Notion workspace sets it aside too`() = runBlocking {
        val data = FakeData(alice)
        assertTrue(AccountSwitch.onSignIn(data, AccountKey("ws-1", "bob")))
        assertEquals(1, data.switched)
        assertEquals(AccountKey("ws-1", "bob"), data.owner)
    }

    @Test
    fun `an unknown user in the same workspace keeps the data, and the known user is remembered`() = runBlocking {
        // Notion could not be asked who signed in: never throw settings away on a guess.
        val data = FakeData(alice)
        assertFalse(AccountSwitch.onSignIn(data, AccountKey("ws-1", null)))
        assertEquals(alice, data.owner)

        // Recorded without a user (a phone signed in before owners were kept): filled in later.
        val old = FakeData(AccountKey("ws-1", null))
        assertFalse(AccountSwitch.onSignIn(old, alice))
        assertEquals(alice, old.owner)
        assertEquals(0, old.switched)
    }

    @Test
    fun `a sign-in without a workspace changes nothing`() = runBlocking {
        val data = FakeData(alice)
        assertFalse(AccountSwitch.onSignIn(data, null))
        assertEquals(alice, data.owner)
        assertEquals(0, data.switched)
    }

    @Test
    fun `a phone that was already signed in claims its data once`() = runBlocking {
        val data = FakeData()
        AccountSwitch.claimForCurrent(data, AccountKey("ws-1", null))
        assertEquals(AccountKey("ws-1", null), data.owner)
        AccountSwitch.claimForCurrent(data, AccountKey("ws-2", null))
        assertEquals(AccountKey("ws-1", null), data.owner)

        val signedOut = FakeData()
        AccountSwitch.claimForCurrent(signedOut, null)
        assertNull(signedOut.owner)
    }

    @Test
    fun `the owner is stored and read back`() {
        assertEquals(alice, AccountKey.decode(alice.encode()))
        assertEquals(AccountKey("ws-1", null), AccountKey.decode(AccountKey("ws-1", null).encode()))
        assertNull(AccountKey.decode(null))
        assertNull(AccountKey.decode(""))
        assertNull(AccountKey.of(null, "alice"))
        assertNull(AccountKey.of(" ", "alice"))
    }
}
