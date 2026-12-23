import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';

import '../cache/audio_cache_proxy.dart';
import '../catalog/catalog_engine.dart';
import '../comments/comment_aggregator.dart';
import '../models/music_models.dart';
import '../sources/lx_source_sandbox.dart';
import '../sources/source_racer.dart';
import '../sources/source_scorer.dart';
import '../storage/mobile_database.dart';
import 'prefetch_scheduler.dart';

class ResolvedPlayableMedia {
  const ResolvedPlayableMedia({
    required this.uri,
    required this.cacheKey,
    required this.quality,
    required this.fromCache,
    this.localFile,
    this.sourceName,
  });

  final Uri uri;
  final String cacheKey;
  final String quality;
  final bool fromCache;
  final File? localFile;
  final String? sourceName;
}

/// Coordinates local cache lookup, desktop-aligned multi-wave hedged source racing
/// (Wave 1: 3 primary + 2 hedged fallback; Wave 2 & 3: full pool exhaustion across remaining sources),
/// local Range caching proxy, lyrics lookup, and eager queue/Roam prefetch.
class TrackResolver {
  TrackResolver({
    required this.db,
    required this.catalog,
    required this.sourcePool,
    required this.scorer,
    required this.racer,
    required this.cacheProxy,
    this.commentAggregator,
    this.onLog,
  }) {
    scheduler = PrefetchScheduler(
      prefetchAudio: prefetchTrack,
      prefetchAssets: _prefetchTrackAssets,
      maxConcurrentAudio: 5,
      maxConcurrentAssets: 4,
    );
  }

  static const int urgentPrimaryLimit = 6;
  static const int urgentHedgeLimit = 4;
  static const Duration urgentHedgeDelay = Duration(milliseconds: 350);
  static const int backgroundPrimaryLimit = 3;
  static const int backgroundHedgeLimit = 2;
  static const int queuePrefetchLookahead = 15;

  final MobileDatabase db;
  final CatalogEngine catalog;
  final LxSourcePool sourcePool;
  final SourceScorer scorer;
  final SourceRacer racer;
  final AudioCacheProxy cacheProxy;
  final CommentAggregator? commentAggregator;
  final void Function(String level, String message)? onLog;
  late final PrefetchScheduler scheduler;

  final Set<String> _prefetchInFlight = {};
  final Map<String, Future<ResolvedPlayableMedia>> _inFlightAudio = {};
  final Map<String, int> _unplayableUntilMs = {};
  final Map<String, ({String url, String sourceId, int expiresAtMs})> _urlMemCache = {};
  final Set<String> _urlPreResolveInFlight = {};
  final List<MusicTrack> _urlPreResolveQueue = [];
  int _activeUrlPreResolves = 0;
  static const int _unplayableTtlMs = 5 * 60 * 1000;
  static const int _urlCacheTtlMs = 10 * 60 * 1000;
  static const int _maxConcurrentUrlPreResolves = 4;

  String get preferredQuality => db.getSetting('preferred_quality') ?? '128k';

  ({String url, String sourceId})? _getCachedPlayUrl(String trackId, String quality) {
    final key = '$trackId::$quality';
    final now = DateTime.now().millisecondsSinceEpoch;
    final mem = _urlMemCache[key];
    if (mem != null) {
      if (now < mem.expiresAtMs) {
        return (url: mem.url, sourceId: mem.sourceId);
      }
      _urlMemCache.remove(key);
    }
    final persisted = db.getCachedMusicUrl(key, maxAgeMs: _urlCacheTtlMs);
    if (persisted != null) {
      _urlMemCache[key] = (
        url: persisted.url,
        sourceId: persisted.sourceId,
        expiresAtMs: now + _urlCacheTtlMs,
      );
      return persisted;
    }
    return null;
  }

  void _saveCachedPlayUrl(String trackId, String quality, String url, String sourceId) {
    final key = '$trackId::$quality';
    if (_urlMemCache.length > 300) {
      _urlMemCache.remove(_urlMemCache.keys.first);
    }
    _urlMemCache[key] = (
      url: url,
      sourceId: sourceId,
      expiresAtMs: DateTime.now().millisecondsSinceEpoch + _urlCacheTtlMs,
    );
    db.saveCachedMusicUrl(key, url, sourceId);
  }

  void _evictCachedPlayUrl(String trackId, String quality) {
    final key = '$trackId::$quality';
    _urlMemCache.remove(key);
    db.deleteCachedMusicUrl(key);
  }

