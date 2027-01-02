import 'dart:async';
import 'dart:math' as math;

import '../catalog/catalog_engine.dart';
import '../contracts/generated_constants.dart';
import '../contracts/track_normalizer.dart';
import '../models/music_models.dart';

const int kPerPlatformHotCommentLimit = ContractConstants.perPlatformHotCommentLimit;
const int kAggregatedHotCommentLimit = ContractConstants.aggregatedHotCommentLimit;
const Duration kPlatformCommentTimeout =
    Duration(milliseconds: ContractConstants.platformCommentTimeoutMs);

class PlatformCommentBatch {
  const PlatformCommentBatch({
    required this.source,
    required this.list,
  });

  final String source;
  final List<MusicCommentItem> list;
}

class _CommentCandidate {
  _CommentCandidate({
    required this.item,
    required this.source,
    required this.likes,
    required this.rankInPlatform,
    required this.order,
  });

  final MusicCommentItem item;
  final String source;
  final int likes;
  final int rankInPlatform;
  final int order;
}

String _normalizeCommentText(String text) {
  return text.replaceAll(RegExp(r'\s+'), ' ').trim();
}

String _dedupTextKey(String text) {
  return _normalizeCommentText(text).toLowerCase();
}

String _withPlatformPrefixId(String source, String rawId, int fallbackIndex) {
  final trimmed = rawId.trim().isEmpty ? '$fallbackIndex' : rawId.trim();
  final prefix = '$source:';
  return trimmed.startsWith(prefix) ? trimmed : '$prefix$trimmed';
}

/// Merge hot comments from multiple platforms (exact parity with `packages/shared/app/modules/resources/commentAggregate.ts`):
/// - Takes up to [perPlatformLimit] (default 20) valid comments from each platform.
/// - Deduplicates identical comment text across platforms, keeping the entry with higher `likedCount`
///   (ties broken in favor of [primarySource]).
/// - Ranks globally by `likedCount` descending and slices Top [maxTotal] (default 50).
List<MusicCommentItem> mergePlatformHotComments(
  List<PlatformCommentBatch> batches, {
  int perPlatformLimit = kPerPlatformHotCommentLimit,
  int maxTotal = kAggregatedHotCommentLimit,
  String primarySource = '',
}) {
  final safePerLimit = math.max(1, perPlatformLimit);
  final safeMaxTotal = math.max(1, maxTotal);

  final byText = <String, _CommentCandidate>{};
  final seenIds = <String>{};
  var order = 0;

  for (final batch in batches) {
    final source = batch.source.isNotEmpty ? batch.source : 'unknown';
    var taken = 0;
    for (var i = 0; i < batch.list.length && taken < safePerLimit; i++) {
      final raw = batch.list[i];
      final cleanText = _normalizeCommentText(raw.text);
      if (cleanText.isEmpty) continue;

      final id = _withPlatformPrefixId(source, raw.id, i);
      if (!seenIds.add(id)) continue;

      final likes = raw.likedCount < 0 ? 0 : raw.likedCount;
      final item = raw.copyWith(
        id: id,
        source: source,
        text: cleanText,
        likedCount: likes,
      );
      final candidate = _CommentCandidate(
        item: item,
        source: source,
        likes: likes,
        rankInPlatform: taken,
        order: order++,
      );
      taken++;

      final textKey = _dedupTextKey(cleanText);
      final existing = byText[textKey];
      if (existing == null) {
        byText[textKey] = candidate;
      } else if (candidate.likes > existing.likes ||
          (candidate.likes == existing.likes &&
              candidate.source == primarySource &&
              existing.source != primarySource)) {
        byText[textKey] = candidate;
      }
    }
  }

  final sorted = byText.values.toList()
    ..sort((a, b) {
      if (b.likes != a.likes) return b.likes.compareTo(a.likes);
      final aPrimary = a.source == primarySource ? 1 : 0;
      final bPrimary = b.source == primarySource ? 1 : 0;
      if (bPrimary != aPrimary) return bPrimary.compareTo(aPrimary);
      final timeDiff = (b.item.timeMs ?? 0) - (a.item.timeMs ?? 0);
      if (timeDiff != 0) return timeDiff;
      if (a.rankInPlatform != b.rankInPlatform) {
        return a.rankInPlatform.compareTo(b.rankInPlatform);
      }
      return a.order.compareTo(b.order);
    });

  return sorted.take(safeMaxTotal).map((e) => e.item).toList();
}

