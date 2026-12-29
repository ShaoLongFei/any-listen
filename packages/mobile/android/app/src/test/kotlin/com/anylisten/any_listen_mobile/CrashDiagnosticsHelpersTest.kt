package com.anylisten.any_listen_mobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CrashDiagnosticsHelpersTest {

    @Test
    fun finding1_detectsProto3BinaryTombstoneWithoutNullBytes() {
        // Simulated proto3 Tombstone bytes with NO 0x00 bytes: field tags 0x08/0x12/0x1a + invalid UTF-8 0xFF 0xFE
        val protoBytes = byteArrayOf(
            0x08, 0x06,
            0x12, 0x16,
            *'l'.code.toByte().let { byteArrayOf(it) },
        ) + "libjamesdsp_jni.so".toByteArray(Charsets.UTF_8) +
            byteArrayOf(0x1a, 0x04, 0xFF.toByte(), 0xFE.toByte(), 0x80.toByte(), 0x01) +
            "SIGSEGV_handler".toByteArray(Charsets.UTF_8)

        // Ensure fixture genuinely contains zero NUL bytes
        assertFalse(protoBytes.any { it == 0.toByte() })

        val decoded = CrashDiagnosticsManager.decodeTraceBytes(
            bytes = protoBytes,
            length = protoBytes.size,
            truncated = false,
            isNativeCrashApi31Plus = true,
        )
        assertTrue(decoded.startsWith("[Binary native tombstone trace"))
        assertTrue(decoded.contains("libjamesdsp_jni.so"))
        assertTrue(decoded.contains("SIGSEGV_handler"))
        assertFalse(decoded.contains("\uFFFD"))
    }

    @Test
    fun finding2_processStateSummaryRoundTripsBuildInfoAndFallsBackToUnknownWhenMissing() {
        val current = mapOf<String, Any>(
            "versionName" to "1.2.0",
            "versionCode" to 120,
            "buildType" to "release",
            "gitCommit" to "new9999",
            "buildTime" to "2026-12-30T00:00:00Z",
            "device" to "Xiaomi 2410DPN6CC (haotian)",
            "osVersion" to "Android 17 (API 37)",
            "abi" to "arm64-v8a",
            "fingerprint" to "fp",
        )
        val oldSummary = CrashDiagnosticsManager.encodeProcessStateSummary(
            versionName = "1.1.0",
            versionCode = 111,
            buildType = "release",
            gitCommit = "old1234",
            buildTime = "2026-12-23T18:35:00Z",
        )
        assertTrue(oldSummary.size <= 128)

        val restored = CrashDiagnosticsManager.buildInfoFromProcessStateSummary(oldSummary, current)
        assertEquals("1.1.0", restored["versionName"])
        assertEquals(111, restored["versionCode"])
        assertEquals("old1234", restored["gitCommit"])
        assertEquals("2026-12-23T18:35:00Z", restored["buildTime"])
        assertEquals("Xiaomi 2410DPN6CC (haotian)", restored["device"])

        val missing = CrashDiagnosticsManager.buildInfoFromProcessStateSummary(null, current)
        assertEquals("unknown", missing["versionName"])
        assertEquals(0, missing["versionCode"])
        assertEquals("unknown (previous build)", missing["gitCommit"])
    }

    @Test
    fun finding3_watchdogResetOnFreezeSleepJumpAndRequiresTwoMissedTicks() {
        val decisionAfterFreeze = AnrWatchdog.evaluateTick(
            sleepDeltaMs = 15_000L, // HyperOS froze process for 15s
            pendingStartUptimeMs = 1_000L,
            nowUptimeMs = 16_000L,
            missedTicks = 1,
            alreadyReported = false,
        )
        assertEquals(AnrWatchdog.TickAction.RESET_AFTER_FREEZE, decisionAfterFreeze.action)
        assertEquals(0, decisionAfterFreeze.nextMissedTicks)

        val firstMiss = AnrWatchdog.evaluateTick(
            sleepDeltaMs = 2_010L,
            pendingStartUptimeMs = 1_000L,
            nowUptimeMs = 3_010L,
            missedTicks = 0,
            alreadyReported = false,
        )
        assertEquals(AnrWatchdog.TickAction.WAIT, firstMiss.action)
        assertEquals(1, firstMiss.nextMissedTicks)

        val secondMiss = AnrWatchdog.evaluateTick(
            sleepDeltaMs = 2_010L,
            pendingStartUptimeMs = 1_000L,
            nowUptimeMs = 5_020L,
            missedTicks = 1,
            alreadyReported = false,
        )
        assertEquals(AnrWatchdog.TickAction.REPORT_ANR, secondMiss.action)
        assertEquals(2, secondMiss.nextMissedTicks)
    }

    @Test
    fun finding5_skipsRoutineCachedLmkKillsButKeepsServiceLmkAndUmmsKills() {
        // REASON_LOW_MEMORY = 3, IMPORTANCE_CACHED = 400, IMPORTANCE_SERVICE = 300, REASON_OTHER = 13
        assertNull(
            CrashDiagnosticsManager.classifyExitReasonCode(
                reason = 3,
                importance = 400,
                description = null,
            ),
        )
        assertEquals(
            "system_kill",
            CrashDiagnosticsManager.classifyExitReasonCode(
                reason = 3,
                importance = 300,
                description = null,
            ),
        )
        assertEquals(
            "system_kill",
            CrashDiagnosticsManager.classifyExitReasonCode(
                reason = 13,
                importance = 400,
                description = "umms_pressure",
            ),
        )
    }

    @Test
    fun finding4_breadcrumbRotationClearsPreviousFileAfterSnapshotting() {
        val tmpDir = kotlin.io.path.createTempDirectory("anylisten_crumbs_test_").toFile()
        try {
            val file = java.io.File(tmpDir, "last_breadcrumbs.json")
            CrashDiagnosticsManager.writeBreadcrumbsAtomic(file, listOf("10:00:00 [player] song A"))
            val prev = CrashDiagnosticsManager.rotatePersistedBreadcrumbs(file)
            assertEquals(listOf("10:00:00 [player] song A"), prev)
            // Immediately after rotation, file must be empty so a future crash cannot inherit stale session crumbs
            val secondRead = CrashDiagnosticsManager.rotatePersistedBreadcrumbs(file)
            assertTrue(secondRead.isEmpty())
        } finally {
            tmpDir.deleteRecursively()
        }
    }
}
