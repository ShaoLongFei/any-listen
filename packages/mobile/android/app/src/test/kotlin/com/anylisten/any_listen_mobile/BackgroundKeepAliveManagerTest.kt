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
    fun detectsAllMajorAndroidOemFamilies() {
        assertEquals(
            BackgroundKeepAliveManager.OEM_XIAOMI,
            BackgroundKeepAliveManager.detectOemFamily("Xiaomi"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_XIAOMI,
            BackgroundKeepAliveManager.detectOemFamily("Other", brand = "Redmi"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_HUAWEI,
            BackgroundKeepAliveManager.detectOemFamily("HUAWEI"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_HONOR,
            BackgroundKeepAliveManager.detectOemFamily(
                "HONOR",
                systemProps = mapOf("ro.build.version.emui" to "EmotionUI_12"),
            ),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_OPPO,
            BackgroundKeepAliveManager.detectOemFamily("OnePlus"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_OPPO,
            BackgroundKeepAliveManager.detectOemFamily("realme"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_VIVO,
            BackgroundKeepAliveManager.detectOemFamily("vivo"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_VIVO,
            BackgroundKeepAliveManager.detectOemFamily("Other", brand = "iQOO"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_SAMSUNG,
            BackgroundKeepAliveManager.detectOemFamily("samsung"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_MEIZU,
            BackgroundKeepAliveManager.detectOemFamily("Meizu"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_MEIZU,
            BackgroundKeepAliveManager.detectOemFamily(
                "Other",
                systemProps = mapOf("ro.build.display.id" to "Flyme 10.5.0.0A"),
            ),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_ASUS,
            BackgroundKeepAliveManager.detectOemFamily("asus"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_STANDARD,
            BackgroundKeepAliveManager.detectOemFamily("Google", brand = "google"),
        )
        assertEquals(
            BackgroundKeepAliveManager.OEM_STANDARD,
            BackgroundKeepAliveManager.detectOemFamily("Nothing"),
        )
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
