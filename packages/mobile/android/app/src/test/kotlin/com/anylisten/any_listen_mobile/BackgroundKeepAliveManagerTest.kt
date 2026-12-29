package com.anylisten.any_listen_mobile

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
}
