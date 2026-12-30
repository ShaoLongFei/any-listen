package com.anylisten.any_listen_mobile

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.StatFs
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.io.File

/**
 * Android `dataSync` foreground service displaying determinate offline download progress
 * with tap-to-open and "暂停全部" actions. All foreground/notification calls fail safely
 * when `POST_NOTIFICATIONS` is denied or OS background restrictions apply.
 */
class DownloadForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "com.anylisten.android.downloads"
        const val CHANNEL_NAME = "离线下载进度"
        const val NOTIFICATION_ID = 10431

        private const val ACTION_START_OR_UPDATE =
            "com.anylisten.android.download_fg.START_OR_UPDATE"
        private const val ACTION_STOP = "com.anylisten.android.download_fg.STOP"
        private const val ACTION_PAUSE_ALL = "com.anylisten.android.download_fg.PAUSE_ALL"

        private const val EXTRA_ACTIVE_COUNT = "activeCount"
        private const val EXTRA_COMPLETED_COUNT = "completedCount"
        private const val EXTRA_TOTAL_COUNT = "totalCount"
        private const val EXTRA_PERCENT = "percent"
        private const val EXTRA_CURRENT_TITLE = "currentTitle"

        private const val REQ_OPEN_APP = 10432
        private const val REQ_PAUSE_ALL = 10433

        @Volatile
        private var pauseAllListener: (() -> Unit)? = null

        @Volatile
        private var isServiceForeground = false

        @Volatile
        private var fgsStartDeniedForBatch = false

        fun setPauseAllListener(listener: (() -> Unit)?) {
            pauseAllListener = listener
        }

        fun clearPauseAllListener(listener: () -> Unit) {
            if (pauseAllListener === listener) {
                pauseAllListener = null
            }
        }

        fun startOrUpdate(
            context: Context,
            activeCount: Int,
            completedCount: Int,
            totalCount: Int,
            percent: Int,
            currentTitle: String,
        ) {
            val appContext = context.applicationContext
            if (activeCount <= 0) {
                stop(appContext)
                return
            }

            val safeCompleted = completedCount.coerceAtLeast(0)
            val safeTotal = totalCount.coerceAtLeast(1)
            val safePercent = percent.coerceIn(0, 100)

            // Once foregrounded, update notification directly instead of calling
            // startForegroundService on every 250ms progress tick.
            if (isServiceForeground) {
                ensureNotificationChannel(appContext)
                val notification = buildNotification(
                    context = appContext,
                    completedCount = safeCompleted,
                    totalCount = safeTotal,
                    percent = safePercent,
                    currentTitle = currentTitle,
                )
                try {
                    NotificationManagerCompat.from(appContext).notify(NOTIFICATION_ID, notification)
                } catch (_: SecurityException) {
                    // Notification permission revoked mid-download; continue without crashing.
                } catch (_: Throwable) {
                    // Ignore transient notification manager failures.
                }
                return
            }

            // Avoid spamming startForegroundService on every tick once denied for this batch.
            if (fgsStartDeniedForBatch) {
                return
            }

            val intent = Intent(appContext, DownloadForegroundService::class.java).apply {
                action = ACTION_START_OR_UPDATE
                putExtra(EXTRA_ACTIVE_COUNT, activeCount)
                putExtra(EXTRA_COMPLETED_COUNT, safeCompleted)
                putExtra(EXTRA_TOTAL_COUNT, safeTotal)
                putExtra(EXTRA_PERCENT, safePercent)
                putExtra(EXTRA_CURRENT_TITLE, currentTitle)
            }

            try {
                ContextCompat.startForegroundService(appContext, intent)
            } catch (_: SecurityException) {
                fgsStartDeniedForBatch = true
                // Gracefully degrade when notification/FGS permission is denied.
            } catch (_: IllegalStateException) {
                fgsStartDeniedForBatch = true
                // Gracefully degrade on Android 12+ ForegroundServiceStartNotAllowedException.
            } catch (_: Throwable) {
                // Never crash the app due to OEM background restrictions.
            }
        }

        fun stop(context: Context) {
            val appContext = context.applicationContext
            try {
                appContext.stopService(Intent(appContext, DownloadForegroundService::class.java))
            } catch (_: Throwable) {
                // Ignore if service was never started or already torn down.
            }
            isServiceForeground = false
            fgsStartDeniedForBatch = false
            try {
                NotificationManagerCompat.from(appContext).cancel(NOTIFICATION_ID)
            } catch (_: Throwable) {
                // Ignore notification cleanup errors.
            }
        }

        private fun ensureNotificationChannel(context: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            try {
                val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                    ?: return
                val existing = manager.getNotificationChannel(CHANNEL_ID)
                if (existing != null) return
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    CHANNEL_NAME,
                    NotificationManager.IMPORTANCE_LOW,
                ).apply {
                    setShowBadge(false)
                    setSound(null, null)
                    enableVibration(false)
                    enableLights(false)
                    description = "显示离线歌曲与歌单下载进度"
                }
                manager.createNotificationChannel(channel)
            } catch (_: Throwable) {
                // Never crash on restricted OEM notification services.
            }
        }

        private fun buildNotification(
            context: Context,
            completedCount: Int,
            totalCount: Int,
            percent: Int,
            currentTitle: String,
        ): Notification {
            val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

            val openAppIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val openAppPendingIntent = PendingIntent.getActivity(
                context,
                REQ_OPEN_APP,
                openAppIntent,
                pendingFlags,
            )

            val pauseAllIntent = Intent(context, DownloadForegroundService::class.java).apply {
                action = ACTION_PAUSE_ALL
            }
            val pauseAllPendingIntent = PendingIntent.getService(
                context,
                REQ_PAUSE_ALL,
                pauseAllIntent,
                pendingFlags,
            )

            val title = "正在下载 $completedCount/$totalCount 首 · $percent%"
            val text = currentTitle.trim().ifEmpty { "离线下载中..." }

            return NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle(title)
                .setContentText(text)
                .setProgress(100, percent, false)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setContentIntent(openAppPendingIntent)
                .addAction(android.R.drawable.ic_media_pause, "暂停全部", pauseAllPendingIntent)
                .build()
        }

        fun getFreeDiskBytes(rawPath: String?): Long? {
            if (rawPath.isNullOrBlank()) return null
            return try {
                var target = File(rawPath)
                while (!target.exists() && target.parentFile != null) {
                    target = target.parentFile!!
                }
                if (!target.exists()) return null
                StatFs(target.absolutePath).availableBytes
            } catch (_: Throwable) {
                null
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent == null) {
            stopForegroundAndSelf()
            return START_NOT_STICKY
        }

        when (intent.action) {
            ACTION_STOP -> {
                fgsStartDeniedForBatch = false
                stopForegroundAndSelf()
            }
            ACTION_PAUSE_ALL -> {
                val listener = pauseAllListener
                fgsStartDeniedForBatch = false
                stopForegroundAndSelf()
                try {
                    listener?.invoke()
                } catch (_: Throwable) {
                    // Ignore listener dispatch failures.
                }
            }
            ACTION_START_OR_UPDATE -> {
                val activeCount = intent.getIntExtra(EXTRA_ACTIVE_COUNT, 0)
                if (activeCount <= 0) {
                    fgsStartDeniedForBatch = false
                    stopForegroundAndSelf()
                    return START_NOT_STICKY
                }
                val completedCount = intent.getIntExtra(EXTRA_COMPLETED_COUNT, 0).coerceAtLeast(0)
                val totalCount = intent.getIntExtra(EXTRA_TOTAL_COUNT, activeCount).coerceAtLeast(1)
                val percent = intent.getIntExtra(EXTRA_PERCENT, 0).coerceIn(0, 100)
                val currentTitle = intent.getStringExtra(EXTRA_CURRENT_TITLE).orEmpty()

                ensureNotificationChannel(this)
                val notification = buildNotification(
                    context = this,
                    completedCount = completedCount,
                    totalCount = totalCount,
                    percent = percent,
                    currentTitle = currentTitle,
                )

                if (!isServiceForeground) {
                    if (!startForegroundSafely(notification)) {
                        stopForegroundAndSelf(startId)
                    }
                } else {
                    try {
                        NotificationManagerCompat.from(this).notify(NOTIFICATION_ID, notification)
                    } catch (_: SecurityException) {
                        // Notification permission revoked mid-download; continue without crashing.
                    } catch (_: Throwable) {
                        // Ignore transient notification manager failures.
                    }
                }
            }
            else -> {
                stopForegroundAndSelf()
            }
        }

        return START_NOT_STICKY
    }

    override fun onDestroy() {
        stopForegroundSafely()
        super.onDestroy()
    }

    private fun startForegroundSafely(notification: Notification): Boolean {
        val fgsType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        } else {
            0
        }
        return try {
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType)
            isServiceForeground = true
            fgsStartDeniedForBatch = false
            true
        } catch (_: SecurityException) {
            isServiceForeground = false
            fgsStartDeniedForBatch = true
            false
        } catch (_: IllegalStateException) {
            isServiceForeground = false
            fgsStartDeniedForBatch = true
            false
        } catch (_: Throwable) {
            isServiceForeground = false
            false
        }
    }

    private fun stopForegroundSafely() {
        isServiceForeground = false
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
            // Ignore if already detached from foreground.
        }
    }

    private fun stopForegroundAndSelf(startId: Int? = null) {
        stopForegroundSafely()
        try {
            NotificationManagerCompat.from(this).cancel(NOTIFICATION_ID)
        } catch (_: Throwable) {
            // Ignore notification cleanup errors.
        }
        try {
            if (startId != null) {
                stopSelf(startId)
            } else {
                stopSelf()
            }
        } catch (_: Throwable) {
            // Ignore teardown errors.
        }
    }
}
