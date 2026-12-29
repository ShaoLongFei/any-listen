package com.anylisten.any_listen_mobile

import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Lightweight foreground-only ANR Watchdog.
 *
 * Posts a ping runnable to the main looper every [TICK_INTERVAL_MS]. If the main thread fails to
 * respond for >= [STALL_THRESHOLD_MS] while the app is in the foreground and no debugger is
 * attached, captures a full thread dump once per stall episode.
 */
class AnrWatchdog(
    private val isForeground: () -> Boolean,
    private val onAnrDetected: (stallMs: Long, threadDump: String) -> Unit,
) {
    companion object {
        private const val TICK_INTERVAL_MS = 2_000L
        private const val STALL_THRESHOLD_MS = 4_000L
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val started = AtomicBoolean(false)
    private val tickCounter = AtomicInteger(0)

    @Volatile
    private var pendingStartUptimeMs: Long = 0L

    @Volatile
    private var reportedForCurrentStall: Boolean = false

    private val tickerRunnable = Runnable {
        tickCounter.incrementAndGet()
        pendingStartUptimeMs = 0L
        reportedForCurrentStall = false
    }

    fun start() {
        if (!started.compareAndSet(false, true)) return
        val thread = Thread({ watchLoop() }, "AnyListen-ANR-Watchdog")
        thread.isDaemon = true
        thread.start()
    }

    fun onForegroundResumed() {
        pendingStartUptimeMs = 0L
        reportedForCurrentStall = false
    }

    private fun watchLoop() {
        while (true) {
            try {
                Thread.sleep(TICK_INTERVAL_MS)
            } catch (_: InterruptedException) {
                return
            }

            if (!isForeground() || Debug.isDebuggerConnected()) {
                pendingStartUptimeMs = 0L
                reportedForCurrentStall = false
                continue
            }

            val now = SystemClock.uptimeMillis()
            val pendingStart = pendingStartUptimeMs
            if (pendingStart == 0L) {
                pendingStartUptimeMs = now
                mainHandler.post(tickerRunnable)
                continue
            }

            val elapsed = now - pendingStart
            if (elapsed >= STALL_THRESHOLD_MS && !reportedForCurrentStall) {
                reportedForCurrentStall = true
                try {
                    val dump = captureAllThreadStacks(elapsed)
                    onAnrDetected(elapsed, dump)
                } catch (_: Throwable) {}
            }
        }
    }

    private fun captureAllThreadStacks(stallMs: Long): String {
        val sb = StringBuilder(8192)
        sb.append("Main thread stalled for ").append(stallMs).append("ms\n\n")

        val allTraces = Thread.getAllStackTraces()
        val mainThread = Looper.getMainLooper().thread

        fun appendThread(t: Thread, frames: Array<StackTraceElement>) {
            sb.append('"').append(t.name).append('"')
                .append(" prio=").append(t.priority)
                .append(" tid=").append(t.id)
                .append(' ').append(t.state)
                .append('\n')
            for (frame in frames) {
                sb.append("  at ").append(frame.toString()).append('\n')
            }
            sb.append('\n')
        }

        allTraces[mainThread]?.let { appendThread(mainThread, it) }
        val sortedOthers = allTraces.entries
            .filter { it.key !== mainThread }
            .sortedBy { it.key.name }
        for ((t, frames) in sortedOthers) {
            appendThread(t, frames)
        }
        return sb.toString()
    }
}
