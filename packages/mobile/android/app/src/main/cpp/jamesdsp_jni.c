#include <jni.h>
#include <stdint.h>
#include <stdlib.h>

#include "jdsp_anylisten_bridge.h"

#define JDSP_JNI(ret, name) \
    JNIEXPORT ret JNICALL Java_com_anylisten_any_1listen_1mobile_JamesDspNative_##name

JDSP_JNI(jlong, nativeCreate)(JNIEnv* env, jclass cls, jfloat sampleRate, jint blockSize) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = al_jdsp_create(sampleRate, blockSize);
    return (jlong)(intptr_t)ctx;
}

JDSP_JNI(void, nativeDestroy)(JNIEnv* env, jclass cls, jlong handle) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_destroy(ctx);
}

JDSP_JNI(void, nativeSetSampleRate)(JNIEnv* env, jclass cls, jlong handle, jfloat sampleRate) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_sample_rate(ctx, sampleRate);
}

JDSP_JNI(void, nativeSetEnabled)(JNIEnv* env, jclass cls, jlong handle, jboolean enabled) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_enabled(ctx, enabled ? 1 : 0);
}

JDSP_JNI(void, nativeSetEq)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jboolean enabled,
    jdoubleArray freqsArr,
    jdoubleArray gainsArr
) {
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (!ctx) return;

    jdouble* freqs = NULL;
    jdouble* gains = NULL;
    if (freqsArr && (*env)->GetArrayLength(env, freqsArr) >= 15) {
        freqs = (*env)->GetDoubleArrayElements(env, freqsArr, NULL);
    }
    if (gainsArr && (*env)->GetArrayLength(env, gainsArr) >= 15) {
        gains = (*env)->GetDoubleArrayElements(env, gainsArr, NULL);
    }
    al_jdsp_set_eq(ctx, enabled ? 1 : 0, freqs, gains);
    if (freqs) (*env)->ReleaseDoubleArrayElements(env, freqsArr, freqs, JNI_ABORT);
    if (gains) (*env)->ReleaseDoubleArrayElements(env, gainsArr, gains, JNI_ABORT);
}

JDSP_JNI(void, nativeSetBassBoost)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jboolean enabled,
    jfloat maxGainDb
) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_bass_boost(ctx, enabled ? 1 : 0, maxGainDb);
}

JDSP_JNI(void, nativeSetStereoWide)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jboolean enabled,
    jfloat level
) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_stereo_wide(ctx, enabled ? 1 : 0, level);
}

JDSP_JNI(void, nativeSetCrossfeed)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jboolean enabled,
    jint mode
) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_crossfeed(ctx, enabled ? 1 : 0, mode);
}

JDSP_JNI(void, nativeSetReverb)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jboolean enabled,
    jint preset
) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_reverb(ctx, enabled ? 1 : 0, preset);
}

JDSP_JNI(void, nativeSetTube)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jboolean enabled,
    jfloat driveDb
) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_tube(ctx, enabled ? 1 : 0, driveDb);
}

JDSP_JNI(void, nativeSetPostGain)(JNIEnv* env, jclass cls, jlong handle, jfloat gainDb) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_post_gain(ctx, gainDb);
}

JDSP_JNI(void, nativeSetLimiter)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jfloat thresholdDb,
    jfloat releaseMs
) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_limiter(ctx, thresholdDb, releaseMs);
}

JDSP_JNI(jint, nativeLoadIr)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jfloatArray irArr,
    jint channels,
    jint frames
) {
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (!ctx || !irArr || frames <= 0 || (channels != 1 && channels != 2 && channels != 4)) return -1;
    jsize arrLen = (*env)->GetArrayLength(env, irArr);
    if ((int64_t)frames * (int64_t)channels > (int64_t)arrLen) return -1;
    jfloat* data = (*env)->GetFloatArrayElements(env, irArr, NULL);
    if (!data) return -2;
    int rc = al_jdsp_load_ir(ctx, data, channels, frames);
    (*env)->ReleaseFloatArrayElements(env, irArr, data, JNI_ABORT);
    return rc;
}

JDSP_JNI(void, nativeSetConvolverEnabled)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jboolean enabled
) {
    (void)env;
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (ctx) al_jdsp_set_convolver_enabled(ctx, enabled ? 1 : 0);
}

JDSP_JNI(void, nativeProcessInt16)(
    JNIEnv* env,
    jclass cls,
    jlong handle,
    jshortArray pcmArr,
    jint frames
) {
    (void)cls;
    AnyListenJDSP* ctx = (AnyListenJDSP*)(intptr_t)handle;
    if (!ctx || !pcmArr || frames <= 0) return;
    jsize arrLen = (*env)->GetArrayLength(env, pcmArr);
    if ((int64_t)frames * 2 > (int64_t)arrLen) return;
    jshort* pcm = (*env)->GetShortArrayElements(env, pcmArr, NULL);
    if (!pcm) return;
    al_jdsp_process_int16_interleaved(ctx, (int16_t*)pcm, frames);
    (*env)->ReleaseShortArrayElements(env, pcmArr, pcm, 0);
}