  /// Returns true if [track] already has a complete local cache file or an active
  /// stream-while-cache download ready for zero-latency playback.
  bool hasInstantCache(MusicTrack track, {String? desiredQuality}) {
    final tiers = _fallbackTiersFor(desiredQuality ?? preferredQuality);
    for (final q in tiers) {
      final key = AudioCacheProxy.cacheKey(track.id, q);
      if (cacheProxy.getCompleteFile(key) != null || cacheProxy.isDownloading(key)) {
        return true;
      }
    }
    return false;
  }

  /// Returns true if [trackId] recently exhausted all LX sources (within 5 minutes).
  bool isRecentlyUnplayable(String trackId) {
    final until = _unplayableUntilMs[trackId];
    if (until == null) return false;
    if (DateTime.now().millisecondsSinceEpoch >= until) {
      _unplayableUntilMs.remove(trackId);
      return false;
    }
    return true;
  }

  void _markUnplayable(String trackId) {
    _unplayableUntilMs[trackId] = DateTime.now().millisecondsSinceEpoch + _unplayableTtlMs;
    if (_unplayableUntilMs.length > 300) {
      _unplayableUntilMs.remove(_unplayableUntilMs.keys.first);
    }
  }

  List<String> _fallbackTiersFor(String requested) {
    final idx = kQualityOrder.indexOf(requested);
    final tiers = <String>[requested];
    if (idx > 0) {
      for (final candidate in const ['320k', '128k']) {
        final cIdx = kQualityOrder.indexOf(candidate);
        if (cIdx < idx && !tiers.contains(candidate)) {
          tiers.add(candidate);
        }
      }
    }
    return tiers;
  }

