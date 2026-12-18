package com.anylisten.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import androidx.media.session.MediaButtonReceiver
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URL
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipInputStream

class AnyListenNodeService : Service() {

    companion object {
        private const val TAG = "AnyListenService"
        private const val CHANNEL_ID = "any_listen_playback"
        private const val NOTIFICATION_ID = 1001
        private const val PREFERRED_PORT = 19520

        const val ACTION_PLAY = "com.anylisten.android.ACTION_PLAY"
        const val ACTION_PAUSE = "com.anylisten.android.ACTION_PAUSE"
        const val ACTION_TOGGLE = "com.anylisten.android.ACTION_TOGGLE"
        const val ACTION_NEXT = "com.anylisten.android.ACTION_NEXT"
        const val ACTION_PREV = "com.anylisten.android.ACTION_PREV"

        private val nodeStarted = AtomicBoolean(false)
        @Volatile
        var serverUrl: String? = null
            private set

        @Volatile
        var startupError: String? = null
            private set

        @Volatile
        private var instance: AnyListenNodeService? = null

        @Volatile
        var mediaActionListener: ((String) -> Unit)? = null

        private val readyListeners = CopyOnWriteArrayList<(String?, String?) -> Unit>()
        private val mainHandler = Handler(Looper.getMainLooper())

        fun addReadyListener(listener: (String?, String?) -> Unit) {
            val currentUrl = serverUrl
            val currentErr = startupError
            if (currentUrl != null || currentErr != null) {
                mainHandler.post { listener(currentUrl, currentErr) }
                return
            }
            readyListeners.add(listener)
        }

        fun removeReadyListener(listener: (String?, String?) -> Unit) {
            readyListeners.remove(listener)
        }

        private fun notifyReady(url: String?, error: String?) {
            val listeners = readyListeners.toList()
            readyListeners.clear()
            mainHandler.post {
                for (l in listeners) {
                    l(url, error)
                }
            }
        }

        fun updateMediaState(
            title: String,
            artist: String,
            album: String,
            artworkUrl: String,
            isPlaying: Boolean
        ) {
            instance?.onMediaStateChanged(title, artist, album, artworkUrl, isPlaying)
        }
    }

    private lateinit var mediaSession: MediaSessionCompat
    private var wakeLock: PowerManager.WakeLock? = null
    private val artworkExecutor = Executors.newSingleThreadExecutor()

    private var currentTitle: String = ""
    private var currentArtist: String = ""
    private var currentAlbum: String = ""
    private var currentArtworkUrl: String = ""
    private var currentArtworkBitmap: Bitmap? = null
    private var currentIsPlaying: Boolean = false

    override fun onCreate() {
        super.onCreate()
        instance = this
        createNotificationChannel()
        initMediaSession()
        startForegroundCompat(buildNotification())
        ensureNodeStarted()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent != null) {
            MediaButtonReceiver.handleIntent(mediaSession, intent)
            when (intent.action) {
                ACTION_PLAY -> dispatchMediaAction("play")
                ACTION_PAUSE -> dispatchMediaAction("pause")
                ACTION_TOGGLE -> dispatchMediaAction(if (currentIsPlaying) "pause" else "play")
                ACTION_NEXT -> dispatchMediaAction("nexttrack")
                ACTION_PREV -> dispatchMediaAction("previoustrack")
            }
        }
        ensureNodeStarted()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onDestroy() {
        releaseWakeLock()
        artworkExecutor.shutdownNow()
        if (::mediaSession.isInitialized) {
            mediaSession.isActive = false
            mediaSession.release()
        }
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
    }

