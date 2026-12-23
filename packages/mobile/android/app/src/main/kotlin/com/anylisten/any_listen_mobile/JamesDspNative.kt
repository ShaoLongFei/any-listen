package com.anylisten.any_listen_mobile

import android.util.Log

object JamesDspNative {
    private const val TAG = "JamesDspNative"

    val isAvailable: Boolean = try {
        System.loadLibrary("jamesdsp_jni")
        true
    } catch (t: Throwable) {
        Log.e(TAG, "Failed to load libjamesdsp_jni.so: ${t.message}")
        false
    }

    @JvmStatic external fun nativeCreate(sampleRate: Float, blockSize: Int): Long
    @JvmStatic external fun nativeDestroy(handle: Long)
    @JvmStatic external fun nativeSetSampleRate(handle: Long, sampleRate: Float)
    @JvmStatic external fun nativeSetEnabled(handle: Long, enabled: Boolean)
    @JvmStatic external fun nativeSetEq(handle: Long, enabled: Boolean, freqs15: DoubleArray?, gains15: DoubleArray)
    @JvmStatic external fun nativeSetBassBoost(handle: Long, enabled: Boolean, maxGainDb: Float)
    @JvmStatic external fun nativeSetStereoWide(handle: Long, enabled: Boolean, level: Float)
    @JvmStatic external fun nativeSetCrossfeed(handle: Long, enabled: Boolean, mode: Int)
    @JvmStatic external fun nativeSetReverb(handle: Long, enabled: Boolean, preset: Int)
    @JvmStatic external fun nativeSetTube(handle: Long, enabled: Boolean, driveDb: Float)
    @JvmStatic external fun nativeSetPostGain(handle: Long, gainDb: Float)
    @JvmStatic external fun nativeSetLimiter(handle: Long, thresholdDb: Float, releaseMs: Float)
    @JvmStatic external fun nativeLoadIr(handle: Long, irInterleaved: FloatArray, channels: Int, frames: Int): Int
    @JvmStatic external fun nativeSetConvolverEnabled(handle: Long, enabled: Boolean)
    @JvmStatic external fun nativeProcessInt16(handle: Long, pcm: ShortArray, frames: Int)
}