/// Picks the best matching track from cross-platform search results,
/// mirroring `packages/shared/app/modules/resources/search/music.ts`.
MusicTrack? matchBestTrackCandidate(MusicTrack target, List<MusicTrack> candidates) {
  if (candidates.isEmpty) return null;

  final fName = TrackNormalizer.normalizeText(target.name);
  final fSinger = TrackNormalizer.normalizeText(
    TrackNormalizer.sortSingers(target.singer),
  );
  final fAlbum = TrackNormalizer.normalizeText(target.albumName);
  final fInterval = target.durationMs != null
      ? (target.durationMs! / 1000).round()
      : (TrackNormalizer.parseDurationSec(target.interval) ?? 0);
  final targetVersionTags = TrackNormalizer.extractVersionTags(target.name).toSet();

  bool intervalMatches(int candSec) {
    if (fInterval <= 0 || candSec <= 0) return true;
    return TrackNormalizer.isDurationCompatible(
      fInterval,
      candSec,
      toleranceSec: TrackNormalizer.defaultDurationToleranceSec,
    );
  }

  bool versionMatches(String candNameRaw) {
    final candTags = TrackNormalizer.extractVersionTags(candNameRaw).toSet();
    return candTags.length == targetVersionTags.length &&
        candTags.containsAll(targetVersionTags);
  }

  bool nameIncludes(String candName, String candNameRaw) {
    if (candName.isEmpty || fName.isEmpty) return false;
    return (fName.contains(candName) || candName.contains(fName)) &&
        versionMatches(candNameRaw);
  }

  bool singerIncludes(String candSinger) {
    if (fSinger.isEmpty) return true;
    if (candSinger.isEmpty) return false;
    return fSinger.contains(candSinger) || candSinger.contains(fSinger);
  }

  bool albumMatches(String candAlbum) {
    if (fAlbum.isEmpty) return true;
    return fAlbum == candAlbum;
  }

  final valid = <({
    MusicTrack track,
    String fName,
    String fSinger,
    String fAlbum,
    int sec,
  })>[];

  for (final cand in candidates) {
    final cSec = cand.durationMs != null
        ? (cand.durationMs! / 1000).round()
        : (TrackNormalizer.parseDurationSec(cand.interval) ?? 0);
    if (!intervalMatches(cSec)) continue;
    final cName = TrackNormalizer.normalizeText(cand.name);
    final cSinger = TrackNormalizer.normalizeText(
      TrackNormalizer.sortSingers(cand.singer),
    );
    final cAlbum = TrackNormalizer.normalizeText(cand.albumName);
    if (cName == fName && singerIncludes(cSinger)) {
      return cand;
    }
    valid.add((
      track: cand,
      fName: cName,
      fSinger: cSinger,
      fAlbum: cAlbum,
      sec: cSec,
    ));
  }

  for (final entry in valid) {
    if (entry.fSinger == fSinger && nameIncludes(entry.fName, entry.track.name)) {
      return entry.track;
    }
  }
  for (final entry in valid) {
    if (albumMatches(entry.fAlbum) &&
        singerIncludes(entry.fSinger) &&
        nameIncludes(entry.fName, entry.track.name)) {
      return entry.track;
    }
  }
  return null;
}

/// Fetches Top 20 hot comments from each music platform in parallel,
/// deduplicates & sorts globally by `likedCount` descending, and returns Top 50.
class CommentAggregator {
  CommentAggregator({
    required CatalogEngine catalog,
    this.platforms = const ['wy', 'tx', 'kg', 'kw', 'mg'],
    this.perPlatformLimit = kPerPlatformHotCommentLimit,
    this.maxTotal = kAggregatedHotCommentLimit,
    this.platformTimeout = kPlatformCommentTimeout,
  }) : _catalog = catalog;

  final CatalogEngine _catalog;
  final List<String> platforms;
  final int perPlatformLimit;
  final int maxTotal;
  final Duration platformTimeout;