    private fun startForegroundCompat(notification: Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notif_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.notif_channel_desc)
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.createNotificationChannel(channel)
        }
    }

    private fun initMediaSession() {
        mediaSession = MediaSessionCompat(this, "AnyListenMediaSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() = dispatchMediaAction("play")
                override fun onPause() = dispatchMediaAction("pause")
                override fun onSkipToNext() = dispatchMediaAction("nexttrack")
                override fun onSkipToPrevious() = dispatchMediaAction("previoustrack")
                override fun onStop() = dispatchMediaAction("pause")
            })
            setPlaybackState(
                PlaybackStateCompat.Builder()
                    .setActions(
                        PlaybackStateCompat.ACTION_PLAY or
                            PlaybackStateCompat.ACTION_PAUSE or
                            PlaybackStateCompat.ACTION_PLAY_PAUSE or
                            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                    )
                    .setState(PlaybackStateCompat.STATE_NONE, 0L, 1f)
                    .build()
            )
            isActive = true
        }
    }

    private fun dispatchMediaAction(action: String) {
        mainHandler.post {
            mediaActionListener?.invoke(action)
        }
    }

    private fun onMediaStateChanged(
        title: String,
        artist: String,
        album: String,
        artworkUrl: String,
        isPlaying: Boolean
    ) {
        val artworkChanged = artworkUrl.isNotBlank() && artworkUrl != currentArtworkUrl
        currentTitle = title
        currentArtist = artist
        currentAlbum = album
        currentIsPlaying = isPlaying

        if (isPlaying) acquireWakeLock() else releaseWakeLock()

        if (artworkUrl.isBlank()) {
            currentArtworkUrl = ""
            currentArtworkBitmap = null
        } else if (artworkChanged) {
            currentArtworkUrl = artworkUrl
            fetchArtworkAsync(artworkUrl)
        }

        updateMediaSessionAndNotification()
    }

    private fun fetchArtworkAsync(urlStr: String) {
        artworkExecutor.execute {
            try {
                val resolved = if (urlStr.startsWith("/") && serverUrl != null) {
                    "${serverUrl!!.trimEnd('/')}$urlStr"
                } else {
                    urlStr
                }
                val conn = (URL(resolved).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 5000
                    readTimeout = 5000
                    instanceFollowRedirects = true
                }
                val bmp = conn.inputStream.use { BitmapFactory.decodeStream(it) }
                conn.disconnect()
                if (bmp != null && urlStr == currentArtworkUrl) {
                    currentArtworkBitmap = bmp
                    mainHandler.post { updateMediaSessionAndNotification() }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed to load artwork: $urlStr", e)
            }
        }
    }

    private fun updateMediaSessionAndNotification() {
        val stateCode = if (currentIsPlaying) {
            PlaybackStateCompat.STATE_PLAYING
        } else if (currentTitle.isNotBlank()) {
            PlaybackStateCompat.STATE_PAUSED
        } else {
            PlaybackStateCompat.STATE_NONE
        }

        mediaSession.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or
                        PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                )
                .setState(stateCode, PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, if (currentIsPlaying) 1f else 0f)
                .build()
        )

        val metaBuilder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle.ifBlank { getString(R.string.app_name) })
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist.ifBlank { getString(R.string.notif_idle_text) })
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, currentAlbum)
        currentArtworkBitmap?.let {
            metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it)
        }
        mediaSession.setMetadata(metaBuilder.build())

        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, buildNotification())
    }

    private fun buildServicePendingIntent(action: String, requestCode: Int): PendingIntent {
        val intent = Intent(this, AnyListenNodeService::class.java).apply { this.action = action }
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildNotification(): Notification {
        val openAppIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPendingIntent = PendingIntent.getActivity(
            this,
            0,
            openAppIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val title = currentTitle.ifBlank { getString(R.string.notif_idle_title) }
        val subtitle = currentArtist.ifBlank { getString(R.string.notif_idle_text) }
        val toggleIcon = if (currentIsPlaying) R.drawable.ic_pause else R.drawable.ic_play
        val toggleLabel = if (currentIsPlaying) "暂停" else "播放"

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_music_note)
            .setContentTitle(title)
            .setContentText(subtitle)
            .setContentIntent(contentPendingIntent)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .addAction(R.drawable.ic_prev, "上一曲", buildServicePendingIntent(ACTION_PREV, 1))
            .addAction(toggleIcon, toggleLabel, buildServicePendingIntent(ACTION_TOGGLE, 2))
            .addAction(R.drawable.ic_next, "下一曲", buildServicePendingIntent(ACTION_NEXT, 3))
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )

        currentArtworkBitmap?.let { builder.setLargeIcon(it) }
        return builder.build()
    }

    private fun acquireWakeLock() {
        if (wakeLock == null) {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AnyListen::PlaybackWakeLock").apply {
                setReferenceCounted(false)
            }
        }
        if (wakeLock?.isHeld == false) {
            wakeLock?.acquire()
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to release wakelock", e)
        }
    }

    private fun ensureNodeStarted() {
        if (!nodeStarted.compareAndSet(false, true)) return

        Thread({
            try {
                val projectDir = extractNodeProjectIfNeeded()
                val port = selectLocalPort()
                val dataDir = File(filesDir, "data").apply { mkdirs() }
                val logDir = File(dataDir, "logs").apply { mkdirs() }
                val entryScript = File(projectDir, "index.cjs")
                val nativeSqlite = File(applicationInfo.nativeLibraryDir, "libbetter_sqlite3.so")

                Log.i(TAG, "Launching local Node backend on 127.0.0.1:$port (sqlite=${nativeSqlite.absolutePath}, exists=${nativeSqlite.exists()})")

                val nodeThread = Thread({
                    try {
                        val envPairs = listOf(
                            "NODE_ENV" to "production",
                            "PORT" to port.toString(),
                            "BIND_IP" to "127.0.0.1",
                            "DATA_PATH" to dataDir.absolutePath,
                            "LOG_PATH" to logDir.absolutePath,
                            "ANY_LISTEN_NATIVE_BINDING" to nativeSqlite.absolutePath,
                            "HOME" to filesDir.absolutePath,
                            "TMPDIR" to cacheDir.absolutePath
                        )
                        NodeBridge.startNodeWithArguments(
                            arrayOf("node", entryScript.absolutePath),
                            envPairs.map { it.first }.toTypedArray(),
                            envPairs.map { it.second }.toTypedArray()
                        )
                    } catch (t: Throwable) {
                        Log.e(TAG, "Node runtime crashed", t)
                        startupError = t.message ?: "Node runtime crashed"
                        notifyReady(null, startupError)
                    }
                }, "AnyListenNodeMain")
                nodeThread.isDaemon = false
                nodeThread.start()

                val baseUrl = "http://127.0.0.1:$port"
                if (waitForServerReady(baseUrl, timeoutMs = 30_000L)) {
                    serverUrl = baseUrl
                    Log.i(TAG, "Local Node backend ready at $baseUrl")
                    mainHandler.post {
                        WebViewHolder.ensureCreated(applicationContext)
                        WebViewHolder.loadUrlIfNeeded(baseUrl)
                    }
                    notifyReady(baseUrl, null)
                } else {
                    startupError = "本地音乐引擎启动超时，请重试"
                    Log.e(TAG, startupError!!)
                    notifyReady(null, startupError)
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Failed to initialize local Node backend", t)
                startupError = t.message ?: "初始化失败"
                notifyReady(null, startupError)
            }
        }, "AnyListenNodeBootstrap").start()
    }

    private fun extractNodeProjectIfNeeded(): File {
        val targetDir = File(filesDir, "nodejs-project")
        val versionFile = File(targetDir, ".version")
        val assetVersion = assets.open("nodejs-project.version").bufferedReader().use { it.readText().trim() }

        if (versionFile.exists() && versionFile.readText().trim() == assetVersion && File(targetDir, "index.cjs").exists()) {
            Log.i(TAG, "Node project assets up to date ($assetVersion)")
            return targetDir
        }

        Log.i(TAG, "Extracting nodejs-project.zip ($assetVersion)...")
        if (targetDir.exists()) {
            targetDir.deleteRecursively()
        }
        targetDir.mkdirs()

        val canonicalTarget = targetDir.canonicalPath
        assets.open("nodejs-project.zip").use { rawIn ->
            ZipInputStream(rawIn).use { zis ->
                val buf = ByteArray(16 * 1024)
                var entry = zis.nextEntry
                while (entry != null) {
                    val outFile = File(targetDir, entry.name)
                    if (!outFile.canonicalPath.startsWith(canonicalTarget)) {
                        throw SecurityException("Invalid zip entry: ${entry.name}")
                    }
                    if (entry.isDirectory) {
                        outFile.mkdirs()
                    } else {
                        outFile.parentFile?.mkdirs()
                        FileOutputStream(outFile).use { fos ->
                            while (true) {
                                val read = zis.read(buf)
                                if (read <= 0) break
                                fos.write(buf, 0, read)
                            }
                        }
                    }
                    zis.closeEntry()
                    entry = zis.nextEntry
                }
            }
        }
        versionFile.writeText(assetVersion)
        Log.i(TAG, "Extracted nodejs-project.zip cleanly")
        return targetDir
    }

    private fun selectLocalPort(): Int {
        return try {
            ServerSocket(PREFERRED_PORT, 1, InetAddress.getByName("127.0.0.1")).use { PREFERRED_PORT }
        } catch (_: Exception) {
            ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { it.localPort }
        }
    }

    private fun waitForServerReady(baseUrl: String, timeoutMs: Long): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            try {
                val conn = (URL(baseUrl).openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 200
                    readTimeout = 400
                }
                val code = conn.responseCode
                conn.disconnect()
                if (code in 200..399) return true
            } catch (_: Exception) {
                // Server not listening yet
            }
            Thread.sleep(40L)
        }
        return false
    }
}
