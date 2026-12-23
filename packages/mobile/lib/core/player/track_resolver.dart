import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';

import '../cache/audio_cache_proxy.dart';
import '../catalog/catalog_engine.dart';
import '../models/music_models.dart';
import '../sources/lx_source_sandbox.dart';
import '../sources/source_racer.dart';
import '../sources/source_scorer.dart';
import '../storage/mobile_database.dart';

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
    this.onLog,
  });

  static const int urgentPrimaryLimit = 3;
  static const int urgentHedgeLimit = 2;
  static const Duration urgentHedgeDelay = Duration(milliseconds: 1200);

  final MobileDatabase db;
  final CatalogEngine catalog;
  final LxSourcePool sourcePool;
  final SourceScorer scorer;
  final SourceRacer racer;
  final AudioCacheProxy cacheProxy;
  final void Function(String level, String message)? onLog;

  final Set<String> _prefetchInFlight = {};

  String get preferredQuality => db.getSetting('preferred_quality') ?? '320k';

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
  }) async {
    final requestedQuality = desiredQuality ?? preferredQuality;
    final tiers = _fallbackTiersFor(requestedQuality);

    // 1. Offline-first direct file or in-flight prefetch stream hit across requested/fallback tiers
    for (final q in tiers) {
      final key = AudioCacheProxy.cacheKey(track.id, q);
      final completeFile = cacheProxy.getCompleteFile(key);
      if (completeFile != null) {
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

    // 2. Wait until >=5 sources supporting track.source are ready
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

    // Multi-wave fallback:
    // Wave 0: fast 3 primary + 2 hedged fallback-tier lanes
    // Wave 1: wait for full 17-source pool, try up to 5 untried primary + 3 hedged 128k lanes
    // Wave 2: try any remaining untried sources at 128k before giving up
    for (var wave = 0; wave < 3; wave++) {
      if (cancelToken?.isCancelled == true) {
        throw Exception('Race canceled');
      }
      if (wave > 0) {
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

    throw lastError ?? Exception('所有音源均未能解析 ${track.name}');
  }

  List<RaceCandidateSpec> _buildWaveSpecs({
    required MusicTrack track,
    required List<String> poolSources,
    required String requestedQuality,
    required List<String> tiers,
    required Set<String> triedComposite,
    required int wave,
  }) {
    final specs = <RaceCandidateSpec>[];
    final hedgeTier = tiers.length >= 2 ? tiers.last : null;

    if (wave == 0 || wave == 1) {
      final primaryLimit = wave == 0 ? urgentPrimaryLimit : 5;
      final hedgeLimit = wave == 0 ? urgentHedgeLimit : 3;
      final untriedPrimary =
          poolSources.where((id) => !triedComposite.contains('$id@$requestedQuality')).toList();

      final primaryPicked = scorer.selectCandidates(
        candidateSourceIds: untriedPrimary,
        platform: track.source,
        quality: requestedQuality,
        limit: primaryLimit,
        urgent: true,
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
            ),
          ),
        );
      }

      if (hedgeTier != null) {
        final primaryIds = primaryPicked.map((e) => e.sourceId).toSet();
        final untriedHedge = poolSources
            .where((id) => !triedComposite.contains('$id@$hedgeTier') && !primaryIds.contains(id))
            .toList();
        final hedgePool = untriedHedge.isNotEmpty
            ? untriedHedge
            : poolSources.where((id) => !triedComposite.contains('$id@$hedgeTier')).toList();
        final hedgePicked = scorer.selectCandidates(
          candidateSourceIds: hedgePool,
          platform: track.source,
          quality: hedgeTier,
          limit: hedgeLimit,
          urgent: true,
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
              ),
            ),
          );
        }
      }
      return specs;
    }

    // Wave 2: exhaust any remaining untried sources at lowest fallback tier (128k)
    final fallbackQ = hedgeTier ?? requestedQuality;
    final remaining = poolSources
        .where(
          (id) =>
              !triedComposite.contains('$id@$fallbackQ') &&
              !triedComposite.contains('$id@$requestedQuality'),
        )
        .take(6)
        .toList();
    for (final id in remaining) {
      specs.add(
        RaceCandidateSpec(
          sourceId: '$id@$fallbackQ',
          delay: Duration.zero,
          resolveUrl: (_) => sourcePool.getMusicUrl(
            sourceId: id,
            track: track,
            quality: fallbackQ,
          ),
        ),
      );
    }
    return specs;
  }

  /// Background prefetch for upcoming queue tracks (`N+1`, `N+2`, `N+3`) aligned with desktop.
  void prefetchUpcoming(List<MusicTrack> queue, int currentIndex) {
    for (final offset in const [1, 2, 3]) {
      final idx = currentIndex + offset;
      if (idx >= 0 && idx < queue.length) {
        unawaited(prefetchTrack(queue[idx]));
      }
    }
  }

  /// Prefetches a single track (e.g. Roam prewarm batch[0..1], or opened playlist/chart first track).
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
    try {
      await sourcePool.waitUntilPlayable(track.source);
      var eligible = sourcePool.eligibleSourcesFor(track.source, quality);
      if (eligible.isEmpty) {
        await sourcePool.init();
        eligible = sourcePool.eligibleSourcesFor(track.source, quality);
      }
      if (eligible.isEmpty) return;

      final specs = _buildWaveSpecs(
        track: track,
        poolSources: eligible,
        requestedQuality: quality,
        tiers: tiers,
        triedComposite: <String>{},
        wave: 0,
      );
      if (specs.isEmpty) return;

      final winner = await racer.race(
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

      final winnerParts = winner.sourceId.split('@');
      final winnerSource = winnerParts.first;
      final winnerQuality = winnerParts.length > 1 ? winnerParts[1] : quality;
      final cacheKey = AudioCacheProxy.cacheKey(track.id, winnerQuality);
      await cacheProxy.startCachingStream(cacheKey, winner);
      onLog?.call('info', '[prefetch] cached ${track.name} via $winnerSource ($winnerQuality)');
    } catch (_) {
      // Prefetch failures are silent
    } finally {
      _prefetchInFlight.remove(flightKey);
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
