import 'package:dio/dio.dart';

import '../catalog/catalog_engine.dart';
import '../models/music_models.dart';
import '../utils/cover_url_utils.dart';
import '../net/network_probe.dart';
import '../sources/source_racer.dart';

/// Cross-platform same-song matcher and catalog fallback lookup for playback
/// alternatives and missing album artwork.
class CrossPlatformTrackMatcher {
  CrossPlatformTrackMatcher({
    required this.catalog,
    this.networkProbe,
  });

  final CatalogEngine catalog;
  final NetworkProbeService? networkProbe;

  static const List<String> _allPlatforms = ['wy', 'kw', 'tx', 'kg'];
  static final RegExp _bracketTagsRe = RegExp(r'[\(\[（【][^)\]）】]*[\)\]）】]');
  static final RegExp _whitespaceRe = RegExp(r'\s+');
  static final RegExp _punctuationRe =
      RegExp(r"[\s\-_·.,!?'’" '"`~&/\\\\]+');
  static final RegExp _primarySingerSplitRe = RegExp(r'[、,/&]');
  static final RegExp _singerSplitRe = RegExp(r'[、,/&×xX]+');
  static final RegExp _liveVariantRe =
      RegExp(r'(?:\blive\b|现场)', caseSensitive: false);
  static final RegExp _coverVariantRe =
      RegExp(r'(?:\bcover\b|翻唱|翻自)', caseSensitive: false);

  static String stripBracketTags(String input) {
    return input
        .replaceAll(_bracketTagsRe, ' ')
        .replaceAll(_whitespaceRe, ' ')
        .trim();
  }

  static String _normalizeToken(String input) {
    return stripBracketTags(input)
        .toLowerCase()
        .replaceAll(_punctuationRe, '');
  }

  /// Returns true when [candidate] represents the same recording as [original]
  /// across platforms: normalized title match, live/cover variant consistency,
  /// overlapping artist token when both have singers, and duration within ±10s.
  static bool isSameSongCandidate(MusicTrack original, MusicTrack candidate) {
    final origName = _normalizeToken(original.name);
    final candName = _normalizeToken(candidate.name);
    if (origName.isEmpty || candName.isEmpty) return false;

    final origIsLive = _liveVariantRe.hasMatch(original.name);
    final candIsLive = _liveVariantRe.hasMatch(candidate.name);
    final origIsCover = _coverVariantRe.hasMatch(original.name);
    final candIsCover = _coverVariantRe.hasMatch(candidate.name);
    if (origIsLive != candIsLive || origIsCover != candIsCover) {
      return false;
    }

    final nameMatch = origName == candName ||
        (origName.length >= 4 &&
            candName.length >= 4 &&
            (origName.startsWith(candName) || candName.startsWith(origName)));
    if (!nameMatch) return false;

    // Require at least one matching artist token when both tracks have singers.
    final origSingers = original.singer
        .split(_singerSplitRe)
        .map(_normalizeToken)
        .where((s) => s.length >= 2)
        .toSet();
    final candSingers = candidate.singer
        .split(_singerSplitRe)
        .map(_normalizeToken)
        .where((s) => s.length >= 2)
        .toSet();
    if (origSingers.isNotEmpty && candSingers.isNotEmpty) {
      final hasOverlap = origSingers.any(
        (os) => candSingers
            .any((cs) => os == cs || os.contains(cs) || cs.contains(os)),
      );
      if (!hasOverlap) return false;
    }

    // Check duration consistency (±10s tolerance when both have valid durations).
    final d1 = AudioStreamValidator.parseIntervalSeconds(original.interval);
    final d2 = AudioStreamValidator.parseIntervalSeconds(candidate.interval);
    if (d1 > 20 && d2 > 20 && (d1 - d2).abs() > 10) {
      return false;
    }
    return true;
  }

  /// Searches up to 3 alternative platforms concurrently for same-song matches
  /// and returns at most one best candidate per platform.
  Future<List<MusicTrack>> findFallbackCandidates(
    MusicTrack track, {
    CancelToken? cancelToken,
  }) async {
    if (cancelToken?.isCancelled == true) return const [];
    final altPlatforms =
        _allPlatforms.where((p) => p != track.source).take(3).toList();
    if (altPlatforms.isEmpty) return const [];

    final primarySinger =
        track.singer.split(_primarySingerSplitRe).first;
    final cleanQuery = '${stripBracketTags(track.name)} $primarySinger'.trim();
    if (cleanQuery.isEmpty) return const [];

    final searchResults = await Future.wait(
      altPlatforms.map((plat) async {
        try {
          final list = await catalog
              .searchMusic(source: plat, query: cleanQuery, limit: 6)
              .timeout(const Duration(milliseconds: 2200));
          return list
              .where((cand) => isSameSongCandidate(track, cand))
              .toList();
        } catch (_) {
          return const <MusicTrack>[];
        }
      }),
    );
    if (cancelToken?.isCancelled == true) return const [];

    final matches = <MusicTrack>[];
    for (final group in searchResults) {
      if (group.isNotEmpty) matches.add(group.first);
    }
    return matches;
  }

  /// Searches NetEase (`wy`) and QQ (`tx`) for a high-resolution fallback album cover URL.
  Future<String?> searchFallbackCoverUrl(MusicTrack track) async {
    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) {
      return null;
    }
    final primarySinger =
        track.singer.split(_primarySingerSplitRe).first.trim();
    final cleanQuery = '${stripBracketTags(track.name)} $primarySinger'.trim();
    if (cleanQuery.isEmpty) return null;

    // Search alternative platforms in priority order, skipping known-broken CDN placeholders.
    const platforms = ['wy', 'tx', 'kg', 'kw', 'mg'];
    final ordered = [
      ...platforms.where((p) => p != track.source),
      if (platforms.contains(track.source)) track.source,
    ];
    for (final platform in ordered) {
      try {
        final candidates = await catalog
            .searchMusic(source: platform, query: cleanQuery, limit: 6)
            .timeout(const Duration(milliseconds: 2800));
        for (final cand in candidates) {
          final normalized = CoverUrlUtils.normalizeUrl(cand.picUrl);
          if (normalized == null) continue;
          if (isSameSongCandidate(track, cand)) {
            return normalized;
          }
        }
      } catch (_) {
        // Best-effort fallback; try next platform.
      }
    }
    return null;
  }
}
