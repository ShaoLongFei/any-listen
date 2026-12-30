import 'dart:async';
import 'dart:math' as math;

import '../catalog/catalog_engine.dart';
import '../contracts/generated_constants.dart';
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

const List<String> _kVersionChars = [
  'instrumental',
  'inst',
  'karaoke',
  'backing track',
  'minus one',
  'minus vocal',
  'no vocal',
  'off vocal',
  'vocal removed',
  '伴奏',
  '伴唱',
  '卡拉ok',
  '纯音乐',
  '无人声',
  '去人声',
  '消音',
  'live',
  'concert',
  'tour',
  'festival',
  'stage',
  'session',
  '现场',
  '演唱会',
  '巡演',
  '音乐会',
  'cover',
  'tribute',
  'rendition',
  'remake',
  '翻唱',
  '致敬',
  '改编',
  'remix',
  'mix',
  'club',
  'dance',
  'extended',
  'house',
  'edm',
  'dj',
  'dub',
  'trap',
  '混音',
  '重混',
  '电音',
  'acoustic',
  'unplugged',
  'stripped',
  '原声',
  '不插电',
  'demo',
  '小样',
  '试听',
  'slowed',
  'sped up',
  'speed up',
  'nightcore',
  '慢速',
  '加速',
  '变速',
  'piano',
  'guitar',
  'orchestra',
  'symphony',
  'violin',
  '钢琴',
  '吉他',
  '管弦乐',
  '小提琴',
];

final RegExp _kPunctuationRegex =
    RegExp(r"""[\s'.,，&"、()（）`~\-<>|\/\]\[!！]""");
final RegExp _kSingerSplitRegex = RegExp(r'[、/&,]');

String _filterStr(String input) => input.replaceAll(_kPunctuationRegex, '').toLowerCase();

String _sortSingers(String singer) {
  if (!_kSingerSplitRegex.hasMatch(singer)) return singer.trim();
  final parts = singer
      .split(_kSingerSplitRegex)
      .map((s) => s.trim())
      .where((s) => s.isNotEmpty)
      .toList()
    ..sort();
  return parts.join('、');
}

int _intervalSeconds(String? interval) {
  if (interval == null || !interval.contains(':')) return 0;
  final parts = interval.split(':');
  var total = 0;
  var unit = 1;
  for (var i = parts.length - 1; i >= 0; i--) {
    final v = int.tryParse(parts[i].trim()) ?? 0;
    total += v * unit;
    unit *= 60;
  }
  return total;
}

/// Picks the best matching track from cross-platform search results,
/// mirroring `packages/shared/app/modules/resources/search/music.ts`.
MusicTrack? matchBestTrackCandidate(MusicTrack target, List<MusicTrack> candidates) {
  if (candidates.isEmpty) return null;

  final fName = _filterStr(target.name);
  final fSinger = _filterStr(_sortSingers(target.singer));
  final fAlbum = _filterStr(target.albumName);
  final fInterval = _intervalSeconds(target.interval);

  bool intervalMatches(int candSec) {
    if (fInterval <= 0 || candSec <= 0) return true;
    return (fInterval - candSec).abs() <= 5;
  }

  bool versionMatches(String candName) {
    for (final v in _kVersionChars) {
      if (candName.contains(v) != fName.contains(v)) return false;
    }
    return true;
  }

  bool nameIncludes(String candName) {
    if (candName.isEmpty || fName.isEmpty) return false;
    return (fName.contains(candName) || candName.contains(fName)) &&
        versionMatches(candName);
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
    final cSec = _intervalSeconds(cand.interval);
    if (!intervalMatches(cSec)) continue;
    final cName = _filterStr(cand.name);
    final cSinger = _filterStr(_sortSingers(cand.singer));
    final cAlbum = _filterStr(cand.albumName);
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
    if (entry.fSinger == fSinger && nameIncludes(entry.fName)) {
      return entry.track;
    }
  }
  for (final entry in valid) {
    if (albumMatches(entry.fAlbum) &&
        singerIncludes(entry.fSinger) &&
        nameIncludes(entry.fName)) {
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
    final normName = _filterStr(track.name);
    final normSinger = _filterStr(_sortSingers(track.singer));
    return '${track.source}::${track.musicId}::$normName::$normSinger';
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
    for (final batch in results) {
      if (batch != null && batch.list.isNotEmpty) {
        batches.add(batch);
        counts[batch.source] = math.min(batch.list.length, perPlatformLimit);
      }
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

  Future<PlatformCommentBatch?> _fetchOnePlatform(
    String platform,
    MusicTrack sourceTrack,
  ) async {
    try {
      return await () async {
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
        );
        if (list.isEmpty) return null;
        return PlatformCommentBatch(source: platform, list: list);
      }()
          .timeout(platformTimeout);
    } catch (_) {
      return null;
    }
  }
}
