import '../contracts/generated_constants.dart';
import '../contracts/track_normalizer.dart';
import '../models/music_models.dart';

const List<String> kDefaultPlatformPriority = ContractConstants.platforms;
const int kDefaultDurationToleranceSec =
    TrackNormalizer.defaultDurationToleranceSec;
const int kDefaultRrfK = 12;
const int kPreviewDurationThresholdSec = ContractConstants.minTrackDurationSec;

const Map<String, String> kPlatformShortLabels =
    ContractConstants.platformLabels;

String normalizeSearchText(String? input) =>
    TrackNormalizer.normalizeText(input);

List<String> extractVersionTags(String? name) =>
    TrackNormalizer.extractVersionTags(name);

String normalizeSearchTitle(String? name) =>
    TrackNormalizer.normalizeTitle(name);

List<String> splitSearchArtists(String? singer) =>
    TrackNormalizer.splitArtists(singer);

String primarySearchArtist(String? singer) =>
    TrackNormalizer.primaryArtist(singer);

int? parseDurationSec(String? interval) =>
    TrackNormalizer.parseDurationSec(interval);

bool isDurationCompatible(
  int? a,
  int? b, {
  int toleranceSec = kDefaultDurationToleranceSec,
}) =>
    TrackNormalizer.isDurationCompatible(a, b, toleranceSec: toleranceSec);

int getQualityRank(String? quality) =>
    AudioQuality.fromWire(quality)?.rank ?? 0;

String? formatQualityBadge(String? quality) =>
    AudioQuality.fromWire(quality)?.badge;

String getPlatformShortLabel(String platformId, {String? fallbackName}) {
  final key = platformId.toLowerCase();
  final known = kPlatformShortLabels[key];
  if (known != null) return known;
  if (fallbackName != null && fallbackName.trim().isNotEmpty) {
    return fallbackName.trim();
  }
  return platformId;
}

String? getTrackBestQuality(MusicTrack track) {
  final direct = track.bestQuality;
  if (direct != null) return direct.wireValue;
  final extra = track.platformExtra;
  if (extra is UnknownTrackExtra) {
    final ext = extra.raw['ext']?.toString().trim().toLowerCase() ?? '';
    final bitrateLabel =
        extra.raw['bitrateLabel']?.toString().trim().toLowerCase() ?? '';
    if (bitrateLabel.contains('master')) return AudioQuality.master.wireValue;
    if (bitrateLabel.contains('dolby') || bitrateLabel.contains('atmos')) {
      return AudioQuality.dolby.wireValue;
    }
    if (ext == 'flac' && bitrateLabel.contains('24bit')) {
      return AudioQuality.flac24bit.wireValue;
    }
    if (ext == 'flac') return AudioQuality.flac.wireValue;
    if (ext == 'wav') return AudioQuality.wav.wireValue;
    if (bitrateLabel.contains('320')) return AudioQuality.k320.wireValue;
    if (bitrateLabel.contains('192')) return AudioQuality.k192.wireValue;
    if (bitrateLabel.contains('128')) return AudioQuality.k128.wireValue;
  }
  return null;
}

bool isLikelyPreviewTrack(MusicTrack track, {int? durationSec}) {
  if (track.isPreview) return true;
  final sec = durationSec ??
      (track.durationMs != null ? (track.durationMs! / 1000).round() : null);
  if (sec != null && sec > 0 && sec <= kPreviewDurationThresholdSec) {
    return true;
  }
  return TrackNormalizer.isPreviewTitle(track.name);
}

int _scoreMetadataCompleteness(MusicTrack track, int? durationSec) {
  var score = 0;
  final picUrl = track.picUrl?.trim() ?? '';
  if (picUrl.isNotEmpty) score += 20;
  if (track.albumName.trim().isNotEmpty) score += 15;
  if (durationSec != null) score += 10;
  if (track.singer.trim().isNotEmpty) score += 5;
  if (track.musicId.trim().isNotEmpty) score += 3;
  final year = track.year;
  if (year != null && year > 0) score += 2;
  final qCount = track.qualities.length > 5 ? 5 : track.qualities.length;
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

      final durationSec = track.durationMs != null && track.durationMs! > 0
          ? (track.durationMs! / 1000).round()
          : parseDurationSec(track.interval);
      final bestQuality = getTrackBestQuality(track);
      final qualityRank = getQualityRank(bestQuality);
      final isPreview = isLikelyPreviewTrack(track, durationSec: durationSec);
      final score = (isPreview ? 0 : 1000) +
          qualityRank * 100 +
          _scoreMetadataCompleteness(track, durationSec);

      final priorityIndex =
          priorityMap[source.toLowerCase()] ?? (platformPriority.length + 1);
      final trackUniqueKey = '$source::${track.trackKey}';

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

      final bucket =
          clustersByBaseKey.putIfAbsent(baseKey, () => <_InternalCluster>[]);
      _InternalCluster? matched;
      for (final cluster in bucket) {
        final compatible = cluster.knownDurations.every(
          (d) =>
              isDurationCompatible(d, durationSec, toleranceSec: safeTolerance),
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
    final sortedVariants = List<_InternalVariant>.from(cluster.variants)
      ..sort(_compareVariants);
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
      variants: List<MusicTrack>.unmodifiable(
        sortedVariants.map((v) => v.detail.track),
      ),
      variantDetails: List<AggregatedVariant>.unmodifiable(
        sortedVariants.map((v) => v.detail),
      ),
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
