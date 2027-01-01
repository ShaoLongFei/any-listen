package app.koda.mobile

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File

/**
 * Dedicated Android Media3 ExoPlayer wired with [JamesDspAudioProcessor] so every decoded
 * stereo PCM frame passes directly through the native `libjamesdsp` C engine.
 */
@UnstableApi
class JamesDspExoPlayer(private val context: Context) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val processor = JamesDspAudioProcessor()
    private val player: ExoPlayer

    private var eventSink: EventChannel.EventSink? = null
    private var currentSpeed: Float = 1.0f
    private var currentPitch: Float = 1.0f
    private var currentSourceSeq: Long = 0L
    private var disposed = false

    private val positionTicker = object : Runnable {
        override fun run() {
            if (disposed) return
            emitState()
            if (player.isPlaying || player.playbackState == Player.STATE_BUFFERING) {
                mainHandler.postDelayed(this, 200L)
            }
        }
    }

    init {
        val renderersFactory = object : DefaultRenderersFactory(context) {
            override fun buildAudioSink(
                context: Context,
                enableFloatOutput: Boolean,
                enableAudioTrackPlaybackParams: Boolean,
            ): AudioSink {
                return DefaultAudioSink.Builder(context)
                    .setEnableFloatOutput(false) // Ensure 16-bit PCM for JamesDspAudioProcessor
                    .setAudioProcessors(arrayOf(processor))
                    .build()
            }
        }

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                15_000, // minBufferMs
                50_000, // maxBufferMs
                500,    // bufferForPlaybackMs (fast stream-while-cache start)
                1_000,  // bufferForPlaybackAfterRebufferMs
            )
            .build()

        player = ExoPlayer.Builder(context, renderersFactory)
            .setLoadControl(loadControl)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(C.USAGE_MEDIA)
                    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
                    .build(),
                false, // audio_session in Flutter manages audio focus cleanly
            )
            .build()

        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(playbackState: Int) {
                emitState()
                scheduleTickerIfNeeded()
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                emitState()
                scheduleTickerIfNeeded()
            }

            override fun onPlayerError(error: PlaybackException) {
                CrashDiagnosticsManager.recordBreadcrumb(
                    "exoplayer",
                    "error ${error.errorCodeName}: ${error.message ?: "unknown"}",
                )
                emitState(errorMessage = error.message ?: "ExoPlayer error")
            }
        })
    }

    fun attachEventSink(sink: EventChannel.EventSink?) {
        eventSink = sink
        if (sink != null) {
            emitState()
            scheduleTickerIfNeeded()
        } else {
            mainHandler.removeCallbacks(positionTicker)
        }
    }

    fun detachEventSink(sink: EventChannel.EventSink?) {
        if (sink == null || eventSink === sink) {
            eventSink = null
            mainHandler.removeCallbacks(positionTicker)
        }
    }

    private fun scheduleTickerIfNeeded() {
        mainHandler.removeCallbacks(positionTicker)
        if (!disposed && eventSink != null && (player.isPlaying || player.playbackState == Player.STATE_BUFFERING)) {
            mainHandler.postDelayed(positionTicker, 200L)
        }
    }

    private fun emitState(errorMessage: String? = null) {
        val sink = eventSink ?: return
        val stateStr = when (player.playbackState) {
            Player.STATE_IDLE -> "idle"
            Player.STATE_BUFFERING -> "buffering"
            Player.STATE_READY -> "ready"
            Player.STATE_ENDED -> "completed"
            else -> "idle"
        }
        val durationMs = player.duration.let { if (it == C.TIME_UNSET || it < 0) 0L else it }
        val posMs = player.currentPosition.coerceAtLeast(0L)
        val bufMs = player.bufferedPosition.coerceAtLeast(0L)
        val seq = currentSourceSeq
        val payload = hashMapOf<String, Any?>(
            "playing" to player.isPlaying,
            "processingState" to stateStr,
            "positionMs" to posMs,
            "bufferedMs" to bufMs,
            "durationMs" to durationMs,
            "sourceSeq" to seq,
            "error" to errorMessage,
        )
        mainHandler.post {
            try {
                sink.success(payload)
            } catch (_: Throwable) {}
        }
    }

    fun handleMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "isAvailable" -> {
                result.success(JamesDspNative.isAvailable)
            }
            "setSource" -> {
                val uriStr = call.argument<String>("uri") ?: ""
                val isFile = call.argument<Boolean>("isFile") ?: false
                val seqArg = call.argument<Number>("sourceSeq")?.toLong()
                val initialPosMs = (call.argument<Number>("initialPositionMs")?.toLong() ?: 0L).coerceAtLeast(0L)
                currentSourceSeq = if (seqArg != null && seqArg > 0L) seqArg else (currentSourceSeq + 1L)
                val uri = if (isFile) Uri.fromFile(File(uriStr)) else Uri.parse(uriStr)
                val sourceTag = if (isFile) "file" else "${uri.scheme ?: "uri"}://${uri.host ?: "local"}"
                CrashDiagnosticsManager.recordBreadcrumb("exoplayer", "setSource ($sourceTag seq=$currentSourceSeq pos=$initialPosMs)")
                if (initialPosMs > 0L) {
                    player.setMediaItem(MediaItem.fromUri(uri), initialPosMs)
                } else {
                    player.setMediaItem(MediaItem.fromUri(uri))
                }
                player.prepare()
                emitState()
                result.success(true)
            }
            "play" -> {
                player.play()
                emitState()
                scheduleTickerIfNeeded()
                result.success(true)
            }
            "pause" -> {
                player.pause()
                emitState()
                result.success(true)
            }
            "stop" -> {
                player.stop()
                emitState()
                result.success(true)
            }
            "seek" -> {
                val posMs = (call.argument<Number>("positionMs")?.toLong() ?: 0L).coerceAtLeast(0L)
                player.seekTo(posMs)
                emitState()
                result.success(true)
            }
            "setVolume" -> {
                val vol = (call.argument<Number>("volume")?.toFloat() ?: 1.0f).coerceIn(0f, 1f)
                player.volume = vol
                result.success(true)
            }
            "setSpeedAndPitch" -> {
                currentSpeed = (call.argument<Number>("speed")?.toFloat() ?: 1.0f).coerceIn(0.5f, 2.0f)
                currentPitch = (call.argument<Number>("pitch")?.toFloat() ?: 1.0f).coerceIn(0.5f, 1.5f)
                player.playbackParameters = PlaybackParameters(currentSpeed, currentPitch)
                result.success(true)
            }
            "applyDsp" -> {
                val gainsList = call.argument<List<Number>>("eqGains15") ?: emptyList()
                val gains15 = DoubleArray(15) { i ->
                    if (i < gainsList.size) gainsList[i].toDouble().coerceIn(-15.0, 15.0) else 0.0
                }
                val cfg = JamesDspConfig(
                    enabled = call.argument<Boolean>("enabled") ?: false,
                    eqEnabled = call.argument<Boolean>("eqEnabled") ?: false,
                    eqGains15 = gains15,
                    bassEnabled = call.argument<Boolean>("bassEnabled") ?: false,
                    bassGainDb = (call.argument<Number>("bassGainDb")?.toFloat() ?: 0f).coerceIn(0f, 15f),
                    stereoEnabled = call.argument<Boolean>("stereoEnabled") ?: false,
                    stereoLevel = (call.argument<Number>("stereoLevel")?.toFloat() ?: 0f).coerceIn(0f, 1f),
                    crossfeedEnabled = call.argument<Boolean>("crossfeedEnabled") ?: false,
                    crossfeedMode = (call.argument<Number>("crossfeedMode")?.toInt() ?: 0).coerceIn(0, 5),
                    reverbEnabled = call.argument<Boolean>("reverbEnabled") ?: false,
                    reverbPreset = (call.argument<Number>("reverbPreset")?.toInt() ?: 0).coerceIn(0, 18),
                    tubeEnabled = call.argument<Boolean>("tubeEnabled") ?: false,
                    tubeDriveDb = (call.argument<Number>("tubeDriveDb")?.toFloat() ?: 0f).coerceIn(0f, 12f),
                    postGainDb = (call.argument<Number>("postGainDb")?.toFloat() ?: 0f).coerceIn(0f, 12f),
                    convolverEnabled = call.argument<Boolean>("convolverEnabled") ?: false,
                )
                processor.updateConfig(cfg)
                CrashDiagnosticsManager.recordBreadcrumb(
                    "dsp",
                    "applyDsp enabled=${cfg.enabled} eq=${cfg.eqEnabled} bass=${cfg.bassEnabled} reverb=${cfg.reverbEnabled} cf=${cfg.crossfeedEnabled}",
                )
                result.success(true)
            }
            "loadIr" -> {
                val samplesList = call.argument<List<Number>>("samples") ?: emptyList()
                val channels = call.argument<Int>("channels") ?: 2
                val frames = call.argument<Int>("frames") ?: 0
                val arr = FloatArray(samplesList.size) { samplesList[it].toFloat() }
                val rc = processor.loadImpulseResponse(arr, channels, frames)
                result.success(rc)
            }
            else -> result.notImplemented()
        }
    }

    fun release() {
        disposed = true
        mainHandler.removeCallbacks(positionTicker)
        eventSink = null
        player.release()
        processor.releaseNative()
    }
}