  Future<ResolvedPlayableMedia> resolveForPlayback(
    MusicTrack track, {
    String? desiredQuality,
    CancelToken? cancelToken,
    bool allowNegativeCache = false,
  }) async {
    final requestedQuality = desiredQuality ?? preferredQuality;
    final tiers = _fallbackTiersFor(requestedQuality);

    // 1. Offline-first direct file or in-flight prefetch stream hit across requested/fallback tiers
    for (final q in tiers) {
      final key = AudioCacheProxy.cacheKey(track.id, q);
      final completeFile = cacheProxy.getCompleteFile(key);
      if (completeFile != null) {
        _unplayableUntilMs.remove(track.id);
        cacheProxy.setPinnedKey(key);
        onLog?.call('info', '[resolver] cache hit ${track.name} ($q)');
        return ResolvedPlayableMedia(
          uri: Uri.file(completeFile.path),
          cacheKey: key,
          quality: q,
          fromCache: true,
          localFile: completeFile,
          sourceName: '本地缓存',
        );
      }
      if (cacheProxy.isDownloading(key)) {
        _unplayableUntilMs.remove(track.id);
        await cacheProxy.ensureRunning();
        cacheProxy.setPinnedKey(key);
        onLog?.call('info', '[resolver] attach prefetch stream ${track.name} ($q)');
        return ResolvedPlayableMedia(
          uri: Uri.parse('http://127.0.0.1:${cacheProxy.port}/track/$key'),
          cacheKey: key,
          quality: q,
          fromCache: true,
          sourceName: '预取缓存',
        );
      }
    }

    if (allowNegativeCache && isRecentlyUnplayable(track.id)) {
      onLog?.call('info', '[resolver] fast-skip recently unplayable ${track.name}');
      throw Exception('该曲目暂无可用音源 (${track.name})');
    }
    _unplayableUntilMs.remove(track.id);

    // 1b. If a background prefetch race is already resolving this exact track+quality,
    //     join it briefly (up to 700ms) so an already-nearly-done prefetch is reused
    //     without ever letting a slow background wave stall a foreground user click!
    final joinKey = AudioCacheProxy.cacheKey(track.id, requestedQuality);
    final pendingPrefetch = _inFlightAudio[joinKey];
    if (pendingPrefetch != null) {
      try {
        final joined = await pendingPrefetch.timeout(const Duration(milliseconds: 700));
        if (cancelToken?.isCancelled != true) {
          cacheProxy.setPinnedKey(joined.cacheKey);
          onLog?.call('info', '[resolver] joined in-flight prefetch ${track.name} (${joined.quality})');
          return joined;
        }
      } catch (_) {
        // Fall through to full 6+4 urgent race immediately if background race failed or took >700ms
      }
    }

    // 1c. Tier-2 light URL cache hit: skip 1.3s multi-wave QuickJS source racing and
    //     open + validate the pre-resolved direct audio URL straight into stream-while-cache!
    for (final q in tiers) {
      final cachedUrl = _getCachedPlayUrl(track.id, q);
      if (cachedUrl == null) continue;
      try {
        final validated = await racer.openAndValidateUrl(
          sourceId: '${cachedUrl.sourceId}@$q',
          url: cachedUrl.url,
          trackInterval: track.interval,
          cancelToken: cancelToken,
        );
        if (cancelToken?.isCancelled == true) {
          validated.cancelToken.cancel('canceled after url-cache open');
          throw Exception('Race canceled');
        }
        final cacheKey = AudioCacheProxy.cacheKey(track.id, q);
        final proxyUri = await cacheProxy.startCachingStream(cacheKey, validated);
        cacheProxy.setPinnedKey(cacheKey);
        onLog?.call(
          'info',
          '[resolver] url-cache fast-start ${track.name} via ${cachedUrl.sourceId} ($q/${validated.fileType}, ${validated.latencyMs} ms)',
        );
        return ResolvedPlayableMedia(
          uri: proxyUri,
          cacheKey: cacheKey,
          quality: q,
          fromCache: false,
          sourceName: cachedUrl.sourceId,
        );
      } catch (_) {
        if (cancelToken?.isCancelled == true) rethrow;
        // Cached URL expired or rejected: evict immediately and fall back to fresh multi-wave race
        _evictCachedPlayUrl(track.id, q);
      }
    }

    // 2. Yield background prefetch launches while foreground playback resolves
    scheduler.beginUrgentPlayback();
    try {
      await sourcePool.waitUntilPlayable(track.source);
      var poolSources = sourcePool.eligibleSourcesFor(track.source, requestedQuality);
      if (poolSources.isEmpty) {
        await sourcePool.init();
        poolSources = sourcePool.eligibleSourcesFor(track.source, requestedQuality);
      }
      if (poolSources.isEmpty) {
        throw Exception('暂无可用音源支持平台 ${track.source}');
      }

      final triedComposite = <String>{};
      Object? lastError;

      // Multi-wave fallback + cross-platform same-song fallback:
      // Wave 0: 6 immediate primary + 4 hedged sources at 350ms (10-way coverage, 3s timeout)
      // Cross-platform fallback: if Wave 0 exhausted on original platform, search alternative
      //   platforms (wy/kw/tx/kg) for exact same song+singer before grinding leftover weak sources!
      // Wave 1: try any remaining untried sources on original platform at 128k
      for (var wave = 0; wave < 2; wave++) {
        if (cancelToken?.isCancelled == true) {
          throw Exception('Race canceled');
        }
        if (wave > 0) {
          // Before slow Wave 2 on a likely copyright-blocked platform, try cross-platform fallback!
          final crossHit = await _tryCrossPlatformFallback(
            track: track,
            requestedQuality: requestedQuality,
            tiers: tiers,
            cancelToken: cancelToken,
          );
          if (crossHit != null) return crossHit;
          if (cancelToken?.isCancelled == true) {
            throw Exception('Race canceled');
          }
          await sourcePool.init();
          poolSources = sourcePool.eligibleSourcesFor(track.source, requestedQuality);
        }

        final waveSpecs = _buildWaveSpecs(
          track: track,
          poolSources: poolSources,
          requestedQuality: requestedQuality,
          tiers: tiers,
          triedComposite: triedComposite,
          wave: wave,
          urgent: true,
        );
        if (waveSpecs.isEmpty) break;

        for (final spec in waveSpecs) {
          triedComposite.add(spec.sourceId);
        }

        onLog?.call(
          'info',
          '[resolver] wave ${wave + 1} racing ${waveSpecs.map((e) => e.sourceId).join(", ")} for ${track.name}',
        );

        try {
          final winner = await racer.race(
            candidates: waveSpecs,
            trackInterval: track.interval,
            maxConcurrency: waveSpecs.length,
            outerCancel: cancelToken,
            onAttempt: (compositeId, outcome, latencyMs, err) {
              final parts = compositeId.split('@');
              final rawSourceId = parts.first;
              final tier = parts.length > 1 ? parts[1] : requestedQuality;
              scorer.recordAttempt(
                sourceId: rawSourceId,
                platform: track.source,
                quality: tier,
                outcome: outcome,
                latencyMs: latencyMs,
              );
              if (err != null) {
                onLog?.call('warn', '[resolver] $compositeId failed ($latencyMs ms): $err');
              }
            },
          );

          final winnerParts = winner.sourceId.split('@');
          final winnerSource = winnerParts.first;
          final winnerQuality = winnerParts.length > 1 ? winnerParts[1] : requestedQuality;
          final cacheKey = AudioCacheProxy.cacheKey(track.id, winnerQuality);
          _saveCachedPlayUrl(track.id, winnerQuality, winner.url, winnerSource);

          final proxyUri = await cacheProxy.startCachingStream(cacheKey, winner);
          cacheProxy.setPinnedKey(cacheKey);
          onLog?.call(
            'info',
            '[resolver] winner=$winnerSource ($winnerQuality/${winner.fileType}, ${winner.latencyMs} ms)',
          );
          return ResolvedPlayableMedia(
            uri: proxyUri,
            cacheKey: cacheKey,
            quality: winnerQuality,
            fromCache: false,
            sourceName: winnerSource,
          );
        } catch (e) {
          if (cancelToken?.isCancelled == true) rethrow;
          lastError = e;
          onLog?.call('warn', '[resolver] wave ${wave + 1} exhausted for ${track.name}: $e');
        }
      }

      // Final fallback attempt if Wave 0 broke early without entering Wave 1
      if (cancelToken?.isCancelled != true) {
        final crossHit = await _tryCrossPlatformFallback(
          track: track,
          requestedQuality: requestedQuality,
          tiers: tiers,
          cancelToken: cancelToken,
        );
        if (crossHit != null) return crossHit;
      }

      // All waves failed for this specific track: do NOT let one unplayable song
      // leave healthy sources stuck in cooldown for the next track!
      if (triedComposite.isNotEmpty) {
        scorer.releaseTrackWideCooldown(triedComposite, track.source, requestedQuality);
        _markUnplayable(track.id);
      }
      throw lastError ?? Exception('所有音源均未能解析 ${track.name}');
    } finally {
      scheduler.endUrgentPlayback();
      _pumpLightUrlPreResolves();
    }
  }

