#ifndef JDSP_ANYLISTEN_BRIDGE_H
#define JDSP_ANYLISTEN_BRIDGE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct AnyListenJDSP AnyListenJDSP;

AnyListenJDSP* al_jdsp_create(float sampleRate, int blockSize);
void al_jdsp_destroy(AnyListenJDSP* ctx);
void al_jdsp_set_sample_rate(AnyListenJDSP* ctx, float sampleRate);
void al_jdsp_set_enabled(AnyListenJDSP* ctx, int enabled);

void al_jdsp_set_eq(AnyListenJDSP* ctx, int enabled, const double* freqs15, const double* gains15);
void al_jdsp_set_bass_boost(AnyListenJDSP* ctx, int enabled, float maxGainDb);
void al_jdsp_set_stereo_wide(AnyListenJDSP* ctx, int enabled, float level0to1);
void al_jdsp_set_crossfeed(AnyListenJDSP* ctx, int enabled, int mode0to5);
void al_jdsp_set_reverb(AnyListenJDSP* ctx, int enabled, int preset0to18);
void al_jdsp_set_tube(AnyListenJDSP* ctx, int enabled, float driveDb);
void al_jdsp_set_post_gain(AnyListenJDSP* ctx, float gainDb);
void al_jdsp_set_limiter(AnyListenJDSP* ctx, float thresholdDb, float releaseMs);

int al_jdsp_load_ir(AnyListenJDSP* ctx, const float* irInterleaved, int channels, int frames);
void al_jdsp_set_convolver_enabled(AnyListenJDSP* ctx, int enabled);

void al_jdsp_process_int16_interleaved(AnyListenJDSP* ctx, int16_t* samples, int frames);
void al_jdsp_process_float_planar(AnyListenJDSP* ctx, float* left, float* right, int frames);

#ifdef __cplusplus
}
#endif

#endif // JDSP_ANYLISTEN_BRIDGE_H
