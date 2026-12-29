package com.anylisten.any_listen_mobile

import android.app.Activity
import android.app.ActivityManager
import android.app.Application
import android.app.ApplicationExitInfo
import android.content.ComponentCallbacks2
import android.content.ContentValues
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import androidx.annotation.RequiresApi
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.io.PrintWriter
import java.io.StringWriter
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs

/**
 * Pure-local crash, ANR, native-crash, and abnormal-system-kill diagnostics collector.
 */
object CrashDiagnosticsManager {
    private const val REPORTS_DIR = "crash_reports"
    private const val LAST_BREADCRUMBS_FILE = "last_breadcrumbs.log"
    private const val PREFS_NAME = "anylisten_crash_diag"
    private const val PREF_IMPORTED_EXITS = "imported_exit_keys"
    private const val MAX_REPORTS = 30
    private const val MAX_BREADCRUMBS = 50
    private const val MAX_TRACE_BYTES = 256 * 1024
    private const val MAX_IMPORTED_EXIT_KEYS = 64
    private const val MAX_STATE_SUMMARY_BYTES = 128
    private const val BREADCRUMB_DEBOUNCE_MS = 1_500L

    private val initialized = AtomicBoolean(false)
    private val startedActivities = AtomicInteger(0)
    private val ioLock = Any()
    private val breadcrumbLock = Any()
    private val breadcrumbs = ArrayDeque<String>(MAX_BREADCRUMBS)
    private val ioExecutor = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "AnyListen-Diag-IO").apply { isDaemon = true }
    }
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }

    @Volatile
    private lateinit var appContext: Context

    @Volatile
    private var previousSessionBreadcrumbs: List<String> = emptyList()

    @Volatile
    private var watchdog: AnrWatchdog? = null

    private var pendingBreadcrumbFlush: ScheduledFuture<*>? = null

    fun init(application: Application) {
        if (!initialized.compareAndSet(false, true)) return
        appContext = application.applicationContext

        // Snapshot previous session breadcrumbs AND immediately rotate file so stale crumbs
        // from an older session cannot leak into a subsequent foreground crash.
        val crumbFile = File(appContext.filesDir, LAST_BREADCRUMBS_FILE)
        previousSessionBreadcrumbs = rotatePersistedBreadcrumbs(crumbFile)

        // Stamp exact build provenance onto the process so Android 11+ ApplicationExitInfo
        // attributes any crash/ANR/kill to the build that actually ran, even after an APK upgrade.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                val summary = encodeProcessStateSummary(
                    versionName = BuildConfig.VERSION_NAME,
                    versionCode = BuildConfig.VERSION_CODE,
                    buildType = BuildConfig.BUILD_TYPE,
                    gitCommit = BuildConfig.GIT_COMMIT,
                    buildTime = BuildConfig.BUILD_TIME,
                )
                am?.setProcessStateSummary(summary)
            } catch (_: Throwable) {}
        }

        recordBreadcrumb(
            "app",
            "process started (${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE} @ ${BuildConfig.GIT_COMMIT})",
        )

        installUncaughtExceptionHandler()

        val wd = AnrWatchdog(
            isForeground = { startedActivities.get() > 0 },
            onAnrDetected = { stallMs, dump -> recordAnrWatchdog(stallMs, dump) },
        )
        watchdog = wd
        wd.start()

        application.registerActivityLifecycleCallbacks(object : Application.ActivityLifecycleCallbacks {
            override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
            override fun onActivityStarted(activity: Activity) {
                val count = startedActivities.incrementAndGet()
                if (count == 1) {
                    watchdog?.onForegroundResumed()
                    recordBreadcrumb("lifecycle", "foreground (${activity.javaClass.simpleName})")
                }
            }

            override fun onActivityResumed(activity: Activity) {}
            override fun onActivityPaused(activity: Activity) {}
            override fun onActivityStopped(activity: Activity) {
                val count = startedActivities.updateAndGet { (it - 1).coerceAtLeast(0) }
                if (count == 0) {
                    recordBreadcrumb("lifecycle", "background (${activity.javaClass.simpleName})")
                    persistBreadcrumbsAsync()
                }
            }

            override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
            override fun onActivityDestroyed(activity: Activity) {}
        })

        application.registerComponentCallbacks(object : ComponentCallbacks2 {
            override fun onTrimMemory(level: Int) {
                recordBreadcrumb("memory", "onTrimMemory level=$level")
                persistBreadcrumbsAsync()
            }

            override fun onConfigurationChanged(newConfig: Configuration) {}
            @Deprecated("Deprecated in Android")
            override fun onLowMemory() {
                recordBreadcrumb("memory", "onLowMemory")
                persistBreadcrumbsAsync()
            }
        })

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ioExecutor.execute {
                try {
                    collectHistoricalExitInfos()
                } catch (_: Throwable) {}
            }
        }
    }

    fun getBuildInfoMap(): Map<String, Any> {
        val device = listOf(Build.MANUFACTURER, Build.MODEL)
            .filter { it.isNotBlank() }
            .joinToString(" ")
            .let { base ->
                if (Build.PRODUCT.isNotBlank()) "$base (${Build.PRODUCT})" else base
            }
        val abis = Build.SUPPORTED_ABIS?.joinToString(",") ?: ""
        return linkedMapOf(
            "versionName" to BuildConfig.VERSION_NAME,
            "versionCode" to BuildConfig.VERSION_CODE,
            "buildType" to BuildConfig.BUILD_TYPE,
            "gitCommit" to BuildConfig.GIT_COMMIT,
            "buildTime" to BuildConfig.BUILD_TIME,
            "device" to device,
            "osVersion" to "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})",
            "abi" to abis,
            "fingerprint" to Build.FINGERPRINT,
        )
    }

    internal fun encodeProcessStateSummary(
        versionName: String,
        versionCode: Int,
        buildType: String,
        gitCommit: String,
        buildTime: String,
    ): ByteArray {
        val raw = listOf(versionName, versionCode.toString(), buildType, gitCommit, buildTime)
            .joinToString("|")
        val bytes = raw.toByteArray(Charsets.UTF_8)
        return if (bytes.size <= MAX_STATE_SUMMARY_BYTES) {
            bytes
        } else {
            // Trim buildTime first so versionName/versionCode/gitCommit always fit within 128 bytes
            val compact = listOf(versionName, versionCode.toString(), buildType, gitCommit, "")
                .joinToString("|")
                .toByteArray(Charsets.UTF_8)
            compact.copyOf(minOf(compact.size, MAX_STATE_SUMMARY_BYTES))
        }
    }

    internal fun buildInfoFromProcessStateSummary(
        summaryBytes: ByteArray?,
        currentBuildInfo: Map<String, Any>,
    ): Map<String, Any> {
        val base = LinkedHashMap<String, Any>(currentBuildInfo)
        if (summaryBytes == null || summaryBytes.isEmpty()) {
            base["versionName"] = "unknown"
            base["versionCode"] = 0
            base["buildType"] = "unknown"
            base["gitCommit"] = "unknown (previous build)"
            base["buildTime"] = ""
            return base
        }
        val parts = String(summaryBytes, Charsets.UTF_8).split('|')
        if (parts.size < 4) {
            base["versionName"] = "unknown"
            base["versionCode"] = 0
            base["buildType"] = "unknown"
            base["gitCommit"] = "unknown (previous build)"
            base["buildTime"] = ""
            return base
        }
        base["versionName"] = parts[0].ifBlank { "unknown" }
        base["versionCode"] = parts[1].toIntOrNull() ?: 0
        base["buildType"] = parts[2].ifBlank { "unknown" }
        base["gitCommit"] = parts[3].ifBlank { "unknown" }
        base["buildTime"] = if (parts.size >= 5) parts[4] else ""
        return base
    }

    fun recordBreadcrumb(category: String, message: String) {
        if (!initialized.get()) return
        try {
            val ts = SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())
            val clipped = if (message.length > 240) "${message.substring(0, 240)}…" else message
            val line = "$ts [$category] $clipped"
            synchronized(breadcrumbLock) {
                if (breadcrumbs.size >= MAX_BREADCRUMBS) {
                    breadcrumbs.removeFirst()
                }
                breadcrumbs.addLast(line)
                scheduleDebouncedBreadcrumbFlushLocked()
            }
        } catch (_: Throwable) {}
    }

    private fun scheduleDebouncedBreadcrumbFlushLocked() {
        pendingBreadcrumbFlush?.cancel(false)
        pendingBreadcrumbFlush = ioExecutor.schedule(
            {
                try {
                    val file = File(appContext.filesDir, LAST_BREADCRUMBS_FILE)
                    writeBreadcrumbsAtomic(file, snapshotBreadcrumbs())
                } catch (_: Throwable) {}
            },
            BREADCRUMB_DEBOUNCE_MS,
            TimeUnit.MILLISECONDS,
        )
    }

    private fun snapshotBreadcrumbs(): List<String> {
        synchronized(breadcrumbLock) {
            return breadcrumbs.toList()
        }
    }

    private fun persistBreadcrumbsAsync() {
        val snap = snapshotBreadcrumbs()
        ioExecutor.execute {
            try {
                val file = File(appContext.filesDir, LAST_BREADCRUMBS_FILE)
                writeBreadcrumbsAtomic(file, snap)
            } catch (_: Throwable) {}
        }
    }

    internal fun writeBreadcrumbsAtomic(targetFile: File, items: List<String>) {
        val text = items.joinToString("\n") { it.replace('\n', ' ').replace('\r', ' ') }
        val parent = targetFile.parentFile
        if (parent != null && !parent.exists()) parent.mkdirs()
        val tmpFile = File(parent, "${targetFile.name}.tmp")
        tmpFile.writeText(text, Charsets.UTF_8)
        if (!tmpFile.renameTo(targetFile)) {
            targetFile.writeText(text, Charsets.UTF_8)
            tmpFile.delete()
        }
    }

    internal fun rotatePersistedBreadcrumbs(file: File): List<String> {
        val prev = try {
            if (!file.exists()) {
                emptyList()
            } else {
                file.readLines(Charsets.UTF_8).filter { it.isNotBlank() }
            }
        } catch (_: Throwable) {
            emptyList()
        }
        try {
            writeBreadcrumbsAtomic(file, emptyList())
        } catch (_: Throwable) {}
        return prev
    }

    private fun installUncaughtExceptionHandler() {
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                val sw = StringWriter()
                throwable.printStackTrace(PrintWriter(sw))
                val now = System.currentTimeMillis()
                @Suppress("DEPRECATION")
                val tid = thread.id
                val title = "Java Crash (${thread.name}): ${throwable.javaClass.simpleName}"
                val summary = throwable.message ?: throwable.toString()
                val trace = buildString {
                    append("Thread: ").append(thread.name)
                        .append(" (id=").append(tid).append(")\n")
                    append(sw.toString())
                }
                writeReportSync(
                    type = "java_crash",
                    timestampMs = now,
                    title = title,
                    summary = summary,
                    stackTrace = truncateUtf8(trace),
                    crumbs = snapshotBreadcrumbs(),
                    exitInfo = null,
                    buildInfoOverride = null,
                )
            } catch (_: Throwable) {
                // Never interfere with default crash propagation
            } finally {
                previous?.uncaughtException(thread, throwable)
            }
        }
    }

    fun recordDartError(title: String, summary: String, stackTrace: String, fatal: Boolean) {
        if (!initialized.get()) return
        val now = System.currentTimeMillis()
        val crumbs = snapshotBreadcrumbs()
        val taggedTitle = if (fatal && !title.startsWith("[Fatal]")) "[Fatal] $title" else title
        ioExecutor.execute {
            try {
                writeReportSync(
                    type = "dart_error",
                    timestampMs = now,
                    title = taggedTitle,
                    summary = summary,
                    stackTrace = truncateUtf8(stackTrace),
                    crumbs = crumbs,
                    exitInfo = null,
                    buildInfoOverride = null,
                )
            } catch (_: Throwable) {}
        }
    }

    fun recordAnrWatchdog(stallMs: Long, threadDump: String) {
        if (!initialized.get()) return
        val now = System.currentTimeMillis()
        recordBreadcrumb("anr", "watchdog detected main thread stall (${stallMs}ms)")
        val crumbs = snapshotBreadcrumbs()
        persistBreadcrumbsAsync()
        writeReportSync(
            type = "anr_watchdog",
            timestampMs = now,
            title = "ANR Watchdog: 主线程卡顿 ${stallMs}ms",
            summary = "Foreground main thread unresponsive for ${stallMs}ms",
            stackTrace = truncateUtf8(threadDump),
            crumbs = crumbs,
            exitInfo = null,
            buildInfoOverride = null,
        )
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun collectHistoricalExitInfos() {
        val am = appContext.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return
        val exits = am.getHistoricalProcessExitReasons(appContext.packageName, 0, 16)
        if (exits.isEmpty()) return

        val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val imported = LinkedHashSet<String>()
        try {
            val raw = prefs.getString(PREF_IMPORTED_EXITS, "[]") ?: "[]"
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val s = arr.optString(i, "")
                if (s.isNotEmpty()) imported.add(s)
            }
        } catch (_: Throwable) {}

        val existingJavaCrashTimestamps = listReportJsonObjects()
            .filter { it.optString("type") == "java_crash" }
            .map { it.optLong("timestampMs", 0L) }

        var dirty = false
        val newestExitTs = exits.maxOfOrNull { it.timestamp } ?: 0L
        val currentBuild = getBuildInfoMap()

        try {
            for (info in exits.reversed()) {
                val key = "${info.timestamp}_${info.pid}"
                if (imported.contains(key)) continue

                val mappedType = classifyExitReasonCode(info.reason, info.importance, info.description)
                if (mappedType == null) {
                    imported.add(key)
                    dirty = true
                    continue
                }

                // Avoid duplicating a JVM crash already captured synchronously by UncaughtExceptionHandler
                if (mappedType == "java_crash" &&
                    existingJavaCrashTimestamps.any { abs(it - info.timestamp) <= 5_000L }
                ) {
                    imported.add(key)
                    dirty = true
                    continue
                }

                try {
                    val traceText = readExitTraceSafely(info)
                    val reasonName = exitReasonName(info.reason)
                    val title = when (mappedType) {
                        "anr_system" -> "ANR 死锁: ${info.description?.take(100) ?: "Application Not Responding"}"
                        "native_crash" -> "Native 崩溃 ($reasonName): ${info.description?.take(100) ?: "status=${info.status}"}"
                        "system_kill" -> "系统杀后台 ($reasonName): ${info.description?.take(80) ?: "importance=${info.importance}"}"
                        else -> "进程异常退出 ($reasonName): ${info.description?.take(100) ?: "status=${info.status}"}"
                    }
                    val summary = buildString {
                        append("reason=").append(reasonName)
                            .append(" importance=").append(info.importance)
                            .append(" pss=").append(info.pss / 1024).append("MB")
                        if (!info.description.isNullOrBlank()) {
                            append(" desc=").append(info.description)
                        }
                    }

                    val exitMeta = JSONObject().apply {
                        put("pid", info.pid)
                        put("reason", info.reason)
                        put("reasonName", reasonName)
                        put("subreason", info.status)
                        put("importance", info.importance)
                        put("pssKb", info.pss)
                        put("rssKb", info.rss)
                        if (!info.description.isNullOrBlank()) {
                            put("description", info.description)
                        }
                    }

                    val buildInfoForExit = buildInfoFromProcessStateSummary(
                        summaryBytes = info.processStateSummary,
                        currentBuildInfo = currentBuild,
                    )
                    val crumbs = if (info.timestamp == newestExitTs) previousSessionBreadcrumbs else emptyList()

                    writeReportSync(
                        type = mappedType,
                        timestampMs = info.timestamp,
                        title = title,
                        summary = summary,
                        stackTrace = traceText,
                        crumbs = crumbs,
                        exitInfo = exitMeta,
                        buildInfoOverride = buildInfoForExit,
                    )
                    imported.add(key)
                    dirty = true
                } catch (_: Throwable) {}
            }
        } finally {
            if (dirty) {
                val trimmed = imported.toList().takeLast(MAX_IMPORTED_EXIT_KEYS)
                val arr = JSONArray()
                trimmed.forEach { arr.put(it) }
                prefs.edit().putString(PREF_IMPORTED_EXITS, arr.toString()).apply()
            }
        }
    }

    internal fun classifyExitReasonCode(
        reason: Int,
        importance: Int,
        description: String?,
    ): String? {
        // Constants match android.app.ApplicationExitInfo & ActivityManager.RunningAppProcessInfo
        // so this method is unit-testable on pure JVM without Android framework stubs.
        val reasonLowMemory = 3 // ApplicationExitInfo.REASON_LOW_MEMORY
        val reasonCrash = 4 // ApplicationExitInfo.REASON_CRASH
        val reasonCrashNative = 5 // ApplicationExitInfo.REASON_CRASH_NATIVE
        val reasonAnr = 6 // ApplicationExitInfo.REASON_ANR
        val reasonExcessiveResource = 9 // ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE
        val reasonOther = 13 // ApplicationExitInfo.REASON_OTHER
        val importanceService = 300 // RunningAppProcessInfo.IMPORTANCE_SERVICE

        return when (reason) {
            reasonAnr -> "anr_system"
            reasonCrash -> "java_crash"
            reasonCrashNative -> "native_crash"
            reasonLowMemory,
            reasonExcessiveResource -> {
                if (importance <= importanceService) "system_kill" else null
            }
            reasonOther -> {
                val desc = description?.lowercase(Locale.US) ?: ""
                if (importance <= importanceService ||
                    desc.contains("umms") || desc.contains("lmk") || desc.contains("pressure")
                ) {
                    "system_kill"
                } else {
                    null
                }
            }
            else -> null
        }
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun exitReasonName(reason: Int): String = when (reason) {
        ApplicationExitInfo.REASON_ANR -> "ANR"
        ApplicationExitInfo.REASON_CRASH -> "CRASH"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "CRASH_NATIVE"
        ApplicationExitInfo.REASON_LOW_MEMORY -> "LOW_MEMORY"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "EXCESSIVE_RESOURCE_USAGE"
        ApplicationExitInfo.REASON_OTHER -> "OTHER_SYSTEM_KILL"
        else -> "REASON_$reason"
    }

    @RequiresApi(Build.VERSION_CODES.R)
    private fun readExitTraceSafely(info: ApplicationExitInfo): String {
        val stream: InputStream = try {
            info.traceInputStream ?: return ""
        } catch (_: Throwable) {
            return ""
        }
        return stream.use { input ->
            val buf = ByteArray(MAX_TRACE_BYTES)
            var total = 0
            while (total < MAX_TRACE_BYTES) {
                val n = input.read(buf, total, MAX_TRACE_BYTES - total)
                if (n <= 0) break
                total += n
            }
            val truncated = input.read() != -1
            val isNativeApi31 = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                info.reason == ApplicationExitInfo.REASON_CRASH_NATIVE
            decodeTraceBytes(buf, total, truncated, isNativeApi31)
        }
    }

    internal fun decodeTraceBytes(
        bytes: ByteArray,
        length: Int,
        truncated: Boolean,
        isNativeCrashApi31Plus: Boolean,
    ): String {
        if (length <= 0) return ""
        val sampleLen = minOf(length, 2048)
        val hasControlBytes = (0 until sampleLen).any { idx ->
            val b = bytes[idx].toInt() and 0xFF
            b < 0x20 && b != 0x09 && b != 0x0A && b != 0x0D
        }
        val startsWithTextTombstone = length >= 11 &&
            String(bytes, 0, minOf(length, 16), Charsets.US_ASCII).startsWith("*** *** ***")

        val isValidUtf8 = if (!hasControlBytes) {
            try {
                Charsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .decode(ByteBuffer.wrap(bytes, 0, sampleLen))
                true
            } catch (_: Throwable) {
                false
            }
        } else {
            false
        }

        val treatAsBinary = hasControlBytes || !isValidUtf8 || (isNativeCrashApi31Plus && !startsWithTextTombstone)
        return if (treatAsBinary) {
            val extracted = extractPrintableAsciiRuns(bytes, length)
            buildString {
                append("[Binary native tombstone trace (${length} bytes${if (truncated) "+" else ""}); extracted readable symbols/strings]\n\n")
                append(extracted)
            }
        } else {
            val text = String(bytes, 0, length, Charsets.UTF_8)
            if (truncated) "$text\n... [truncated at 256KB]" else text
        }
    }

    private fun extractPrintableAsciiRuns(bytes: ByteArray, length: Int): String {
        val out = StringBuilder(4096)
        val run = StringBuilder(128)
        for (i in 0 until length) {
            val b = bytes[i].toInt() and 0xFF
            if (b in 0x20..0x7E) {
                run.append(b.toChar())
            } else {
                if (run.length >= 4) {
                    out.append(run).append('\n')
                    if (out.length >= 64 * 1024) break
                }
                run.setLength(0)
            }
        }
        if (run.length >= 4 && out.length < 64 * 1024) {
            out.append(run).append('\n')
        }
        return out.toString()
    }

    private fun reportsDir(): File {
        val dir = File(appContext.filesDir, REPORTS_DIR)
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    private fun writeReportSync(
        type: String,
        timestampMs: Long,
        title: String,
        summary: String,
        stackTrace: String,
        crumbs: List<String>,
        exitInfo: JSONObject?,
        buildInfoOverride: Map<String, Any>?,
    ) {
        synchronized(ioLock) {
            val shortId = UUID.randomUUID().toString().substring(0, 6)
            val id = "${timestampMs}_${type}_$shortId"
            val json = JSONObject().apply {
                put("id", id)
                put("type", type)
                put("timestampMs", timestampMs)
                put("title", title)
                put("summary", summary)
                put("stackTrace", stackTrace)
                put("breadcrumbs", JSONArray(crumbs))
                put("buildInfo", JSONObject(buildInfoOverride ?: getBuildInfoMap()))
                if (exitInfo != null) {
                    put("exitInfo", exitInfo)
                }
            }
            val file = File(reportsDir(), "$id.json")
            file.writeText(json.toString(), Charsets.UTF_8)
            pruneOldReportsLocked()
        }
    }

    private fun pruneOldReportsLocked() {
        val files = reportsDir().listFiles { f -> f.isFile && f.name.endsWith(".json") } ?: return
        if (files.size <= MAX_REPORTS) return
        val sorted = files.sortedByDescending { f ->
            f.name.substringBefore('_').toLongOrNull() ?: f.lastModified()
        }
        for (old in sorted.drop(MAX_REPORTS)) {
            try {
                old.delete()
            } catch (_: Throwable) {}
        }
    }

    private fun listReportJsonObjects(): List<JSONObject> {
        synchronized(ioLock) {
            val files = reportsDir().listFiles { f -> f.isFile && f.name.endsWith(".json") }
                ?: return emptyList()
            val out = ArrayList<JSONObject>(files.size)
            for (f in files) {
                try {
                    out.add(JSONObject(f.readText(Charsets.UTF_8)))
                } catch (_: Throwable) {
                    // Skip corrupt report files
                }
            }
            out.sortByDescending { it.optLong("timestampMs", 0L) }
            return out
        }
    }

    fun listReportsAsMaps(includeStackTrace: Boolean = true): List<Map<String, Any?>> {
        return listReportJsonObjects().map { obj ->
            val map = jsonObjectToMap(obj) as MutableMap<String, Any?>
            if (!includeStackTrace) {
                map["stackTrace"] = ""
                map["breadcrumbs"] = emptyList<String>()
            }
            map
        }
    }

    fun getReportDetailAsMap(id: String): Map<String, Any?>? {
        val target = listReportJsonObjects().firstOrNull { it.optString("id") == id } ?: return null
        return jsonObjectToMap(target)
    }

    fun deleteReport(id: String): Boolean {
        synchronized(ioLock) {
            val files = reportsDir().listFiles { f -> f.isFile && f.name.endsWith(".json") }
                ?: return false
            var deleted = false
            for (f in files) {
                try {
                    val obj = JSONObject(f.readText(Charsets.UTF_8))
                    if (obj.optString("id") == id) {
                        deleted = f.delete() || deleted
                    }
                } catch (_: Throwable) {}
            }
            return deleted
        }
    }

    fun clearReports() {
        synchronized(ioLock) {
            val files = reportsDir().listFiles { f -> f.isFile && f.name.endsWith(".json") } ?: return
            for (f in files) {
                try {
                    f.delete()
                } catch (_: Throwable) {}
            }
        }
    }

    fun exportReportToDownloads(id: String): String {
        val target = listReportJsonObjects().firstOrNull { it.optString("id") == id }
            ?: throw IllegalArgumentException("Report not found: $id")
        val type = target.optString("type", "report")
        val ts = fileTimestamp()
        val fileName = "anylisten-$type-$ts.txt"
        return writeTextToDownloads(fileName, formatReportReadable(target))
    }

    fun exportAllReportsToDownloads(): String {
        val all = listReportJsonObjects()
        val ts = fileTimestamp()
        val fileName = "anylisten-diagnostics-all-$ts.txt"
        val body = if (all.isEmpty()) {
            "No diagnostic reports recorded.\n"
        } else {
            all.joinToString("\n============================================================\n\n") {
                formatReportReadable(it)
            }
        }
        return writeTextToDownloads(fileName, body)
    }

    private fun writeTextToDownloads(fileName: String, content: String): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = appContext.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                put(MediaStore.Downloads.MIME_TYPE, "text/plain")
                put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/AnyListen")
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Failed to create download entry")
            try {
                resolver.openOutputStream(uri)?.use { os ->
                    os.write(content.toByteArray(Charsets.UTF_8))
                    os.flush()
                } ?: throw IllegalStateException("Failed to open download output stream")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(uri, values, null, null)
                return "Download/AnyListen/$fileName"
            } catch (e: Throwable) {
                try {
                    resolver.delete(uri, null, null)
                } catch (_: Throwable) {}
                throw e
            }
        } else {
            val baseDir = appContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: appContext.filesDir
            val dir = File(baseDir, "AnyListen")
            if (!dir.exists()) dir.mkdirs()
            val outFile = File(dir, fileName)
            outFile.writeText(content, Charsets.UTF_8)
            return outFile.absolutePath
        }
    }

    private fun formatReportReadable(obj: JSONObject): String {
        val sb = StringBuilder(4096)
        val ts = obj.optLong("timestampMs", 0L)
        val isoTime = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssXXX", Locale.US).format(Date(ts))
        sb.append("=== Any Listen Mobile Diagnostic Report ===\n")
        sb.append("ID: ").append(obj.optString("id")).append('\n')
        sb.append("Type: ").append(obj.optString("type")).append('\n')
        sb.append("Time: ").append(isoTime).append('\n')
        sb.append("Title: ").append(obj.optString("title")).append('\n')
        val summary = obj.optString("summary")
        if (summary.isNotEmpty()) sb.append("Summary: ").append(summary).append('\n')

        val bi = obj.optJSONObject("buildInfo")
        if (bi != null) {
            sb.append("\n--- Build & Device ---\n")
            sb.append("App Version: v").append(bi.optString("versionName"))
                .append('+').append(bi.optInt("versionCode"))
                .append(" (").append(bi.optString("buildType")).append(")\n")
            sb.append("Git Commit: ").append(bi.optString("gitCommit")).append('\n')
            val bt = bi.optString("buildTime")
            if (bt.isNotEmpty()) sb.append("Build Time: ").append(bt).append('\n')
            val dev = bi.optString("device")
            if (dev.isNotEmpty()) sb.append("Device: ").append(dev).append('\n')
            val os = bi.optString("osVersion")
            if (os.isNotEmpty()) sb.append("OS: ").append(os).append('\n')
            val abi = bi.optString("abi")
            if (abi.isNotEmpty()) sb.append("ABI: ").append(abi).append('\n')
            val fp = bi.optString("fingerprint")
            if (fp.isNotEmpty()) sb.append("Fingerprint: ").append(fp).append('\n')
        }

        val ex = obj.optJSONObject("exitInfo")
        if (ex != null) {
            sb.append("\n--- Process Exit Info ---\n")
            sb.append("PID: ").append(ex.optInt("pid")).append('\n')
            sb.append("Reason: ").append(ex.optString("reasonName"))
                .append(" (").append(ex.optInt("reason")).append(")\n")
            sb.append("Importance: ").append(ex.optInt("importance")).append('\n')
            val pssMb = ex.optLong("pssKb", 0L) / 1024.0
            val rssMb = ex.optLong("rssKb", 0L) / 1024.0
            sb.append(String.format(Locale.US, "Memory: PSS=%.1fMB, RSS=%.1fMB\n", pssMb, rssMb))
            val desc = ex.optString("description")
            if (desc.isNotEmpty()) sb.append("Description: ").append(desc).append('\n')
        }

        val crumbs = obj.optJSONArray("breadcrumbs")
        if (crumbs != null && crumbs.length() > 0) {
            sb.append("\n--- Recent Breadcrumbs (").append(crumbs.length()).append(") ---\n")
            for (i in 0 until crumbs.length()) {
                sb.append("  ").append(crumbs.optString(i)).append('\n')
            }
        }

        val trace = obj.optString("stackTrace")
        if (trace.isNotEmpty()) {
            sb.append("\n--- Stack Trace / Dump ---\n")
            sb.append(trace).append('\n')
        }
        return sb.toString()
    }

    fun handleMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "getBuildInfo" -> {
                result.success(getBuildInfoMap())
            }
            "recordBreadcrumb" -> {
                val category = call.argument<String>("category") ?: "app"
                val message = call.argument<String>("message") ?: ""
                if (message.isNotEmpty()) {
                    recordBreadcrumb(category, message)
                }
                result.success(true)
            }
            "recordDartError" -> {
                val title = call.argument<String>("title") ?: "Dart Error"
                val summary = call.argument<String>("summary") ?: ""
                val stackTrace = call.argument<String>("stackTrace") ?: ""
                val fatal = call.argument<Boolean>("fatal") ?: false
                recordDartError(title, summary, stackTrace, fatal)
                result.success(true)
            }
            "listReports" -> {
                val includeStackTrace = call.argument<Boolean>("includeStackTrace") ?: true
                ioExecutor.execute {
                    val data = try {
                        listReportsAsMaps(includeStackTrace = includeStackTrace)
                    } catch (_: Throwable) {
                        emptyList()
                    }
                    mainHandler.post { result.success(data) }
                }
            }
            "getReportDetail" -> {
                val id = call.argument<String>("id") ?: ""
                ioExecutor.execute {
                    val data = try {
                        getReportDetailAsMap(id)
                    } catch (_: Throwable) {
                        null
                    }
                    mainHandler.post { result.success(data) }
                }
            }
            "deleteReport" -> {
                val id = call.argument<String>("id") ?: ""
                ioExecutor.execute {
                    val ok = try {
                        deleteReport(id)
                    } catch (_: Throwable) {
                        false
                    }
                    mainHandler.post { result.success(ok) }
                }
            }
            "clearReports" -> {
                ioExecutor.execute {
                    try {
                        clearReports()
                    } catch (_: Throwable) {}
                    mainHandler.post { result.success(true) }
                }
            }
            "exportReport" -> {
                val id = call.argument<String>("id") ?: ""
                ioExecutor.execute {
                    try {
                        val path = exportReportToDownloads(id)
                        mainHandler.post { result.success(path) }
                    } catch (e: Throwable) {
                        mainHandler.post {
                            result.error("EXPORT_FAILED", e.message ?: "Export failed", null)
                        }
                    }
                }
            }
            "exportAllReports" -> {
                ioExecutor.execute {
                    try {
                        val path = exportAllReportsToDownloads()
                        mainHandler.post { result.success(path) }
                    } catch (e: Throwable) {
                        mainHandler.post {
                            result.error("EXPORT_FAILED", e.message ?: "Export failed", null)
                        }
                    }
                }
            }
            else -> result.notImplemented()
        }
    }

    private fun jsonObjectToMap(obj: JSONObject): Map<String, Any?> {
        val map = LinkedHashMap<String, Any?>()
        val keys = obj.keys()
        while (keys.hasNext()) {
            val k = keys.next()
            val v = obj.opt(k)
            map[k] = when {
                v == null || v === JSONObject.NULL -> null
                v is JSONObject -> jsonObjectToMap(v)
                v is JSONArray -> jsonArrayToList(v)
                else -> v
            }
        }
        return map
    }

    private fun jsonArrayToList(arr: JSONArray): List<Any?> {
        val list = ArrayList<Any?>(arr.length())
        for (i in 0 until arr.length()) {
            val v = arr.opt(i)
            list.add(
                when {
                    v == null || v === JSONObject.NULL -> null
                    v is JSONObject -> jsonObjectToMap(v)
                    v is JSONArray -> jsonArrayToList(v)
                    else -> v
                },
            )
        }
        return list
    }

    private fun truncateUtf8(text: String): String {
        val bytes = text.toByteArray(Charsets.UTF_8)
        if (bytes.size <= MAX_TRACE_BYTES) return text
        val clipped = String(bytes, 0, MAX_TRACE_BYTES, Charsets.UTF_8)
        return "$clipped\n... [truncated]"
    }

    private fun fileTimestamp(): String {
        val fmt = SimpleDateFormat("yyyyMMdd-HHmmss", Locale.US)
        fmt.timeZone = TimeZone.getDefault()
        return fmt.format(Date())
    }
}
