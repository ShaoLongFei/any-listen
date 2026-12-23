#include "jdsp_anylisten_bridge.h"

#include <math.h>
#include <stdlib.h>
#include <string.h>

#ifndef __EMSCRIPTEN__
#include <pthread.h>
#endif

#include "jdsp/jdsp_header.h"

static int g_jdsp_global_inited = 0;

static const double kDefaultFreqs15[NUMPTS] = {
    25.0, 40.0, 63.0, 100.0, 160.0,
    250.0, 400.0, 630.0, 1000.0, 1600.0,
    2500.0, 4000.0, 6300.0, 10000.0, 16000.0
};

struct AnyListenJDSP {
    JamesDSPLib lib;
#ifndef __EMSCRIPTEN__
    pthread_mutex_t api_lock;
    int lock_inited;
#endif
    int master_enabled;
    int block_size;
    float sample_rate;
    int crossfeed_inited;
    int reverb_preset;
    int reverb_enabled;
    int eq_enabled;
    double eq_freqs[NUMPTS];
    double eq_gains[NUMPTS];
    int bass_enabled;
    float bass_gain_db;
    int stereo_enabled;
    float stereo_mix;
    int crossfeed_enabled;
    int crossfeed_mode;
    int tube_enabled;
    float tube_drive_db;
    float post_gain_db;
    float limiter_threshold_db;
    float limiter_release_ms;
    int convolver_enabled;
    int has_ir;
};

static inline void lock_ctx(AnyListenJDSP* ctx) {
#ifndef __EMSCRIPTEN__
    if (ctx && ctx->lock_inited) pthread_mutex_lock(&ctx->api_lock);
#else
    (void)ctx;
#endif
}

static inline void unlock_ctx(AnyListenJDSP* ctx) {
#ifndef __EMSCRIPTEN__
    if (ctx && ctx->lock_inited) pthread_mutex_unlock(&ctx->api_lock);
#else
    (void)ctx;
#endif
}