  /// Desktop-aligned cross-platform same-song fallback (`findMusicAlternatives`):
  /// When the original platform's Wave 1 (10 sources) fails, searches alternative
  /// platforms (`wy`, `kw`, `tx`, `kg`) for an exact same-song + same-singer match,
  /// races its top 5 sources, and caches the audio under the original track's cache key.
  Future<ResolvedPlayableMedia?> _tryCrossPlatformFallback({
    required MusicTrack track,
    required String requestedQuality,
    required List<String> tiers,
    CancelToken? cancelToken,
  }) async {
    if (cancelToken?.isCancelled == true) return null;
    const allPlatforms = ['wy', 'kw', 'tx', 'kg'];
    final altPlatforms = allPlatforms.where((p) => p != track.source).take(3).toList();
    if (altPlatforms.isEmpty) return null;

    final cleanQuery = '${_stripBracketTags(track.name)} ${track.singer.split(RegExp(r"[、,/&]")).first}'
        .trim();
    if (cleanQuery.isEmpty) return null;

    try {
      final searchResults = await Future.wait(
        altPlatforms.map((plat) async {
          try {
            final list = await catalog
                .searchMusic(source: plat, query: cleanQuery, limit: 6)
                .timeout(const Duration(milliseconds: 2200));
            return list.where((cand) => isSameSongCandidate(track, cand)).toList();
          } catch (_) {
            return const <MusicTrack>[];
          }
        }),
      );
      if (cancelToken?.isCancelled == true) return null;

      final matches = <MusicTrack>[];
      for (final group in searchResults) {
        if (group.isNotEmpty) matches.add(group.first);
      }
      if (matches.isEmpty) return null;

      // Race up to 2 best cross-platform matches concurrently (top 4 sources each)
      final specs = <RaceCandidateSpec>[];
      final altBySpecId = <String, MusicTrack>{};
      for (final alt in matches.take(2)) {
        final pool = sourcePool.eligibleSourcesFor(alt.source, requestedQuality);
        if (pool.isEmpty) continue;
        final picked = scorer.selectCandidates(
          candidateSourceIds: pool,
          platform: alt.source,
          quality: requestedQuality,
          limit: 4,
          urgent: true,
          allowCooldownEscape: true,
        );
        for (final s in picked) {
          final cid = '${s.sourceId}@$requestedQuality@${alt.source}';
          altBySpecId[cid] = alt;
          specs.add(
            RaceCandidateSpec(
              sourceId: cid,
              delay: Duration.zero,
              resolveUrl: (_) => sourcePool.getMusicUrl(
                sourceId: s.sourceId,
                track: alt,
                quality: requestedQuality,
                timeout: const Duration(milliseconds: 3200),
              ),
            ),
          );
        }
      }
      if (specs.isEmpty) return null;

      onLog?.call(
        'info',
        '[resolver] cross-platform fallback racing ${specs.length} candidates (${matches.take(2).map((m) => m.source).join(",")}) for ${track.name}',
      );

      final winner = await racer.race(
        candidates: specs,
        trackInterval: track.interval,
        maxConcurrency: specs.length,
        outerCancel: cancelToken,
      );
      if (cancelToken?.isCancelled == true) {
        winner.cancelToken.cancel('canceled after cross-platform win');
        return null;
      }

      final parts = winner.sourceId.split('@');
      final winnerSource = parts.first;
      final winnerQuality = parts.length > 1 ? parts[1] : requestedQuality;
      final altPlatform = parts.length > 2 ? parts[2] : altBySpecId[winner.sourceId]?.source ?? 'alt';
      final cacheKey = AudioCacheProxy.cacheKey(track.id, winnerQuality);
      _saveCachedPlayUrl(track.id, winnerQuality, winner.url, '$winnerSource($altPlatform)');

      final proxyUri = await cacheProxy.startCachingStream(cacheKey, winner);
      cacheProxy.setPinnedKey(cacheKey);
      onLog?.call(
        'info',
        '[resolver] cross-platform winner=${track.source}->$altPlatform:$winnerSource ($winnerQuality/${winner.fileType}, ${winner.latencyMs} ms)',
      );
      return ResolvedPlayableMedia(
        uri: proxyUri,
        cacheKey: cacheKey,
        quality: winnerQuality,
        fromCache: false,
        sourceName: '$winnerSource·换源',
      );
    } catch (e) {
      if (cancelToken?.isCancelled == true) rethrow;
      onLog?.call('warn', '[resolver] cross-platform fallback missed for ${track.name}: $e');
      return null;
    }
  }

