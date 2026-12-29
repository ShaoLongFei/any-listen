package com.anylisten.any_listen_mobile

import android.os.Debug
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Lightweight foreground-only ANR Watchdog.
 *
 * Posts a ping runnable to the main looper every [TICK_INTERVAL_MS]. If the main thread fails to
 * respond across >= 2 consecutive non-frozen ticks (>= [STALL_THRESHOLD_MS]) while the app is in
 * the foreground and no debugger is attached, captures a full thread dump once per stall episode.
 */
class AnrWatchdog(
    private val isForeground: () -> Boolean,
    private val onAnrDetected: (stallMs: Long, threadDump: String) -> Unit,
) {
    enum class TickAction {
        RESET_AFTER_FREEZE,
        WAIT,
        REPORT_ANR,
    }

    data class TickDecision(
        val action: TickAction,
        val nextMissedTicks: Int,
        val stallMs: Long,
    )

    companion object {
        internal const val TICK_INTERVAL_MS = 2_000L
        internal const val STALL_THRESHOLD_MS = 4_000L
        internal const val FREEZE_JUMP_THRESHOLD_MS = TICK_INTERVAL_MS * 2
        internal const val REQUIRED_MISSED_TICKS = 2

        internal fun evaluateTick(
            sleepDeltaMs: Long,
            pendingStartUptimeMs: Long,
            nowUptimeMs: Long,
            missedTicks: Int,
            alreadyReported: Boolean,
        ): TickDecision {
            // If OS suspension / HyperOS cgroup freezer paused this thread significantly longer
            // than the sleep interval, reset state and give the main thread a fresh window.
            if (sleepDeltaMs > FREEZE_JUMP_THRESHOLD_MS) {
                return TickDecision(
                    action = TickAction.RESET_AFTER_FREEZE,
                    nextMissedTicks = 0,
                    stallMs = 0L,
                )
            }
            val elapsed = (nowUptimeMs - pendingStartUptimeMs).coerceAtLeast(0L)
            val nextMissed = missedTicks + 1
            return if (nextMissed >= REQUIRED_MISSED_TICKS &&
                elapsed >= STALL_THRESHOLD_MS &&
                !alreadyReported
            ) {
                TickDecision(
                    action = TickAction.REPORT_ANR,
                    nextMissedTicks = nextMissed,
                    stallMs = elapsed,
                )
            } else {
                TickDecision(
                    action = TickAction.WAIT,
                    nextMissedTicks = nextMissed,
                    stallMs = elapsed,
                )
            }
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val started = AtomicBoolean(false)

    @Volatile
    private var pendingStartUptimeMs: Long = 0L

    @Volatile
    private var missedTicks: Int = 0

    @Volatile
    private var reportedForCurrentStall: Boolean = false

    private val tickerRunnable = Runnable {
        pendingStartUptimeMs = 0L
        missedTicks = 0
        reportedForCurrentStall = false
    }

    fun start() {
        if (!started.compareAndSet(false, true)) return
        val thread = Thread({ watchLoop() }, "AnyListen-ANR-Watchdog")
        thread.isDaemon = true
        thread.start()
    }

    fun onForegroundResumed() {
        mainHandler.removeCallbacks(tickerRunnable)
        pendingStartUptimeMs = 0L
        missedTicks = 0
        reportedForCurrentStall = false
    }

    private fun watchLoop() {
        while (true) {
            val beforeSleep = SystemClock.uptimeMillis()
            try {
                Thread.sleep(TICK_INTERVAL_MS)
            } catch (_: InterruptedException) {
                return
            }
            val wakeNow = SystemClock.uptimeMillis()
            val sleepDelta = wakeNow - beforeSleep

            if (!isForeground() || Debug.isDebuggerConnected()) {
                mainHandler.removeCallbacks(tickerRunnable)
                pendingStartUptimeMs = 0L
                missedTicks = 0
                reportedForCurrentStall = false
                continue
            }

            val pendingStart = pendingStartUptimeMs
            if (pendingStart == 0L) {
                pendingStartUptimeMs = wakeNow
                missedTicks = 0
                mainHandler.post(tickerRunnable)
                continue
            }

            val decision = evaluateTick(
                sleepDeltaMs = sleepDelta,
                pendingStartUptimeMs = pendingStart,
                nowUptimeMs = wakeNow,
                missedTicks = missedTicks,
                alreadyReported = reportedForCurrentStall,
            )
            missedTicks = decision.nextMissedTicks

            when (decision.action) {
                TickAction.RESET_AFTER_FREEZE -> {
                    mainHandler.removeCallbacks(tickerRunnable)
                    pendingStartUptimeMs = 0L
                    reportedForCurrentStall = false
                }
                TickAction.REPORT_ANR -> {
                    reportedForCurrentStall = true
                    try {
                        val dump = captureAllThreadStacks(decision.stallMs)
                        onAnrDetected(decision.stallMs, dump)
                    } catch (_: Throwable) {}
                }
                TickAction.WAIT -> Unit
            }
        }
    }

    private fun captureAllThreadStacks(stallMs: Long): String {
        val sb = StringBuilder(8192)
        sb.append("Main thread stalled for ").append(stallMs).append("ms\n\n")

        val allTraces = Thread.getAllStackTraces()
        val mainThread = Looper.getMainLooper().thread

        fun appendThread(t: Thread, frames: Array<StackTraceElement>) {
            @Suppress("DEPRECATION")
            val tid = t.id
            sb.append('"').append(t.name).append('"')
                .append(" prio=").append(t.priority)
                .append(" tid=").append(tid)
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