  static const int _cacheTtlMs = 15 * 60 * 1000; // 15 minutes
  final Map<String, AggregatedCommentsResult> _cache = {};
  final Map<String, Future<AggregatedCommentsResult>> _inFlight = {};

  String _cacheKey(MusicTrack track) {
    final fp = TrackNormalizer.trackFingerprint(track.name, track.singer);
    return '${track.trackKey}::$fp';
  }

  AggregatedCommentsResult? peekCached(MusicTrack track) {
    final key = _cacheKey(track);
    final hit = _cache[key];
    if (hit == null) return null;
    if (DateTime.now().millisecondsSinceEpoch - hit.fetchedAtMs > _cacheTtlMs) {
      _cache.remove(key);
      return null;
    }
    return hit;
  }

  Future<AggregatedCommentsResult> fetchAggregatedHotComments(
    MusicTrack track, {
    bool forceRefresh = false,
  }) {
    final key = _cacheKey(track);
    if (!forceRefresh) {
      final cached = peekCached(track);
      if (cached != null) return Future.value(cached);
    }

    final existing = _inFlight[key];
    if (existing != null) return existing;

    final future = _fetchInternal(track).then((res) {
      if (res.list.isNotEmpty) {
        if (_cache.length > 60) {
          _cache.remove(_cache.keys.first);
        }
        _cache[key] = res;
      }
      return res;
    }).whenComplete(() {
      _inFlight.remove(key);
    });

    _inFlight[key] = future;
    return future;
  }

  Future<AggregatedCommentsResult> _fetchInternal(MusicTrack track) async {
    final uniquePlatforms = <String>[];
    // Put track's native platform first, then remaining platforms
    if (platforms.contains(track.source)) {
      uniquePlatforms.add(track.source);
    }
    for (final p in platforms) {
      if (!uniquePlatforms.contains(p)) {
        uniquePlatforms.add(p);
      }
    }

    final results = await Future.wait(
      uniquePlatforms.map((platform) => _fetchOnePlatform(platform, track)),
    );

    final batches = <PlatformCommentBatch>[];
    final counts = <String, int>{};
    var succeededPlatforms = 0;
    var failedPlatforms = 0;
    Object? firstError;
    for (final outcome in results) {
      if (outcome.error != null) {
        failedPlatforms += 1;
        firstError ??= outcome.error;
        continue;
      }
      succeededPlatforms += 1;
      final batch = outcome.batch;
      if (batch != null && batch.list.isNotEmpty) {
        batches.add(batch);
        counts[batch.source] = math.min(batch.list.length, perPlatformLimit);
      }
    }

    if (succeededPlatforms == 0 && failedPlatforms > 0) {
      throw firstError is Exception
          ? firstError
          : Exception(firstError?.toString() ?? '各平台热评加载失败');
    }

    final merged = mergePlatformHotComments(
      batches,
      perPlatformLimit: perPlatformLimit,
      maxTotal: maxTotal,
      primarySource: track.source,
    );

    return AggregatedCommentsResult(
      list: merged,
      platformCounts: counts,
      fetchedAtMs: DateTime.now().millisecondsSinceEpoch,
    );
  }

  Future<({PlatformCommentBatch? batch, Object? error})> _fetchOnePlatform(
    String platform,
    MusicTrack sourceTrack,
  ) async {
    try {
      final batch = await () async {
        final MusicTrack? target;
        if (platform == sourceTrack.source) {
          target = sourceTrack;
        } else {
          final query = '${sourceTrack.name} ${sourceTrack.singer}'.trim();
          if (query.isEmpty) return null;
          final candidates = await _catalog.searchMusic(
            source: platform,
            query: query,
            page: 1,
            limit: 15,
          );
          target = matchBestTrackCandidate(sourceTrack, candidates);
        }
        if (target == null) return null;

        final list = await _catalog.getMusicHotComments(
          target,
          page: 1,
          limit: perPlatformLimit,
          rethrowOnError: true,
        );
        if (list.isEmpty) return null;
        return PlatformCommentBatch(source: platform, list: list);
      }()
          .timeout(platformTimeout);
      return (batch: batch, error: null);
    } catch (e) {
      return (batch: null, error: e);
    }
  }
}