static float clampf(float v, float lo, float hi) {
    if (!isfinite(v)) return lo;
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static void reapply_all_locked(AnyListenJDSP* ctx) {
    // Limiter & Post Gain
    JLimiterSetCoefficients(&ctx->lib, (double)ctx->limiter_threshold_db, (double)ctx->limiter_release_ms);
    JamesDSPSetPostGain(&ctx->lib, (double)ctx->post_gain_db);

    // EQ (zero-latency 4th-order IIR HSHOSVF mode = 1)
    ctx->lib.equalizerForceRefresh = 0;
    MultimodalEqualizerAxisInterpolation(&ctx->lib, 0, 1, ctx->eq_freqs, ctx->eq_gains);
    if (ctx->eq_enabled) {
        ctx->lib.equalizerEnabled = 1;
    } else {
        MultimodalEqualizerDisable(&ctx->lib);
    }

    // Dynamic Bass Boost
    if (ctx->bass_enabled && ctx->bass_gain_db > 0.05f) {
        BassBoostSetParam(&ctx->lib, ctx->bass_gain_db);
        BassBoostEnable(&ctx->lib);
    } else {
        BassBoostDisable(&ctx->lib);
    }

    // Stereo Enhancement
    if (ctx->stereo_enabled && ctx->stereo_mix > 0.01f) {
        StereoEnhancementSetParam(&ctx->lib, ctx->stereo_mix);
        StereoEnhancementEnable(&ctx->lib);
    } else {
        StereoEnhancementDisable(&ctx->lib);
    }

    // Crossfeed / HRTF 3D
    if (ctx->crossfeed_enabled) {
        CrossfeedChangeMode(&ctx->lib, ctx->crossfeed_mode);
        CrossfeedEnable(&ctx->lib, 1);
        ctx->crossfeed_inited = 1;
    } else {
        CrossfeedDisable(&ctx->lib);
    }

    // Studio Reverb (Progenitor2)
    if (ctx->reverb_enabled) {
        Reverb_SetParam(&ctx->lib, ctx->reverb_preset);
        ReverbEnable(&ctx->lib);
    } else {
        ReverbDisable(&ctx->lib);
    }

    // Vacuum Tube
    if (ctx->tube_enabled && ctx->tube_drive_db > 0.05f) {
        VacuumTubeSetGain(&ctx->lib, (double)ctx->tube_drive_db);
        VacuumTubeEnable(&ctx->lib);
    } else {
        VacuumTubeDisable(&ctx->lib);
    }

    // Convolver
    if (ctx->convolver_enabled && ctx->has_ir) {
        Convolver1DEnable(&ctx->lib);
    } else {
        Convolver1DDisable(&ctx->lib);
    }
}

AnyListenJDSP* al_jdsp_create(float sampleRate, int blockSize) {
    if (!g_jdsp_global_inited) {
        JamesDSPGlobalMemoryAllocation();
        g_jdsp_global_inited = 1;
    }
    if (sampleRate < 8000.0f || sampleRate > 192000.0f) {
        sampleRate = 48000.0f;
    }
    if (blockSize < 64) blockSize = 128;
    if (blockSize > 4096) blockSize = 4096;

    AnyListenJDSP* ctx = (AnyListenJDSP*)calloc(1, sizeof(AnyListenJDSP));
    if (!ctx) return NULL;

#ifndef __EMSCRIPTEN__
    ctx->lock_inited = (pthread_mutex_init(&ctx->api_lock, NULL) == 0);
#endif
    ctx->master_enabled = 0;
    ctx->block_size = blockSize;
    ctx->sample_rate = sampleRate;
    ctx->limiter_threshold_db = -0.5f;
    ctx->limiter_release_ms = 80.0f;
    memcpy(ctx->eq_freqs, kDefaultFreqs15, sizeof(kDefaultFreqs15));
    memset(ctx->eq_gains, 0, sizeof(ctx->eq_gains));

    JamesDSPInit(&ctx->lib, blockSize, sampleRate);
    JLimiterSetCoefficients(&ctx->lib, (double)ctx->limiter_threshold_db, (double)ctx->limiter_release_ms);
    JamesDSPSetPostGain(&ctx->lib, 0.0);
    return ctx;
}

void al_jdsp_destroy(AnyListenJDSP* ctx) {
    if (!ctx) return;
    lock_ctx(ctx);
    JamesDSPFree(&ctx->lib);
    unlock_ctx(ctx);
#ifndef __EMSCRIPTEN__
    if (ctx->lock_inited) {
        pthread_mutex_destroy(&ctx->api_lock);
        ctx->lock_inited = 0;
    }
#endif
    free(ctx);
}

void al_jdsp_set_sample_rate(AnyListenJDSP* ctx, float sampleRate) {
    if (!ctx) return;
    if (sampleRate < 8000.0f || sampleRate > 192000.0f) return;
    lock_ctx(ctx);
    if (fabsf(ctx->sample_rate - sampleRate) > 1.0f) {
        ctx->sample_rate = sampleRate;
        JamesDSPSetSampleRate(&ctx->lib, sampleRate, 1);
        reapply_all_locked(ctx);
    }
    unlock_ctx(ctx);
}

void al_jdsp_set_enabled(AnyListenJDSP* ctx, int enabled) {
    if (!ctx) return;
    lock_ctx(ctx);
    ctx->master_enabled = enabled ? 1 : 0;
    unlock_ctx(ctx);
}

void al_jdsp_set_eq(AnyListenJDSP* ctx, int enabled, const double* freqs15, const double* gains15) {
    if (!ctx) return;
    lock_ctx(ctx);
    ctx->eq_enabled = enabled ? 1 : 0;
    if (freqs15) {
        for (int i = 0; i < NUMPTS; i++) {
            double f = freqs15[i];
            if (!isfinite(f) || f < 20.0) f = kDefaultFreqs15[i];
            if (f > 20000.0) f = 20000.0;
            ctx->eq_freqs[i] = f;
        }
    }
    if (gains15) {
        for (int i = 0; i < NUMPTS; i++) {
            double g = gains15[i];
            if (!isfinite(g)) g = 0.0;
            if (g < -15.0) g = -15.0;
            if (g > 15.0) g = 15.0;
            ctx->eq_gains[i] = g;
        }
    }
    ctx->lib.equalizerForceRefresh = 0;
    MultimodalEqualizerAxisInterpolation(&ctx->lib, 0, 1, ctx->eq_freqs, ctx->eq_gains);
    if (ctx->eq_enabled) {
        ctx->lib.equalizerEnabled = 1;
    } else {
        MultimodalEqualizerDisable(&ctx->lib);
    }
    unlock_ctx(ctx);
}

void al_jdsp_set_bass_boost(AnyListenJDSP* ctx, int enabled, float maxGainDb) {
    if (!ctx) return;
    lock_ctx(ctx);
    ctx->bass_gain_db = clampf(maxGainDb, 0.0f, 15.0f);
    ctx->bass_enabled = (enabled && ctx->bass_gain_db > 0.05f) ? 1 : 0;
    if (ctx->bass_enabled) {
        BassBoostSetParam(&ctx->lib, ctx->bass_gain_db);
        BassBoostEnable(&ctx->lib);
    } else {
        BassBoostDisable(&ctx->lib);
    }
    unlock_ctx(ctx);
}

void al_jdsp_set_stereo_wide(AnyListenJDSP* ctx, int enabled, float level0to1) {
    if (!ctx) return;
    lock_ctx(ctx);
    // JamesDSP stereo enhancement mix: 0.50 (neutral) .. 0.92 (rich wide stereo while keeping vocals present)
    float clamped = clampf(level0to1, 0.0f, 1.0f);
    ctx->stereo_mix = 0.5f + clamped * 0.42f;
    ctx->stereo_enabled = (enabled && clamped > 0.01f) ? 1 : 0;
    if (ctx->stereo_enabled) {
        StereoEnhancementSetParam(&ctx->lib, ctx->stereo_mix);
        StereoEnhancementEnable(&ctx->lib);
    } else {
        StereoEnhancementDisable(&ctx->lib);
    }
    unlock_ctx(ctx);
}

void al_jdsp_set_crossfeed(AnyListenJDSP* ctx, int enabled, int mode0to5) {
    if (!ctx) return;
    lock_ctx(ctx);
    if (mode0to5 < 0) mode0to5 = 0;
    if (mode0to5 > 5) mode0to5 = 5;
    int changed = (!ctx->crossfeed_inited) || (!ctx->crossfeed_enabled && enabled) || (ctx->crossfeed_mode != mode0to5);
    ctx->crossfeed_mode = mode0to5;
    ctx->crossfeed_enabled = enabled ? 1 : 0;
    if (ctx->crossfeed_enabled) {
        if (changed) {
            CrossfeedChangeMode(&ctx->lib, ctx->crossfeed_mode);
            CrossfeedEnable(&ctx->lib, 1);
            ctx->crossfeed_inited = 1;
        }
    } else {
        CrossfeedDisable(&ctx->lib);
    }
    unlock_ctx(ctx);
}

void al_jdsp_set_reverb(AnyListenJDSP* ctx, int enabled, int preset0to18) {
    if (!ctx) return;
    lock_ctx(ctx);
    if (preset0to18 < 0) preset0to18 = 0;
    if (preset0to18 > 18) preset0to18 = 18;
    int changed = (ctx->reverb_preset != preset0to18) || (!ctx->reverb_enabled && enabled);
    ctx->reverb_preset = preset0to18;
    ctx->reverb_enabled = enabled ? 1 : 0;
    if (ctx->reverb_enabled) {
        if (changed) {
            Reverb_SetParam(&ctx->lib, ctx->reverb_preset);
        }
        ReverbEnable(&ctx->lib);
    } else {
        ReverbDisable(&ctx->lib);
    }
    unlock_ctx(ctx);
}

void al_jdsp_set_tube(AnyListenJDSP* ctx, int enabled, float driveDb) {
    if (!ctx) return;
    lock_ctx(ctx);
    ctx->tube_drive_db = clampf(driveDb, 0.0f, 12.0f);
    ctx->tube_enabled = (enabled && ctx->tube_drive_db > 0.05f) ? 1 : 0;
    if (ctx->tube_enabled) {
        VacuumTubeSetGain(&ctx->lib, (double)ctx->tube_drive_db);
        VacuumTubeEnable(&ctx->lib);
    } else {
        VacuumTubeDisable(&ctx->lib);
    }
    unlock_ctx(ctx);
}

void al_jdsp_set_post_gain(AnyListenJDSP* ctx, float gainDb) {
    if (!ctx) return;
    lock_ctx(ctx);
    ctx->post_gain_db = clampf(gainDb, -15.0f, 15.0f);
    JamesDSPSetPostGain(&ctx->lib, (double)ctx->post_gain_db);
    unlock_ctx(ctx);
}

void al_jdsp_set_limiter(AnyListenJDSP* ctx, float thresholdDb, float releaseMs) {
    if (!ctx) return;
    lock_ctx(ctx);
    ctx->limiter_threshold_db = clampf(thresholdDb, -12.0f, -0.05f);
    ctx->limiter_release_ms = clampf(releaseMs, 5.0f, 500.0f);
    JLimiterSetCoefficients(&ctx->lib, (double)ctx->limiter_threshold_db, (double)ctx->limiter_release_ms);
    unlock_ctx(ctx);
}

int al_jdsp_load_ir(AnyListenJDSP* ctx, const float* irInterleaved, int channels, int frames) {
    if (!ctx || !irInterleaved || frames <= 0 || (channels != 1 && channels != 2 && channels != 4)) {
        return -1;
    }
    lock_ctx(ctx);
    size_t total = (size_t)frames * (size_t)channels;
    float* copy = (float*)malloc(total * sizeof(float));
    if (!copy) {
        unlock_ctx(ctx);
        return -2;
    }
    memcpy(copy, irInterleaved, total * sizeof(float));
    int rc = Convolver1DLoadImpulseResponse(&ctx->lib, copy, (unsigned int)channels, (size_t)frames, 1);
    free(copy);
    ctx->has_ir = (rc >= 0) ? 1 : 0;
    if (ctx->has_ir && ctx->convolver_enabled) {
        Convolver1DEnable(&ctx->lib);
    }
    unlock_ctx(ctx);
    return rc;
}

void al_jdsp_set_convolver_enabled(AnyListenJDSP* ctx, int enabled) {
    if (!ctx) return;
    lock_ctx(ctx);
    ctx->convolver_enabled = enabled ? 1 : 0;
    if (ctx->convolver_enabled && ctx->has_ir) {
        Convolver1DEnable(&ctx->lib);
    } else {
        Convolver1DDisable(&ctx->lib);
    }
    unlock_ctx(ctx);
}

void al_jdsp_process_int16_interleaved(AnyListenJDSP* ctx, int16_t* samples, int frames) {
    if (!ctx || !samples || frames <= 0 || !ctx->master_enabled) return;
    lock_ctx(ctx);
    if (!ctx->master_enabled) {
        unlock_ctx(ctx);
        return;
    }
    int offset = 0;
    while (offset < frames) {
        int chunk = frames - offset;
        if (chunk > ctx->block_size) chunk = ctx->block_size;
        int16_t* ptr = samples + (offset * 2);
        ctx->lib.processInt16Multiplexd(&ctx->lib, ptr, ptr, (size_t)chunk);
        offset += chunk;
    }
    unlock_ctx(ctx);
}

void al_jdsp_process_float_planar(AnyListenJDSP* ctx, float* left, float* right, int frames) {
    if (!ctx || !left || !right || frames <= 0 || !ctx->master_enabled) return;
    lock_ctx(ctx);
    if (!ctx->master_enabled) {
        unlock_ctx(ctx);
        return;
    }
    int offset = 0;
    while (offset < frames) {
        int chunk = frames - offset;
        if (chunk > ctx->block_size) chunk = ctx->block_size;
        ctx->lib.processFloatDeinterleaved(&ctx->lib, left + offset, right + offset, left + offset, right + offset, (size_t)chunk);
        offset += chunk;
    }
    unlock_ctx(ctx);
}
