// GENERATED FROM packages/shared/contracts/constants.json — DO NOT EDIT DIRECTLY

class ContractConstants {
  const ContractConstants._();

  static const int dbSchemaVersion = 1;
  static const List<String> platforms = <String>[
    'wy',
    'tx',
    'kg',
    'kw',
    'mg',
  ];
  static const Map<String, String> platformLabels = <String, String>{
    'wy': '网易',
    'tx': 'QQ',
    'kg': '酷狗',
    'kw': '酷我',
    'mg': '咪咕',
  };
  static const List<String> audioQualityOrder = <String>[
    '128k',
    '192k',
    '320k',
    'wav',
    'flac',
    'flac24bit',
    'dolby',
    'master',
  ];
  static const Map<String, int> audioQualityRanks = <String, int>{
    '128k': 1,
    '192k': 2,
    '320k': 3,
    'wav': 4,
    'flac': 5,
    'flac24bit': 6,
    'dolby': 7,
    'master': 8,
  };
  static const Map<String, String> audioQualityLabels = <String, String>{
    '128k': '128K',
    '192k': '192K',
    '320k': '320K',
    'wav': 'WAV',
    'flac': 'SQ',
    'flac24bit': 'HR',
    'dolby': 'ATMOS',
    'master': 'MASTER',
  };
  static const Map<String, String> audioQualityBadges = <String, String>{
    '128k': '128k',
    '192k': '192k',
    '320k': '320k',
    'wav': 'WAV',
    'flac': 'FLAC',
    'flac24bit': 'Hi-Res',
    'dolby': 'Dolby',
    'master': 'Master',
  };
  static const Map<String, bool> audioQualityDownloadable = <String, bool>{
    '128k': true,
    '192k': false,
    '320k': true,
    'wav': false,
    'flac': true,
    'flac24bit': true,
    'dolby': false,
    'master': false,
  };
  static const Map<String, String> audioQualityExts = <String, String>{
    '128k': 'mp3',
    '192k': 'mp3',
    '320k': 'mp3',
    'wav': 'wav',
    'flac': 'flac',
    'flac24bit': 'flac',
    'dolby': 'flac',
    'master': 'flac',
  };
  static const Map<String, List<String>> audioQualityFallbackOrders =
      <String, List<String>>{
        '128k': <String>['128k'],
        '192k': <String>['192k', '128k'],
        '320k': <String>['320k', '128k'],
        'wav': <String>['wav', '320k', '128k'],
        'flac': <String>['flac', '320k', '128k'],
        'flac24bit': <String>['flac24bit', 'flac', '320k', '128k'],
        'dolby': <String>['dolby', 'flac24bit', 'flac', '320k', '128k'],
        'master': <String>['master', 'flac24bit', 'flac', '320k', '128k'],
      };
  static const List<String> loopModes = <String>[
    'listLoop',
    'random',
    'list',
    'singleLoop',
    'none',
  ];
  static const List<String> downloadTaskStatuses = <String>[
    'queued',
    'resolving',
    'downloading',
    'paused',
    'waiting_wifi',
    'failed',
  ];
  static const List<String> queueBuckets = <String>[
    'main',
    'up_next',
  ];
  static const List<String> queueOriginKinds = <String>[
    'library',
    'online_playlist',
    'chart',
    'search',
    'roam',
    'download',
    'manual',
  ];

  static const int minTrackDurationSec = 45;
  static const int defaultMinBytesPerSec = 6500;
  static const Map<String, int> platformMinBytesPerSec = <String, int>{
    'tx': 10000,
    'kg': 9500,
    'kw': 9500,
    'mg': 8500,
    'wy': 6500,
  };
  static const List<String> allowedExactMimes = <String>[
    'application/octet-stream',
    'application/ogg',
    'video/mp4',
  ];
  static const int fallbackTailMoovBytes = 262144;
  static const int maxTailMoovBytes = 2097152;

  static const int sourceHalfLifeMs = 604800000;
  static const int sourceRecentHalfLifeMs = 1800000;
  static const double sourceExplorationWeight = 0.18;
  static const int sourceExplorationSampleLimit = 3;
  static const int sourceBaseCooldownMs = 30000;
  static const int sourceMaxCooldownMs = 7200000;
  static const int sourceLatencyTargetMs = 5000;
  static const double sourceLatencyPercentile = 0.9;
  static const List<int> sourceBackoffMultipliers = <int>[1, 4, 20, 60, 240];
  static const double sourceConsecutiveFailureDecay = 0.72;
  static const int sourceConsecutiveFailureCap = 5;
  static const double sourceFastBlendMinAttempts = 0.25;
  static const double sourceFastBlendMaxWeight = 0.45;
  static const double sourceFastBlendFullAttempts = 2.5;

  static const int perPlatformHotCommentLimit = 20;
  static const int aggregatedHotCommentLimit = 50;
  static const int platformCommentTimeoutMs = 6000;

  static const int roamDecayDefaultHalfLifeDays = 30;
  static const double roamDecayFallbackWeight = 0.35;
  static const Map<String, Map<String, double>> roamRouteQuotas =
      <String, Map<String, double>>{
        'default': <String, double>{
          'cooccur': 0.45,
          'simi_song': 0.1,
          'familiar': 0.18,
          'artist_deep': 0.08,
          'tag_explore': 0.14,
          'cold_start': 0.05,
        },
        'familiar': <String, double>{
          'cooccur': 0.25,
          'simi_song': 0.05,
          'familiar': 0.48,
          'artist_deep': 0.17,
          'tag_explore': 0.05,
          'cold_start': 0.0,
        },
        'explore': <String, double>{
          'cooccur': 0.48,
          'simi_song': 0.12,
          'familiar': 0.0,
          'artist_deep': 0.08,
          'tag_explore': 0.27,
          'cold_start': 0.05,
        },
        'seed': <String, double>{
          'cooccur': 0.62,
          'simi_song': 0.18,
          'familiar': 0.0,
          'artist_deep': 0.12,
          'tag_explore': 0.08,
          'cold_start': 0.0,
        },
      };

  static const List<String> downloadableQualities = <String>[
    '128k',
    '320k',
    'flac',
    'flac24bit',
  ];
  static const List<String> downloadFallbackOrderDesc = <String>[
    'flac24bit',
    'flac',
    '320k',
    '128k',
  ];
}