  static String _stripBracketTags(String input) {
    return input
        .replaceAll(RegExp(r'[\(\[（【][^)\]）】]*[\)\]）】]'), ' ')
        .replaceAll(RegExp(r'\s+'), ' ')
        .trim();
  }

  static String _normalizeToken(String input) {
    return _stripBracketTags(input)
        .toLowerCase()
        .replaceAll(RegExp(r"[\s\-_·.,!?'’" '"`~&/\\\\]+'), '');
  }

  static bool isSameSongCandidate(MusicTrack orig, MusicTrack cand) {
    final origName = _normalizeToken(orig.name);
    final candName = _normalizeToken(cand.name);
    if (origName.isEmpty || candName.isEmpty) return false;

    final nameMatch = origName == candName ||
        (origName.length >= 4 &&
            candName.length >= 4 &&
            (origName.startsWith(candName) || candName.startsWith(origName)));
    if (!nameMatch) return false;

    // Require at least one matching artist token when both tracks have singers
    final origSingers = orig.singer
        .split(RegExp(r'[、,/&×xX]+'))
        .map(_normalizeToken)
        .where((s) => s.length >= 2)
        .toSet();
    final candSingers = cand.singer
        .split(RegExp(r'[、,/&×xX]+'))
        .map(_normalizeToken)
        .where((s) => s.length >= 2)
        .toSet();
    if (origSingers.isNotEmpty && candSingers.isNotEmpty) {
      final hasOverlap = origSingers.any(
        (os) => candSingers.any((cs) => os == cs || os.contains(cs) || cs.contains(os)),
      );
      if (!hasOverlap) return false;
    }

    // Check duration consistency (±10s tolerance when both have valid durations)
    final d1 = AudioStreamValidator.parseIntervalSeconds(orig.interval);
    final d2 = AudioStreamValidator.parseIntervalSeconds(cand.interval);
    if (d1 > 20 && d2 > 20 && (d1 - d2).abs() > 10) {
      return false;
    }
    return true;
  }

