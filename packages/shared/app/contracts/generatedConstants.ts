// GENERATED FROM packages/shared/contracts/constants.json — DO NOT EDIT DIRECTLY

export const CONTRACT_CONSTANTS = {
  schemaVersion: 1,
  audioValidation: {
    minTrackDurationSec: 45,
    defaultMinBytesPerSec: 6500,
    platformMinBytesPerSec: {
      tx: 10000,
      kg: 9500,
      kw: 9500,
      mg: 8500,
      wy: 6500,
    },
    allowedExactMimes: ['application/octet-stream', 'application/ogg', 'video/mp4'],
    fallbackTailMoovBytes: 262144,
    maxTailMoovBytes: 2097152,
  },
  sourceScoring: {
    halfLifeMs: 604800000,
    recentHalfLifeMs: 1800000,
    explorationWeight: 0.18,
    explorationSampleLimit: 3,
    baseCooldownMs: 30000,
    maxCooldownMs: 7200000,
    latencyTargetMs: 5000,
    latencyPercentile: 0.9,
    backoffMultipliers: [1, 4, 20, 60, 240],
    consecutiveFailureDecay: 0.72,
    consecutiveFailureCap: 5,
    fastBlendMinAttempts: 0.25,
    fastBlendMaxWeight: 0.45,
    fastBlendFullAttempts: 2.5,
  },
  commentAggregation: {
    perPlatformHotLimit: 20,
    aggregatedHotLimit: 50,
    platformCommentTimeoutMs: 6000,
  },
  roam: {
    decayDefaultHalfLifeDays: 30,
    decayFallbackWeight: 0.35,
    routeQuotas: {
      default: { cooccur: 0.45, simi_song: 0.1, familiar: 0.18, artist_deep: 0.08, tag_explore: 0.14, cold_start: 0.05 },
      familiar: { cooccur: 0.25, simi_song: 0.05, familiar: 0.48, artist_deep: 0.17, tag_explore: 0.05, cold_start: 0 },
      explore: { cooccur: 0.48, simi_song: 0.12, familiar: 0, artist_deep: 0.08, tag_explore: 0.27, cold_start: 0.05 },
      seed: { cooccur: 0.62, simi_song: 0.18, familiar: 0, artist_deep: 0.12, tag_explore: 0.08, cold_start: 0 },
    },
  },
  downloadQuality: {
    downloadableQualities: ['128k', '320k', 'flac', 'flac24bit'],
    fallbackOrderDesc: ['flac24bit', 'flac', '320k', '128k'],
  },
} as const
