package to.wim.timetracker.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SettingsPageTest {
    @Test
    fun everyPageIsFoundByItsName() {
        SettingsPage.entries.forEach { assertEquals(it, SettingsPage.fromName(it.name)) }
    }

    @Test
    fun anUnknownNameGivesNoPage() {
        assertNull(SettingsPage.fromName("Gone"))
        assertNull(SettingsPage.fromName(""))
        assertNull(SettingsPage.fromName(null))
    }

    @Test
    fun everyPageHasItsOwnRouteUnderSettings() {
        val routes = SettingsPage.entries.map { it.route }
        assertEquals(routes.size, routes.toSet().size)
        assertEquals("settings/Appearance", SettingsPage.Appearance.route)
        routes.forEach { assertEquals(SettingsPage.SETTINGS_ROUTE, it.substringBefore('/')) }
    }

    @Test
    fun aRouteFillsInThePattern() {
        SettingsPage.entries.forEach {
            assertEquals(it.route, SettingsPage.PAGE_ROUTE.replace("{${SettingsPage.PAGE_ARGUMENT}}", it.name))
        }
    }
}
