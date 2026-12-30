import '../models/music_models.dart';

const List<String> kDefaultPlatformPriority = <String>['wy', 'tx', 'kg', 'kw', 'mg'];
const int kDefaultDurationToleranceSec = 5;
const int kDefaultRrfK = 12;
const int kPreviewDurationThresholdSec = 45;

const Map<String, String> kPlatformShortLabels = <String, String>{
  'wy': '网易',
  'tx': 'QQ',
  'kg': '酷狗',
  'kw': '酷我',
  'mg': '咪咕',
};

const Map<String, int> _kQualityRankMap = <String, int>{
  '128k': 1,
  '192k': 2,
  '320k': 3,
  'wav': 4,
  'flac': 5,
  'flac24bit': 6,
  'dolby': 7,
  'master': 8,
};

const List<String> _kQualityDescList = <String>[
  'master',
  'dolby',
  'flac24bit',
  'flac',
  'wav',
  '320k',
  '192k',
  '128k',
];

const Map<String, String> _kQualityBadgeLabels = <String, String>{
  'master': 'Master',
  'dolby': 'Dolby',
  'flac24bit': 'Hi-Res',
  'flac': 'FLAC',
  'wav': 'WAV',
  '320k': '320k',
  '192k': '192k',
  '128k': '128k',
};

final RegExp _kPunctRe = RegExp(r'''[·•・'"`’‘“”\-—_.,!！?？:：;；/\\|&+~～\u2026\s]+''');
final RegExp _kArtistSplitRe = RegExp(
  r'[、/,&；;]+|\s+(?:feat\.?|ft\.?|&|x)\s+',
  caseSensitive: false,
);
final RegExp _kBracketEditorialOrVersionRe = RegExp(
  r'[\s]*[\(\[\【](?:[^)\]\】]*(?:live|现场|演唱会|音乐会|巡演|concert|tour|stage|session|acoustic|unplugged|stripped|不插电|原声版|木吉他|伴奏|纯伴奏|纯音乐|消音|卡拉ok|无人声|去人声|instrumental|inst\.?|karaoke|off\s*vocal|no\s*vocal|minus\s*one|backing\s*track|remix|rmx|club\s*mix|extended\s*mix|mashup|混音|重混|电音|dj|串烧|慢摇|cover|翻唱|翻自|戏腔|demo|小样|试听|完整版|正式版|官方版|原版|女声版|男声版|童声版|吉他版|钢琴版|变速|倍速|加速|降速|慢速|升调|降调|sped\s*up|speed\s*up|slowed|nightcore|remaster(?:ed)?|explicit|official|audio|studio|电影|电视剧|影视|动漫|游戏|插曲|主题曲|片尾曲|片头曲|推广曲|宣传曲|原声带|ost|feat\.?|ft\.?)[^)\]\】]*)[\)\]\】]',
  caseSensitive: false,
);
final RegExp _kDashSuffixRe = RegExp(
  r'\s*[-—]\s*(?:(?:live|现场|演唱会|伴奏|纯音乐|instrumental|inst\.?|acoustic|unplugged|dj|remix|rmx|cover|翻唱|demo|小样|试听|钢琴版|吉他版|完整版|正式版|remaster(?:ed)?).*)$',
  caseSensitive: false,
);
final RegExp _kPreviewTitleRe = RegExp(
  r'(?:试听版?|片段|高潮版|铃声|彩铃)|(?<![a-z])preview(?![a-z])',
  caseSensitive: false,
);
final RegExp _kDigitsOnlyRe = RegExp(r'^\d+$');

class _VersionTagPattern {
  const _VersionTagPattern(this.tag, this.re);
  final String tag;
  final RegExp re;
}