  List<RaceCandidateSpec> _buildWaveSpecs({
    required MusicTrack track,
    required List<String> poolSources,
    required String requestedQuality,
    required List<String> tiers,
    required Set<String> triedComposite,
    required int wave,
    bool urgent = true,
  }) {
    final specs = <RaceCandidateSpec>[];
    final hedgeTier = tiers.length >= 2 ? tiers.last : requestedQuality;
    final urlTimeout = wave == 0
        ? (urgent ? const Duration(milliseconds: 3000) : const Duration(milliseconds: 4000))
        : const Duration(milliseconds: 4800);

    if (wave == 0 || wave == 1) {
      final primaryLimit = wave == 0
          ? (urgent ? urgentPrimaryLimit : backgroundPrimaryLimit)
          : 5;
      final hedgeLimit = wave == 0
          ? (urgent ? urgentHedgeLimit : backgroundHedgeLimit)
          : 3;
      final untriedPrimary =
          poolSources.where((id) => !triedComposite.contains('$id@$requestedQuality')).toList();

      final primaryPicked = scorer.selectCandidates(
        candidateSourceIds: untriedPrimary,
        platform: track.source,
        quality: requestedQuality,
        limit: primaryLimit,
        urgent: urgent,
        allowCooldownEscape: true,
      );

      for (final s in primaryPicked) {
        specs.add(
          RaceCandidateSpec(
            sourceId: '${s.sourceId}@$requestedQuality',
            delay: Duration.zero,
            resolveUrl: (_) => sourcePool.getMusicUrl(
              sourceId: s.sourceId,
              track: track,
              quality: requestedQuality,
              timeout: urlTimeout,
            ),
          ),
        );
      }

      final primaryIds = primaryPicked.map((e) => e.sourceId).toSet();
      final untriedHedge = poolSources
          .where((id) => !triedComposite.contains('$id@$hedgeTier') && !primaryIds.contains(id))
          .toList();
      final hedgePool = (untriedHedge.isNotEmpty || hedgeTier == requestedQuality)
          ? untriedHedge
          : poolSources.where((id) => !triedComposite.contains('$id@$hedgeTier')).toList();
      final hedgePicked = scorer.selectCandidates(
        candidateSourceIds: hedgePool,
        platform: track.source,
        quality: hedgeTier,
        limit: hedgeLimit,
        urgent: urgent,
        allowCooldownEscape: true,
      );
      for (final s in hedgePicked) {
        specs.add(
          RaceCandidateSpec(
            sourceId: '${s.sourceId}@$hedgeTier',
            delay: specs.isEmpty ? Duration.zero : urgentHedgeDelay,
            resolveUrl: (_) => sourcePool.getMusicUrl(
              sourceId: s.sourceId,
              track: track,
              quality: hedgeTier,
              timeout: urlTimeout,
            ),
          ),
        );
      }
      return specs;
    }

    // Wave 2: exhaust any remaining untried sources at lowest fallback tier (128k)
    final remaining = poolSources
        .where(
          (id) =>
              !triedComposite.contains('$id@$hedgeTier') &&
              !triedComposite.contains('$id@$requestedQuality'),
        )
        .take(6)
        .toList();
    for (final id in remaining) {
      specs.add(
        RaceCandidateSpec(
          sourceId: '$id@$hedgeTier',
          delay: Duration.zero,
          resolveUrl: (_) => sourcePool.getMusicUrl(
            sourceId: id,
            track: track,
            quality: hedgeTier,
            timeout: urlTimeout,
          ),
        ),
      );
    }
    return specs;
  }

  /// Desktop-aligned background prefetch:
  /// - Claims up to 15 upcoming queue tracks (`N+1..N+15`, wrapping in list order) at highest priority (6-way concurrent)
  /// - Schedules bundled asset prefetch (cover + synced lyric + Top 50 hot comments) for current + next 3 tracks
  void prefetchUpcoming(List<MusicTrack> queue, int currentIndex) {
    if (queue.isEmpty) {
      scheduler.release('queue');
      return;
    }
    final upcoming = <MusicTrack>[];
    final seen = <String>{};
    final count = queue.length;
    final start = currentIndex < 0 ? 0 : currentIndex;

    // Schedule full assets (lyric + cover + hot comments) for current track & immediate successors
    if (start >= 0 && start < count) {
      scheduler.scheduleAssets(queue[start], includeComments: true);
    }

    for (var offset = 1; offset <= queuePrefetchLookahead && offset < count; offset++) {
      final idx = (start + offset) % count;
      final t = queue[idx];
      if (seen.add(t.id)) {
        upcoming.add(t);
        if (offset <= 3) {
          scheduler.scheduleAssets(t, includeComments: true);
        } else if (offset <= 6) {
          scheduler.scheduleAssets(t, includeComments: false);
        }
      }
    }
    scheduler.claim('queue', upcoming, limit: queuePrefetchLookahead);
  }

  /// Claims a page/owner's top tracks for two-tier background warmup:
  /// - Tier 1: full audio caching for the top [limit] tracks
  /// - Tier 2: zero-bandwidth URL-only pre-resolution for up to 16 additional tracks
  ///   so tapping further down a playlist skips multi-wave JS racing (~1.3s saved).
  void claimPagePrefetch(String owner, List<MusicTrack> tracks, {int limit = 10}) {
    scheduler.claim(owner, tracks, limit: limit);
    for (final t in tracks.take(3)) {
      scheduler.scheduleAssets(t, includeComments: false);
    }
    if (tracks.length > limit) {
      scheduleLightUrlPreResolve(tracks.skip(limit).take(16));
    }
  }

