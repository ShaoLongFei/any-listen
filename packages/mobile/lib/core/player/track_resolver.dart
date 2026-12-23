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

/// Coordinates local cache lookup, desktop-aligned hedged multi-tier source racing
/// (3 primary concurrent + 2 hedged fallback-quality lanes after 1500ms),
/// local Range caching proxy, lyrics lookup, and queue/collection prefetch.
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
  static const Duration urgentHedgeDelay = Duration(milliseconds: 1500);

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

    // 1. Offline-first direct file hit across requested or fallback cached qualities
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

    // 2. Wait only until >=3 parallel sources are ready (never block on slow scripts)
    await sourcePool.waitUntilPlayable(track.source);
    final eligible = sourcePool.eligibleSourcesFor(track.source, requestedQuality);
    if (eligible.isEmpty) {
      await sourcePool.init();
    }
    final poolSources = sourcePool.eligibleSourcesFor(track.source, requestedQuality);
    if (poolSources.isEmpty) {
      throw Exception('暂无可用音源支持平台 ${track.source}');
    }

    // 3. Desktop-aligned urgent wave: 3 primary concurrent + 2 hedged fallback-quality lanes
    final primaryPicked = scorer.selectCandidates(
      candidateSourceIds: poolSources,
      platform: track.source,
      quality: requestedQuality,
      limit: urgentPrimaryLimit,
      urgent: true,
      allowCooldownEscape: true,
    );

    final waveSpecs = <RaceCandidateSpec>[
      for (final s in primaryPicked)
        RaceCandidateSpec(
          sourceId: '${s.sourceId}@$requestedQuality',
          delay: Duration.zero,
          resolveUrl: (_) => sourcePool.getMusicUrl(
            sourceId: s.sourceId,
            track: track,
            quality: requestedQuality,
          ),
        ),
    ];

    if (tiers.length >= 2) {
      final hedgeTier = tiers[1];
      final primaryIds = primaryPicked.map((e) => e.sourceId).toSet();
      final otherSources = poolSources.where((id) => !primaryIds.contains(id)).toList();
      final hedgePool = otherSources.length >= urgentHedgeLimit ? otherSources : poolSources;
      final hedgePicked = scorer.selectCandidates(
        candidateSourceIds: hedgePool,
        platform: track.source,
        quality: hedgeTier,
        limit: urgentHedgeLimit,
        urgent: true,
        allowCooldownEscape: true,
      );
      for (final s in hedgePicked) {
        waveSpecs.add(
          RaceCandidateSpec(
            sourceId: '${s.sourceId}@$hedgeTier',
            delay: urgentHedgeDelay,
            resolveUrl: (_) => sourcePool.getMusicUrl(
              sourceId: s.sourceId,
              track: track,
              quality: hedgeTier,
            ),
          ),
        );
      }
    }

    onLog?.call(
      'info',
      '[resolver] racing ${waveSpecs.map((e) => e.sourceId).join(", ")} for ${track.name}',
    );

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

  /// Prefetches a single track (e.g. first track of an opened playlist/chart detail).
  Future<void> prefetchTrack(MusicTrack track) async {
    final quality = preferredQuality;
    final key = AudioCacheProxy.cacheKey(track.id, quality);
    if (cacheProxy.getCompleteFile(key) != null ||
        cacheProxy.isDownloading(key) ||
        _prefetchInFlight.contains(key)) {
      return;
    }
    _prefetchInFlight.add(key);
    try {
      await sourcePool.waitUntilPlayable(track.source);
      final eligible = sourcePool.eligibleSourcesFor(track.source, quality);
      if (eligible.isEmpty) return;
      final selected = scorer.selectCandidates(
        candidateSourceIds: eligible,
        platform: track.source,
        quality: quality,
        limit: 2,
        urgent: false,
      );
      if (selected.isEmpty) return;
      final winner = await racer.race(
        candidates: [
          for (final s in selected)
            RaceCandidateSpec(
              sourceId: s.sourceId,
              resolveUrl: (_) => sourcePool.getMusicUrl(
                sourceId: s.sourceId,
                track: track,
                quality: quality,
              ),
            ),
        ],
        trackInterval: track.interval,
        maxConcurrency: 2,
        onAttempt: (sourceId, outcome, latencyMs, _) {
          scorer.recordAttempt(
            sourceId: sourceId,
            platform: track.source,
            quality: quality,
            outcome: outcome,
            latencyMs: latencyMs,
          );
        },
      );
      await cacheProxy.startCachingStream(key, winner);
      onLog?.call('info', '[prefetch] cached ${track.name} via ${winner.sourceId}');
    } catch (_) {
      // Prefetch failures are silent
    } finally {
      _prefetchInFlight.remove(key);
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
