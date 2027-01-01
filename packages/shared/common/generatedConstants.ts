// GENERATED FROM packages/shared/contracts/constants.json — DO NOT EDIT DIRECTLY

export const CONTRACT_CONSTANTS = {
  schemaVersion: 1,
  dbSchemaVersion: 1,
  platforms: ['wy', 'tx', 'kg', 'kw', 'mg'],
  platformLabels: {
    wy: '网易',
    tx: 'QQ',
    kg: '酷狗',
    kw: '酷我',
    mg: '咪咕',
  },
  audioQualities: {
    order: ['128k', '192k', '320k', 'wav', 'flac', 'flac24bit', 'dolby', 'master'],
    tiers: {
      '128k': {
        rank: 1,
        label: '128K',
        badge: '128k',
        downloadable: true,
        ext: 'mp3',
        fallbackOrder: ['128k'],
      },
      '192k': {
        rank: 2,
        label: '192K',
        badge: '192k',
        downloadable: false,
        ext: 'mp3',
        fallbackOrder: ['192k', '128k'],
      },
      '320k': {
        rank: 3,
        label: '320K',
        badge: '320k',
        downloadable: true,
        ext: 'mp3',
        fallbackOrder: ['320k', '128k'],
      },
      wav: {
        rank: 4,
        label: 'WAV',
        badge: 'WAV',
        downloadable: false,
        ext: 'wav',
        fallbackOrder: ['wav', '320k', '128k'],
      },
      flac: {
        rank: 5,
        label: 'SQ',
        badge: 'FLAC',
        downloadable: true,
        ext: 'flac',
        fallbackOrder: ['flac', '320k', '128k'],
      },
      flac24bit: {
        rank: 6,
        label: 'HR',
        badge: 'Hi-Res',
        downloadable: true,
        ext: 'flac',
        fallbackOrder: ['flac24bit', 'flac', '320k', '128k'],
      },
      dolby: {
        rank: 7,
        label: 'ATMOS',
        badge: 'Dolby',
        downloadable: false,
        ext: 'flac',
        fallbackOrder: ['dolby', 'flac24bit', 'flac', '320k', '128k'],
      },
      master: {
        rank: 8,
        label: 'MASTER',
        badge: 'Master',
        downloadable: false,
        ext: 'flac',
        fallbackOrder: ['master', 'flac24bit', 'flac', '320k', '128k'],
      },
    },
  },
  loopModes: ['listLoop', 'random', 'list', 'singleLoop', 'none'],
  downloadTaskStatuses: ['queued', 'resolving', 'downloading', 'paused', 'waiting_wifi', 'failed'],
  queueBuckets: ['main', 'up_next'],
  queueOriginKinds: ['library', 'online_playlist', 'chart', 'search', 'roam', 'download', 'manual'],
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

export type ContractPlatformId = (typeof CONTRACT_CONSTANTS.platforms)[number]
export type ContractAudioQuality = (typeof CONTRACT_CONSTANTS.audioQualities.order)[number]
export type ContractLoopMode = (typeof CONTRACT_CONSTANTS.loopModes)[number]
export type ContractDownloadTaskStatus = (typeof CONTRACT_CONSTANTS.downloadTaskStatuses)[number]
export type ContractQueueBucket = (typeof CONTRACT_CONSTANTS.queueBuckets)[number]
export type ContractQueueOriginKind = (typeof CONTRACT_CONSTANTS.queueOriginKinds)[number]