  /// Enqueues tracks for lightweight Tier-2 URL-only pre-resolution (no audio body download).
  void scheduleLightUrlPreResolve(Iterable<MusicTrack> tracks) {
    final quality = preferredQuality;
    for (final t in tracks) {
      if (t.isLocal || t.id.isEmpty) continue;
      if (hasInstantCache(t, desiredQuality: quality)) continue;
      if (_getCachedPlayUrl(t.id, quality) != null) continue;
      if (isRecentlyUnplayable(t.id)) continue;
      final key = '${t.id}::$quality';
      if (_urlPreResolveInFlight.contains(key)) continue;
      if (_urlPreResolveQueue.any((e) => e.id == t.id)) continue;
      _urlPreResolveQueue.add(t);
    }
    while (_urlPreResolveQueue.length > 40) {
      _urlPreResolveQueue.removeAt(0);
    }
    _pumpLightUrlPreResolves();
  }

  /// Speculatively warms a single track's URL immediately on touch-down (`onTapDown`),
  /// gaining ~100–150ms head start before finger lift (`onTap`).
  void speculativeTouchWarm(MusicTrack track) {
    if (track.isLocal || track.id.isEmpty) return;
    final quality = preferredQuality;
    if (hasInstantCache(track, desiredQuality: quality)) return;
    if (_getCachedPlayUrl(track.id, quality) != null) return;
    if (isRecentlyUnplayable(track.id)) return;
    unawaited(_resolveUrlOnly(track, quality));
  }

  void _pumpLightUrlPreResolves() {
    if (scheduler.isUrgentPlayback) return;
    while (_activeUrlPreResolves < _maxConcurrentUrlPreResolves &&
        _urlPreResolveQueue.isNotEmpty &&
        !scheduler.isUrgentPlayback) {
      final track = _urlPreResolveQueue.removeAt(0);
      final quality = preferredQuality;
      final key = '${track.id}::$quality';
      if (hasInstantCache(track, desiredQuality: quality) ||
          _getCachedPlayUrl(track.id, quality) != null ||
          _urlPreResolveInFlight.contains(key)) {
        continue;
      }
      _activeUrlPreResolves++;
      unawaited(() async {
        try {
          await _resolveUrlOnly(track, quality);
        } finally {
          _activeUrlPreResolves--;
          _pumpLightUrlPreResolves();
        }
      }());
    }
  }

  Future<void> _resolveUrlOnly(MusicTrack track, String quality) async {
    final key = '${track.id}::$quality';
    if (_urlPreResolveInFlight.contains(key)) return;
    _urlPreResolveInFlight.add(key);
    try {
      await sourcePool.waitUntilPlayable(track.source);
      final eligible = sourcePool.eligibleSourcesFor(track.source, quality);
      if (eligible.isEmpty) return;
      final picked = scorer.selectCandidates(
        candidateSourceIds: eligible,
        platform: track.source,
        quality: quality,
        limit: 2,
        urgent: false,
        allowCooldownEscape: false,
      );
      if (picked.isEmpty) return;

      final winnerCompleter = Completer<({String url, String sourceId})?>();
      var remaining = picked.length;
      for (final cand in picked) {
        unawaited(() async {
          try {
            final url = await sourcePool.getMusicUrl(
              sourceId: cand.sourceId,
              track: track,
              quality: quality,
              timeout: const Duration(milliseconds: 3500),
            );
            if (!winnerCompleter.isCompleted &&
                (url.startsWith('http://') || url.startsWith('https://'))) {
              winnerCompleter.complete((url: url, sourceId: cand.sourceId));
            }
          } catch (_) {
            // Silent light pre-resolve failure
          } finally {
            remaining--;
            if (remaining <= 0 && !winnerCompleter.isCompleted) {
              winnerCompleter.complete(null);
            }
          }
        }());
      }
      final hit = await winnerCompleter.future;
      if (hit != null) {
        _saveCachedPlayUrl(track.id, quality, hit.url, hit.sourceId);
      }
    } catch (_) {
      // Silent background URL pre-resolve
    } finally {
      _urlPreResolveInFlight.remove(key);
    }
  }

  void releasePagePrefetch(String owner) {
    scheduler.release(owner);
  }

  void notifyQualityChanged() {
    scheduler.resetQualityCache();
  }

  Future<void> _prefetchTrackAssets(
    MusicTrack track, {
    required bool includeComments,
  }) async {
    final tasks = <Future<void>>[
      resolveLyric(track).then((_) {}).catchError((_) {}),
      if (track.picUrl == null || !track.picUrl!.startsWith('http'))
        resolveCoverUrl(track).then((_) {}).catchError((_) {}),
      if (includeComments && commentAggregator != null)
        commentAggregator!.fetchAggregatedHotComments(track).then((_) {}).catchError((_) {}),
    ];
    await Future.wait(tasks);
  }

