package com.anylisten.any_listen_mobile

import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder

data class JamesDspConfig(
    val enabled: Boolean = false,
    val eqEnabled: Boolean = false,
    val eqGains15: DoubleArray = DoubleArray(15) { 0.0 },
    val bassEnabled: Boolean = false,
    val bassGainDb: Float = 0f,
    val stereoEnabled: Boolean = false,
    val stereoLevel: Float = 0f,
    val crossfeedEnabled: Boolean = false,
    val crossfeedMode: Int = 0,
    val reverbEnabled: Boolean = false,
    val reverbPreset: Int = 0,
    val tubeEnabled: Boolean = false,
    val tubeDriveDb: Float = 0f,
    val postGainDb: Float = 0f,
    val convolverEnabled: Boolean = false,
)

/**
 * Media3 ExoPlayer AudioProcessor that routes decoded stereo 16-bit PCM directly through
 * the real `libjamesdsp` C engine in fixed 256-frame blocks (5.3 ms @ 48 kHz) for zero
 * convolution refreshes, zero Android HAL bugs, and identical sound on speakers & Bluetooth.
 */
@UnstableApi
class JamesDspAudioProcessor : BaseAudioProcessor() {
    companion object {
        private const val BLOCK_FRAMES = 256
        private const val CHANNELS = 2
        private const val BLOCK_SHORTS = BLOCK_FRAMES * CHANNELS
    }

    private val lock = Any()
    @Volatile
    private var nativeHandle: Long = 0L
    @Volatile
    private var currentSampleRate: Float = 48000f
    @Volatile
    private var currentConfig: JamesDspConfig = JamesDspConfig()

    private val accumShorts = ShortArray(BLOCK_SHORTS)
    private var accumCount = 0

    init {
        if (JamesDspNative.isAvailable) {
            nativeHandle = JamesDspNative.nativeCreate(48000f, BLOCK_FRAMES)
            if (nativeHandle != 0L) {
                JamesDspNative.nativeSetLimiter(nativeHandle, -0.5f, 80f)
            }
        }
    }

    fun updateConfig(config: JamesDspConfig) {
        synchronized(lock) {
            currentConfig = config
            val h = nativeHandle
            if (h != 0L) {
                applyConfigToHandle(h, config)
            }
        }
    }

    fun loadImpulseResponse(irInterleaved: FloatArray, channels: Int, frames: Int): Int {
        synchronized(lock) {
            val h = nativeHandle
            if (h == 0L) return -1
            return JamesDspNative.nativeLoadIr(h, irInterleaved, channels, frames)
        }
    }

    private fun applyConfigToHandle(h: Long, cfg: JamesDspConfig) {
        JamesDspNative.nativeSetEnabled(h, cfg.enabled)
        JamesDspNative.nativeSetEq(h, cfg.eqEnabled, null, cfg.eqGains15)
        JamesDspNative.nativeSetBassBoost(h, cfg.bassEnabled, cfg.bassGainDb)
        JamesDspNative.nativeSetStereoWide(h, cfg.stereoEnabled, cfg.stereoLevel)
        JamesDspNative.nativeSetCrossfeed(h, cfg.crossfeedEnabled, cfg.crossfeedMode)
        JamesDspNative.nativeSetReverb(h, cfg.reverbEnabled, cfg.reverbPreset)
        JamesDspNative.nativeSetTube(h, cfg.tubeEnabled, cfg.tubeDriveDb)
        JamesDspNative.nativeSetPostGain(h, cfg.postGainDb)
        JamesDspNative.nativeSetConvolverEnabled(h, cfg.convolverEnabled)
    }

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT || inputAudioFormat.channelCount != CHANNELS) {
            return AudioProcessor.AudioFormat.NOT_SET
        }
        val sr = inputAudioFormat.sampleRate.toFloat()
        synchronized(lock) {
            if (sr > 0f && sr != currentSampleRate) {
                val prevSr = currentSampleRate
                currentSampleRate = sr
                val h = nativeHandle
                if (h != 0L) {
                    CrashDiagnosticsManager.recordBreadcrumb(
                        "dsp",
                        "sampleRate ${prevSr.toInt()} -> ${sr.toInt()}",
                    )
                    // al_jdsp_set_sample_rate already reapplies all DSP modules atomically
                    JamesDspNative.nativeSetSampleRate(h, sr)
                }
            }
            accumCount = 0
        }
        return inputAudioFormat
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining <= 0) return

        val h = nativeHandle
        val cfg = currentConfig
        if (h == 0L || !cfg.enabled) {
            // Fast zero-latency bypass when JamesDSP master switch is OFF
            if (accumCount > 0) {
                accumCount = 0
            }
            val out = replaceOutputBuffer(remaining)
            out.put(inputBuffer)
            out.flip()
            return
        }

        val inputShorts = remaining / 2
        val totalShorts = accumCount + inputShorts
        val fullBlocks = totalShorts / BLOCK_SHORTS
        if (fullBlocks == 0) {
            // Accumulate until we have a full 256-frame block
            val sb = inputBuffer.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
            sb.get(accumShorts, accumCount, inputShorts)
            accumCount += inputShorts
            inputBuffer.position(inputBuffer.limit())
            return
        }

        val outBytes = fullBlocks * BLOCK_SHORTS * 2
        val out = replaceOutputBuffer(outBytes).order(ByteOrder.LITTLE_ENDIAN)
        val outShortBuf = out.asShortBuffer()

        val inShortBuf = inputBuffer.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer()
        var inRemaining = inputShorts

        while (inRemaining > 0) {
            val need = BLOCK_SHORTS - accumCount
            val take = minOf(need, inRemaining)
            inShortBuf.get(accumShorts, accumCount, take)
            accumCount += take
            inRemaining -= take

            if (accumCount == BLOCK_SHORTS) {
                synchronized(lock) {
                    val cur = nativeHandle
                    if (cur != 0L) {
                        JamesDspNative.nativeProcessInt16(cur, accumShorts, BLOCK_FRAMES)
                    }
                }
                outShortBuf.put(accumShorts, 0, BLOCK_SHORTS)
                accumCount = 0
            }
        }

        inputBuffer.position(inputBuffer.limit())
        out.position(outBytes)
        out.flip()
    }

    override fun onQueueEndOfStream() {
        // Flush any trailing partial block padded with silence
        if (accumCount > 0 && nativeHandle != 0L && currentConfig.enabled) {
            val validShorts = accumCount
            for (i in validShorts until BLOCK_SHORTS) {
                accumShorts[i] = 0
            }
            synchronized(lock) {
                val cur = nativeHandle
                if (cur != 0L) {
                    JamesDspNative.nativeProcessInt16(cur, accumShorts, BLOCK_FRAMES)
                }
            }
            val out = replaceOutputBuffer(validShorts * 2).order(ByteOrder.LITTLE_ENDIAN)
            out.asShortBuffer().put(accumShorts, 0, validShorts)
            out.position(validShorts * 2)
            out.flip()
            accumCount = 0
        }
    }

    override fun onFlush() {
        accumCount = 0
    }

    override fun onReset() {
        accumCount = 0
    }

    fun releaseNative() {
        synchronized(lock) {
            val h = nativeHandle
            nativeHandle = 0L
            if (h != 0L) {
                JamesDspNative.nativeDestroy(h)
            }
        }
    }
}
