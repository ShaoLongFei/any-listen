// GENERATED FROM packages/shared/contracts/constants.json — DO NOT EDIT DIRECTLY

class ContractConstants {
  const ContractConstants._();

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