  /// Prefetches a single track into local audio cache (shared with foreground playback via [_inFlightAudio]).
  Future<void> prefetchTrack(MusicTrack track) async {
    final quality = preferredQuality;
    final tiers = _fallbackTiersFor(quality);
    for (final q in tiers) {
      final k = AudioCacheProxy.cacheKey(track.id, q);
      if (cacheProxy.getCompleteFile(k) != null ||
          cacheProxy.isDownloading(k) ||
          _prefetchInFlight.contains(k)) {
        return;
      }
    }
    final flightKey = AudioCacheProxy.cacheKey(track.id, quality);
    _prefetchInFlight.add(flightKey);
    final completer = Completer<ResolvedPlayableMedia>();
    completer.future.ignore();
    _inFlightAudio[flightKey] = completer.future;
    try {
      await sourcePool.waitUntilPlayable(track.source);
      var eligible = sourcePool.eligibleSourcesFor(track.source, quality);
      if (eligible.isEmpty) {
        await sourcePool.init();
        eligible = sourcePool.eligibleSourcesFor(track.source, quality);
      }
      if (eligible.isEmpty) {
        if (!completer.isCompleted) completer.completeError(Exception('No eligible sources'));
        return;
      }

      final tried = <String>{};
      ValidatedAudioStream? winner;
      for (var wave = 0; wave < 2 && winner == null; wave++) {
        if (wave > 0) {
          await sourcePool.init();
          eligible = sourcePool.eligibleSourcesFor(track.source, quality);
        }
        final specs = _buildWaveSpecs(
          track: track,
          poolSources: eligible,
          requestedQuality: quality,
          tiers: tiers,
          triedComposite: tried,
          wave: wave,
          urgent: false,
        );
        if (specs.isEmpty) break;
        for (final s in specs) {
          tried.add(s.sourceId);
        }
        try {
          winner = await racer.race(
            candidates: specs,
            trackInterval: track.interval,
            maxConcurrency: specs.length,
            onAttempt: (compositeId, outcome, latencyMs, _) {
              final parts = compositeId.split('@');
              final rawSourceId = parts.first;
              final tier = parts.length > 1 ? parts[1] : quality;
              scorer.recordAttempt(
                sourceId: rawSourceId,
                platform: track.source,
                quality: tier,
                outcome: outcome,
                latencyMs: latencyMs,
              );
            },
          );
        } catch (_) {
          // Try wave 2 if wave 1 failed
        }
      }

      if (winner == null) {
        if (tried.isNotEmpty) {
          scorer.releaseTrackWideCooldown(tried, track.source, quality);
          _markUnplayable(track.id);
        }
        if (!completer.isCompleted) completer.completeError(Exception('Prefetch waves exhausted'));
        return;
      }

      final winnerParts = winner.sourceId.split('@');
      final winnerSource = winnerParts.first;
      final winnerQuality = winnerParts.length > 1 ? winnerParts[1] : quality;
      final cacheKey = AudioCacheProxy.cacheKey(track.id, winnerQuality);
      _saveCachedPlayUrl(track.id, winnerQuality, winner.url, winnerSource);
      final proxyUri = await cacheProxy.startCachingStream(cacheKey, winner);
      if (!completer.isCompleted) {
        completer.complete(
          ResolvedPlayableMedia(
            uri: proxyUri,
            cacheKey: cacheKey,
            quality: winnerQuality,
            fromCache: true,
            sourceName: winnerSource,
          ),
        );
      }
      // Keep the prefetch worker slot occupied until the audio body finishes writing to disk
      // (capped at 25s) so we never fan out 15+ simultaneous downloads that starve active playback.
      try {
        await cacheProxy.waitForDownload(cacheKey).timeout(const Duration(seconds: 25));
      } catch (_) {}
      onLog?.call('info', '[prefetch] cached ${track.name} via $winnerSource ($winnerQuality)');
    } catch (e) {
      if (!completer.isCompleted) completer.completeError(e);
      // Prefetch failures are silent
    } finally {
      _prefetchInFlight.remove(flightKey);
      _inFlightAudio.remove(flightKey);
    }
  }

  Future<LyricData?> resolveLyric(MusicTrack track) async {
    final cached = db.getCachedLyric(track.id);
    if (cached != null) return cached;
    final fetched = await catalog.getMusicLyric(track);
    if (fetched != null) {
      db.saveCachedLyric(track, fetched);
    }
    return fetched;
  }

  Future<String?> resolveCoverUrl(MusicTrack track) async {
    return catalog.getMusicPic(track);
  }
}