final List<_VersionTagPattern> _kVersionTagPatterns = <_VersionTagPattern>[
  _VersionTagPattern(
    'live',
    RegExp(
      r'(?<![a-z])(?:live|concert|tour|stage|session)(?![a-z])|现场版?|演唱会|音乐会|巡演|ライブ|라이브',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'acoustic',
    RegExp(
      r'(?<![a-z])(?:acoustic|unplugged|stripped)(?![a-z])|不插电|原声弹唱|木吉他版?|(?<!电影|电视|电视剧|影视|动漫|游戏|动画)原声版|アコースティック|어쿠스틱',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'dj',
    RegExp(
      r'(?<![a-z])dj(?![a-z])|车载dj|慢摇|串烧|电音dj',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'remix',
    RegExp(
      r'(?<![a-z])(?:remix|rmx|club\s*mix|extended\s*mix|edm|mashup)(?![a-z])|混音版?|重混|电音版|リミックス|리믹스',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'instrumental',
    RegExp(
      r'(?<![a-z])(?:instrumental|inst\.?|karaoke|off\s*vocal|no\s*vocal|minus\s*one|backing\s*track)(?![a-z])|伴奏|纯伴奏|纯音乐|消音|卡拉ok|无人声|去人声|オフボーカル|インスト|반주',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'cover',
    RegExp(
      r'(?<![a-z])(?:cover|tribute)(?![a-z])|翻唱|翻自|戏腔版|カバー|커버',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'demo',
    RegExp(
      r'(?<![a-z])demo(?![a-z])|小样|试听版?|デモ|데모',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'speed',
    RegExp(
      r'(?<![a-z])(?:sped\s*up|speed\s*up|slowed(?:\s*\+?\s*reverb)?|nightcore)(?![a-z])|(?:0\.\d+x|1\.\d+x|倍速|变速|加速版?|降速版?|慢速版?|升调|降调)',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'piano',
    RegExp(
      r'(?<![a-z])piano\s*(?:ver\.?|version)(?![a-z])|钢琴版|钢琴弹唱',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'guitar',
    RegExp(
      r'(?<![a-z])guitar\s*(?:ver\.?|version)(?![a-z])|吉他版|吉他弹唱',
      caseSensitive: false,
    ),
  ),
  _VersionTagPattern(
    'vocal_gender',
    RegExp(r'女声版|男声版|童声版', caseSensitive: false),
  ),
];

String _foldFullwidth(String input) {
  final buf = StringBuffer();
  for (final rune in input.runes) {
    if (rune >= 0xFF01 && rune <= 0xFF5E) {
      buf.writeCharCode(rune - 0xFEE0);
    } else if (rune == 0x3000) {
      buf.writeCharCode(0x0020);
    } else {
      buf.writeCharCode(rune);
    }
  }
  return buf.toString();
}

String normalizeSearchText(String? input) {
  if (input == null || input.isEmpty) return '';
  return _foldFullwidth(input).toLowerCase().replaceAll(_kPunctRe, '').trim();
}

List<String> extractVersionTags(String? name) {
  if (name == null || name.isEmpty) return const <String>[];
  final folded = _foldFullwidth(name);
  final tags = <String>[];
  for (final entry in _kVersionTagPatterns) {
    if (entry.re.hasMatch(folded)) {
      tags.add(entry.tag);
    }
  }
  return tags;
}

String normalizeSearchTitle(String? name) {
  if (name == null || name.isEmpty) return '';
  final folded = _foldFullwidth(name);
  final stripped = folded
      .replaceAll(_kBracketEditorialOrVersionRe, '')
      .replaceAll(_kDashSuffixRe, '');
  final norm = normalizeSearchText(stripped);
  return norm.isNotEmpty ? norm : normalizeSearchText(folded);
}

List<String> splitSearchArtists(String? singer) {
  if (singer == null || singer.isEmpty) return const <String>[];
  return _foldFullwidth(singer)
      .split(_kArtistSplitRe)
      .map((s) => s.trim())
      .where((s) => s.isNotEmpty)
      .toList();
}

String primarySearchArtist(String? singer) {
  final parts = splitSearchArtists(singer);
  return normalizeSearchText(parts.isNotEmpty ? parts.first : (singer ?? ''));
}

int? parseDurationSec(String? interval) {
  if (interval == null) return null;
  final trimmed = interval.trim();
  if (trimmed.isEmpty) return null;
  final parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  var total = 0;
  for (final part in parts) {
    final p = part.trim();
    if (!_kDigitsOnlyRe.hasMatch(p)) return null;
    total = total * 60 + int.parse(p);
  }
  return total > 0 ? total : null;
}

bool isDurationCompatible(
  int? a,
  int? b, {
  int toleranceSec = kDefaultDurationToleranceSec,
}) {
  if (a == null || b == null) return true;
  return (a - b).abs() <= toleranceSec;
}

int getQualityRank(String? quality) {
  if (quality == null || quality.isEmpty) return 0;
  return _kQualityRankMap[quality] ?? 0;
}

String? formatQualityBadge(String? quality) {
  if (quality == null || quality.isEmpty) return null;
  return _kQualityBadgeLabels[quality];
}

String getPlatformShortLabel(String platformId, {String? fallbackName}) {
  final key = platformId.toLowerCase();
  final known = kPlatformShortLabels[key];
  if (known != null) return known;
  if (fallbackName != null && fallbackName.trim().isNotEmpty) {
    return fallbackName.trim();
  }
  return platformId;
}

String? _inferQualityFromFileMeta(String? ext, String? bitrateLabel) {
  final lowerExt = ext?.trim().toLowerCase() ?? '';
  final lowerBitrate = bitrateLabel?.trim().toLowerCase() ?? '';
  if (lowerBitrate.isNotEmpty && _kQualityRankMap.containsKey(lowerBitrate)) {
    return lowerBitrate;
  }
  if (lowerExt == 'flac') {
    if (lowerBitrate.contains('24')) return 'flac24bit';
    return 'flac';
  }
  if (lowerExt == 'wav') return 'wav';
  if (lowerBitrate.contains('320')) return '320k';
  if (lowerBitrate.contains('192')) return '192k';
  if (lowerBitrate.contains('128')) return '128k';
  return null;
}

String? getTrackBestQuality(MusicTrack track) {
  if (track.qualitys.isNotEmpty) {
    for (final q in _kQualityDescList) {
      if (track.qualitys.containsKey(q)) return q;
    }
  }
  final ext = track.extraMeta['ext']?.toString();
  final bitrateLabel = track.extraMeta['bitrateLabel']?.toString();
  return _inferQualityFromFileMeta(ext, bitrateLabel);
}

bool isLikelyPreviewTrack(MusicTrack track, {int? durationSec}) {
  final extra = track.extraMeta;
  if (extra['isPreview'] == true ||
      extra['preview'] == true ||
      extra['isTrial'] == true ||
      extra['trial'] == true ||
      extra['pay'] == 'preview') {
    return true;
  }
  final sec = durationSec ?? parseDurationSec(track.interval);
  if (sec != null && sec > 0 && sec <= kPreviewDurationThresholdSec) {
    return true;
  }
  return _kPreviewTitleRe.hasMatch(_foldFullwidth(track.name));
}

int _scoreMetadataCompleteness(MusicTrack track, int? durationSec) {
  var score = 0;
  final picUrl = track.picUrl?.trim() ?? '';
  if (picUrl.isNotEmpty) score += 20;
  if (track.albumName.trim().isNotEmpty) score += 15;
  if (durationSec != null) score += 10;
  if (track.singer.trim().isNotEmpty) score += 5;
  if (track.musicId.trim().isNotEmpty) score += 3;
  final year = track.extraMeta['year'];
  if (year is num && year > 0) score += 2;
  final qCount = track.qualitys.length > 5 ? 5 : track.qualitys.length;
  score += qCount * 2;
  return score;
}

class PlatformSearchBatch {
  const PlatformSearchBatch({
    required this.source,
    required this.list,
  });

  final String source;
  final List<MusicTrack> list;
}

class AggregatedVariant {
  const AggregatedVariant({
    required this.track,
    required this.source,
    required this.rank,
    required this.bestQuality,
    required this.qualityRank,
    required this.durationSec,
    required this.isPreview,
    required this.score,
  });

  final MusicTrack track;
  final String source;
  final int rank;
  final String? bestQuality;
  final int qualityRank;
  final int? durationSec;
  final bool isPreview;
  final int score;
}

class AggregatedTrackGroup {
  const AggregatedTrackGroup({
    required this.groupKey,
    required this.canonical,
    required this.platforms,
    required this.bestQuality,
    required this.variants,
    required this.variantDetails,
    required this.normalizedTitle,
    required this.normalizedArtist,
    required this.versionTags,
    required this.bestRank,
    required this.relevanceScore,
  });

  final String groupKey;
  final MusicTrack canonical;
  final List<String> platforms;
  final String? bestQuality;
  final List<MusicTrack> variants;
  final List<AggregatedVariant> variantDetails;
  final String normalizedTitle;
  final String normalizedArtist;
  final List<String> versionTags;
  final int bestRank;
  final double relevanceScore;
}

class _InternalVariant {
  const _InternalVariant({
    required this.detail,
    required this.inputOrder,
    required this.platformPriorityIndex,
  });

  final AggregatedVariant detail;
  final int inputOrder;
  final int platformPriorityIndex;
}

class _InternalCluster {
  _InternalCluster({
    required this.baseKey,
    required this.normalizedTitle,
    required this.normalizedArtist,
    required this.versionTags,
    required this.firstInputOrder,
  });

  final String baseKey;
  final String normalizedTitle;
  final String normalizedArtist;
  final List<String> versionTags;
  final int firstInputOrder;
  final List<int> knownDurations = <int>[];
  final List<_InternalVariant> variants = <_InternalVariant>[];
  final Set<String> seenTrackKeys = <String>{};
}

class _RankedGroup {
  const _RankedGroup({
    required this.group,
    required this.bestQualityRank,
    required this.canonicalScore,
    required this.firstInputOrder,
  });

  final AggregatedTrackGroup group;
  final int bestQualityRank;
  final int canonicalScore;
  final int firstInputOrder;
}

int _compareVariants(_InternalVariant a, _InternalVariant b) {
  if (b.detail.score != a.detail.score) {
    return b.detail.score.compareTo(a.detail.score);
  }
  if (b.detail.qualityRank != a.detail.qualityRank) {
    return b.detail.qualityRank.compareTo(a.detail.qualityRank);
  }
  if (a.platformPriorityIndex != b.platformPriorityIndex) {
    return a.platformPriorityIndex.compareTo(b.platformPriorityIndex);
  }
  if (a.detail.rank != b.detail.rank) {
    return a.detail.rank.compareTo(b.detail.rank);
  }
  if (a.inputOrder != b.inputOrder) {
    return a.inputOrder.compareTo(b.inputOrder);
  }
  return a.detail.track.id.compareTo(b.detail.track.id);
}

List<AggregatedTrackGroup> aggregateSearchResults(
  List<PlatformSearchBatch> batches, {
  List<String> platformPriority = kDefaultPlatformPriority,
  int durationToleranceSec = kDefaultDurationToleranceSec,
  int rrfK = kDefaultRrfK,
}) {
  final priorityMap = <String, int>{};
  for (var i = 0; i < platformPriority.length; i++) {
    priorityMap[platformPriority[i].toLowerCase()] = i;
  }
  final safeTolerance = durationToleranceSec < 0 ? 0 : durationToleranceSec;
  final safeRrfK = rrfK < 1 ? 1 : rrfK;

  final clustersByBaseKey = <String, List<_InternalCluster>>{};
  final allClusters = <_InternalCluster>[];
  var inputOrder = 0;

  for (final batch in batches) {
    final batchSource = batch.source;
    for (var rank = 0; rank < batch.list.length; rank++) {
      final track = batch.list[rank];
      if (track.name.isEmpty) continue;

      final source = (track.source.isNotEmpty
              ? track.source
              : (batchSource.isNotEmpty ? batchSource : 'unknown'))
          .trim();
      final normTitle = normalizeSearchTitle(track.name);
      final normArtist = primarySearchArtist(track.singer);
      final versionTags = extractVersionTags(track.name);
      final versionSig = versionTags.join('+');
      final safeTitle = normTitle.isNotEmpty ? normTitle : 'id:${track.id}';
      final baseKey = '$safeTitle|$normArtist|$versionSig';

      final durationSec = parseDurationSec(track.interval);
      final bestQuality = getTrackBestQuality(track);
      final qualityRank = getQualityRank(bestQuality);
      final isPreview = isLikelyPreviewTrack(track, durationSec: durationSec);
      final score =
          (isPreview ? 0 : 1000) + qualityRank * 100 + _scoreMetadataCompleteness(track, durationSec);

      final priorityIndex = priorityMap[source.toLowerCase()] ?? (platformPriority.length + 1);
      final trackUniqueKey = '$source::${track.id}';

      final variant = _InternalVariant(
        detail: AggregatedVariant(
          track: track,
          source: source,
          rank: rank,
          bestQuality: bestQuality,
          qualityRank: qualityRank,
          durationSec: durationSec,
          isPreview: isPreview,
          score: score,
        ),
        inputOrder: inputOrder++,
        platformPriorityIndex: priorityIndex,
      );

      final bucket = clustersByBaseKey.putIfAbsent(baseKey, () => <_InternalCluster>[]);
      _InternalCluster? matched;
      for (final cluster in bucket) {
        final compatible = cluster.knownDurations.every(
          (d) => isDurationCompatible(d, durationSec, toleranceSec: safeTolerance),
        );
        if (compatible) {
          matched = cluster;
          break;
        }
      }

      if (matched == null) {
        matched = _InternalCluster(
          baseKey: baseKey,
          normalizedTitle: safeTitle,
          normalizedArtist: normArtist,
          versionTags: versionTags,
          firstInputOrder: variant.inputOrder,
        );
        bucket.add(matched);
        allClusters.add(matched);
      }

      if (matched.seenTrackKeys.contains(trackUniqueKey)) continue;
      matched.seenTrackKeys.add(trackUniqueKey);
      if (durationSec != null) {
        matched.knownDurations.add(durationSec);
      }
      matched.variants.add(variant);
    }
  }

  final ranked = <_RankedGroup>[];
  for (var clusterIdx = 0; clusterIdx < allClusters.length; clusterIdx++) {
    final cluster = allClusters[clusterIdx];
    final sortedVariants = List<_InternalVariant>.from(cluster.variants)..sort(_compareVariants);
    final canonical = sortedVariants.first.detail.track;

    final platforms = <String>[];
    final seenPlatforms = <String>{};
    final bestRankByPlatform = <String, int>{};

    String? bestQuality;
    var bestQualityRank = 0;
    var bestRank = 1 << 30;

    for (final v in sortedVariants) {
      final src = v.detail.source;
      if (seenPlatforms.add(src)) {
        platforms.add(src);
      }
      final prevRank = bestRankByPlatform[src];
      if (prevRank == null || v.detail.rank < prevRank) {
        bestRankByPlatform[src] = v.detail.rank;
      }
      if (v.detail.rank < bestRank) {
        bestRank = v.detail.rank;
      }
      if (v.detail.qualityRank > bestQualityRank) {
        bestQualityRank = v.detail.qualityRank;
        bestQuality = v.detail.bestQuality;
      }
    }

    var relevanceScore = 0.0;
    for (final platformRank in bestRankByPlatform.values) {
      relevanceScore += 1.0 / (safeRrfK + platformRank);
    }

    final durationTag = cluster.knownDurations.isNotEmpty
        ? cluster.knownDurations.reduce((a, b) => a < b ? a : b).toString()
        : 'u$clusterIdx';

    final group = AggregatedTrackGroup(
      groupKey: '${cluster.baseKey}#$durationTag',
      canonical: canonical,
      platforms: List<String>.unmodifiable(platforms),
      bestQuality: bestQuality,
      variants: List<MusicTrack>.unmodifiable(sortedVariants.map((v) => v.detail.track)),
      variantDetails: List<AggregatedVariant>.unmodifiable(sortedVariants.map((v) => v.detail)),
      normalizedTitle: cluster.normalizedTitle,
      normalizedArtist: cluster.normalizedArtist,
      versionTags: List<String>.unmodifiable(cluster.versionTags),
      bestRank: bestRank == (1 << 30) ? 0 : bestRank,
      relevanceScore: relevanceScore,
    );

    ranked.add(
      _RankedGroup(
        group: group,
        bestQualityRank: bestQualityRank,
        canonicalScore: sortedVariants.first.detail.score,
        firstInputOrder: cluster.firstInputOrder,
      ),
    );
  }

  ranked.sort((a, b) {
    final relDiff = b.group.relevanceScore - a.group.relevanceScore;
    if (relDiff.abs() > 1e-12) {
      return relDiff > 0 ? 1 : -1;
    }
    if (a.group.bestRank != b.group.bestRank) {
      return a.group.bestRank.compareTo(b.group.bestRank);
    }
    if (b.group.platforms.length != a.group.platforms.length) {
      return b.group.platforms.length.compareTo(a.group.platforms.length);
    }
    if (b.bestQualityRank != a.bestQualityRank) {
      return b.bestQualityRank.compareTo(a.bestQualityRank);
    }
    if (b.canonicalScore != a.canonicalScore) {
      return b.canonicalScore.compareTo(a.canonicalScore);
    }
    if (a.firstInputOrder != b.firstInputOrder) {
      return a.firstInputOrder.compareTo(b.firstInputOrder);
    }
    return a.group.groupKey.compareTo(b.group.groupKey);
  });

  return ranked.map((r) => r.group).toList();
}

List<AggregatedTrackGroup> aggregateTrackList(
  List<MusicTrack> tracks, {
  List<String> platformPriority = kDefaultPlatformPriority,
  int durationToleranceSec = kDefaultDurationToleranceSec,
  int rrfK = kDefaultRrfK,
}) {
  final bySource = <String, List<MusicTrack>>{};
  for (final track in tracks) {
    final src = track.source.isNotEmpty ? track.source : 'unknown';
    bySource.putIfAbsent(src, () => <MusicTrack>[]).add(track);
  }
  final batches = bySource.entries
      .map((e) => PlatformSearchBatch(source: e.key, list: e.value))
      .toList();
  return aggregateSearchResults(
    batches,
    platformPriority: platformPriority,
    durationToleranceSec: durationToleranceSec,
    rrfK: rrfK,
  );
}
