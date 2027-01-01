package app.koda.mobile

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.util.UnstableApi
import com.ryanheise.audioservice.AudioServiceActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

/**
 * Process-scoped holder so background audio playback through [JamesDspExoPlayer] survives
 * Activity recreation / screen-off seamlessly under AudioService.
 */
@UnstableApi
object JamesDspPlayerHolder {
    @Volatile
    private var instance: JamesDspExoPlayer? = null

    fun getOrCreate(context: Context): JamesDspExoPlayer {
        return instance ?: synchronized(this) {
            instance ?: JamesDspExoPlayer(context.applicationContext).also { instance = it }
        }
    }
}

@UnstableApi
class MainActivity : AudioServiceActivity() {
    companion object {
        private const val JDSP_PLAYER_CHANNEL = "app.koda.android/jdsp_player"
        private const val JDSP_PLAYER_EVENTS = "app.koda.android/jdsp_player_events"
        private const val DIAGNOSTICS_CHANNEL = "app.koda.android/diagnostics"
        private const val KEEPALIVE_CHANNEL = "app.koda.android/keepalive"
        private const val NETWORK_CHANNEL = "app.koda.android/network"
        private const val NETWORK_EVENTS = "app.koda.android/network_events"
        private const val DOWNLOAD_FG_CHANNEL = "app.koda.android/download_fg"
        private const val APP_UPDATER_CHANNEL = "app.koda.android/app_updater"
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var networkEventSink: EventChannel.EventSink? = null
    private var downloadFgChannel: MethodChannel? = null
    private var downloadPauseAllListener: (() -> Unit)? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        BackgroundKeepAliveManager.attachActivity(this)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        @Suppress("DEPRECATION")
        window.statusBarColor = Color.TRANSPARENT
        @Suppress("DEPRECATION")
        window.navigationBarColor = Color.TRANSPARENT

        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val player = JamesDspPlayerHolder.getOrCreate(applicationContext)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, JDSP_PLAYER_CHANNEL)
            .setMethodCallHandler { call, result ->
                player.handleMethodCall(call, result)
            }

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, JDSP_PLAYER_EVENTS)
            .setStreamHandler(object : EventChannel.StreamHandler {
                private var boundSink: EventChannel.EventSink? = null

                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    boundSink = events
                    player.attachEventSink(events)
                }

                override fun onCancel(arguments: Any?) {
                    player.detachEventSink(boundSink)
                    boundSink = null
                }
            })

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, DIAGNOSTICS_CHANNEL)
            .setMethodCallHandler { call, result ->
                CrashDiagnosticsManager.handleMethodCall(call, result)
            }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, KEEPALIVE_CHANNEL)
            .setMethodCallHandler { call, result ->
                BackgroundKeepAliveManager.handleMethodCall(applicationContext, call, result)
            }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, APP_UPDATER_CHANNEL)
            .setMethodCallHandler { call, result ->
                AppUpdateInstaller.handleMethodCall(applicationContext, call, result)
            }

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, NETWORK_CHANNEL)
            .setMethodCallHandler { call, result ->
                NetworkMonitorManager.handleMethodCall(applicationContext, call, result)
            }

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, NETWORK_EVENTS)
            .setStreamHandler(object : EventChannel.StreamHandler {
                private var boundSink: EventChannel.EventSink? = null

                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    boundSink = events
                    networkEventSink = events
                    NetworkMonitorManager.attachEventSink(applicationContext, events)
                }

                override fun onCancel(arguments: Any?) {
                    NetworkMonitorManager.detachEventSink(applicationContext, boundSink)
                    if (networkEventSink === boundSink) {
                        networkEventSink = null
                    }
                    boundSink = null
                }
            })

        val fgChannel = MethodChannel(flutterEngine.dartExecutor.binaryMessenger, DOWNLOAD_FG_CHANNEL)
        downloadFgChannel = fgChannel
        val pauseListener: () -> Unit = {
            mainHandler.post {
                try {
                    if (downloadFgChannel === fgChannel) {
                        fgChannel.invokeMethod("onPauseAllRequested", null)
                    }
                } catch (_: Throwable) {
                    // Ignore if Flutter engine tore down mid-dispatch.
                }
            }
        }
        downloadPauseAllListener = pauseListener
        DownloadForegroundService.setPauseAllListener(pauseListener)

        fgChannel.setMethodCallHandler { call, result ->
            when (call.method) {
                "startOrUpdate" -> {
                    val activeCount = (call.argument<Number>("activeCount") ?: 0).toInt()
                    val completedCount = (call.argument<Number>("completedCount") ?: 0).toInt()
                    val totalCount = (call.argument<Number>("totalCount") ?: 0).toInt()
                    val percent = (call.argument<Number>("percent") ?: 0).toInt()
                    val currentTitle = call.argument<String>("currentTitle").orEmpty()
                    DownloadForegroundService.startOrUpdate(
                        context = applicationContext,
                        activeCount = activeCount,
                        completedCount = completedCount,
                        totalCount = totalCount,
                        percent = percent,
                        currentTitle = currentTitle,
                    )
                    result.success(null)
                }
                "stop" -> {
                    DownloadForegroundService.stop(applicationContext)
                    result.success(null)
                }
                "getFreeDiskBytes" -> {
                    val path = call.argument<String>("path")
                    result.success(DownloadForegroundService.getFreeDiskBytes(path))
                }
                else -> result.notImplemented()
            }
        }
    }

    override fun onDestroy() {
        downloadPauseAllListener?.let { DownloadForegroundService.clearPauseAllListener(it) }
        downloadPauseAllListener = null
        downloadFgChannel?.setMethodCallHandler(null)
        downloadFgChannel = null
        // Keep NetworkMonitorManager attached while AudioService keeps the shared FlutterEngine
        // alive in the background; EventChannel.StreamHandler.onCancel cleans it up on engine teardown.
        BackgroundKeepAliveManager.detachActivity(this)
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        if (BackgroundKeepAliveManager.onRequestPermissionsResult(this, requestCode, grantResults)) {
            return
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (BackgroundKeepAliveManager.onActivityResult(this, requestCode)) {
            return
        }
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
    }
}
