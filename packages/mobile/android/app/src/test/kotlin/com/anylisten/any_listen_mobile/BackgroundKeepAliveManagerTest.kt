package com.anylisten.any_listen_mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BackgroundKeepAliveManagerTest {

    @Test
    fun detectsXiaomiRedmiPocoAndMiuiSystemProperty() {
        assertTrue(BackgroundKeepAliveManager.detectHyperOsOrMiui("Xiaomi", ""))
        assertTrue(BackgroundKeepAliveManager.detectHyperOsOrMiui("REDMI", ""))
        assertTrue(BackgroundKeepAliveManager.detectHyperOsOrMiui("Poco", ""))
        assertTrue(BackgroundKeepAliveManager.detectHyperOsOrMiui("OtherOem", "V816"))
        assertFalse(BackgroundKeepAliveManager.detectHyperOsOrMiui("Google", ""))
        assertFalse(BackgroundKeepAliveManager.detectHyperOsOrMiui("Samsung", ""))
    }

    @Test
    fun finding5_classifiesPermissionDenialVsPermanentDenial() {
        assertEquals(
            "granted",
            BackgroundKeepAliveManager.classifyPermissionOutcome(
                granted = true,
                hadRationaleBefore = false,
                shouldShowRationaleAfter = false,
            ),
        )
        assertEquals(
            "denied",
            BackgroundKeepAliveManager.classifyPermissionOutcome(
                granted = false,
                hadRationaleBefore = false,
                shouldShowRationaleAfter = true,
            ),
        )
        assertEquals(
            "permanently_denied",
            BackgroundKeepAliveManager.classifyPermissionOutcome(
                granted = false,
                hadRationaleBefore = false,
                shouldShowRationaleAfter = false,
            ),
        )
        assertEquals(
            "denied",
            BackgroundKeepAliveManager.classifyPermissionOutcome(
                granted = false,
                hadRationaleBefore = true,
                shouldShowRationaleAfter = false,
            ),
        )
    }
}

