package to.wim.timetracker.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SettingsSummaryTest {
    @Test
    fun aFullLocaleTagIsMatchedOnItsLanguage() {
        assertEquals("en", SettingsSummary.languageCode("en-GB"))
        assertEquals("nl", SettingsSummary.languageCode("nl_BE"))
        assertEquals("de", SettingsSummary.languageCode("DE"))
    }

    @Test
    fun anUnknownOrSystemLocaleReadsAsSystem() {
        assertEquals("system", SettingsSummary.languageCode("system"))
        assertEquals("system", SettingsSummary.languageCode("ja-JP"))
        assertEquals("system", SettingsSummary.languageCode(""))
    }

    @Test
    fun syncIsOnOnlyWhenSignedInAndSwitchedOn() {
        assertTrue(SettingsSummary.syncOn(signedIn = true, syncEnabled = true))
        assertFalse(SettingsSummary.syncOn(signedIn = true, syncEnabled = false))
        assertFalse(SettingsSummary.syncOn(signedIn = false, syncEnabled = true))
    }

    @Test
    fun actionsShownCountsTheSwitchesThatAreOn() {
        assertEquals(2, SettingsSummary.actionsShown(true, true))
        assertEquals(1, SettingsSummary.actionsShown(true, false))
        assertEquals(1, SettingsSummary.actionsShown(false, true))
        assertEquals(0, SettingsSummary.actionsShown(false, false))
    }
}
