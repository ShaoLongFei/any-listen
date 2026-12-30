import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';

import '../cache/audio_cache_proxy.dart';
import '../download/download_models.dart';
import '../models/music_models.dart';
import '../net/network_probe.dart';
import '../sources/lx_source_sandbox.dart';
import '../sources/source_racer.dart';
import '../sources/source_scorer.dart';
import 'cross_platform_track_matcher.dart';
import 'play_url_cache.dart';
import 'track_resolver.dart' show ResolvedPlayableMedia;

/// Coordinates multi-wave hedged audio source racing for foreground playback
/// (including delayed parallel cross-platform fallback) and side-effect-free
/// audio resolution for offline downloads.
class TrackStreamRacer {
  TrackStreamRacer({
    required this.sourcePool,
    required this.scorer,
    required this.racer,
    required this.cacheProxy,
    required this.urlCache,
    required this.matcher,
    this.networkProbe,
    this.onLog,
  });

  static const int urgentPrimaryLimit = 6;
  static const int urgentHedgeLimit = 4;
  static const Duration urgentHedgeDelay = Duration(milliseconds: 350);
  static const Duration urgentAlternativeTriggerDelay = Duration(seconds: 5);
  static const Duration urgentTotalTimeout = Duration(seconds: 10);
  static const int backgroundPrimaryLimit = 3;
  static const int backgroundHedgeLimit = 2;

  final LxSourcePool sourcePool;
  final SourceScorer scorer;
  final SourceRacer racer;
  final AudioCacheProxy cacheProxy;
  final PlayUrlCache urlCache;
  final CrossPlatformTrackMatcher matcher;
  final NetworkProbeService? networkProbe;
  final void Function(String level, String message)? onLog;

  static List<String> fallbackTiersFor(String requested) {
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

  /// Builds hedged candidate specifications for a racing wave.
  List<RaceCandidateSpec> buildWaveSpecs({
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
        ? (urgent
            ? const Duration(milliseconds: 3000)
            : const Duration(milliseconds: 4000))
        : const Duration(milliseconds: 4800);

    if (wave == 0 || wave == 1) {
      final primaryLimit = wave == 0
          ? (urgent ? urgentPrimaryLimit : backgroundPrimaryLimit)
          : 5;
      final hedgeLimit = wave == 0
          ? (urgent ? urgentHedgeLimit : backgroundHedgeLimit)
          : 3;
      final untriedPrimary = poolSources
          .where((id) => !triedComposite.contains('$id@$requestedQuality'))
          .toList();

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
          .where(
            (id) =>
                !triedComposite.contains('$id@$hedgeTier') &&
                !primaryIds.contains(id),
          )
          .toList();
      final hedgePool =
          (untriedHedge.isNotEmpty || hedgeTier == requestedQuality)
              ? untriedHedge
              : poolSources
                  .where((id) => !triedComposite.contains('$id@$hedgeTier'))
                  .toList();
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

    // Wave 2: exhaust any remaining untried sources at lowest fallback tier (128k).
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

  /// Races primary platform sources across 2 urgent waves while scheduling a parallel
  /// cross-platform fallback at [urgentAlternativeTriggerDelay] (5s) and enforcing
  /// an [urgentTotalTimeout] (10s) deadline.
  Future<ResolvedPlayableMedia> raceForPlayback({
    required MusicTrack track,
    required String requestedQuality,
    required List<String> tiers,
    CancelToken? cancelToken,
    void Function(String stage)? onStage,
  }) async {
    onStage?.call('resolving_primary');
    await sourcePool.waitUntilPlayable(track.source);
    var poolSources = sourcePool.eligibleSourcesFor(track.source, requestedQuality);
    if (poolSources.isEmpty) {
      await sourcePool.init();
      poolSources = sourcePool.eligibleSourcesFor(track.source, requestedQuality);
    }

    final triedComposite = <String>{};
    final primaryCancel = CancelToken();
    final altCancel = CancelToken();
    final winnerCompleter = Completer<ResolvedPlayableMedia>();
    var primaryDone = false;
    var altStarted = false;
    var altDone = false;
    Object? primaryError;
    Object? altError;
    Timer? altTimer;
    Timer? deadlineTimer;

    void cancelBranch(CancelToken token, String reason) {
      if (!token.isCancelled) token.cancel(reason);
    }

    void cleanupTimers() {
      altTimer?.cancel();
      altTimer = null;
      deadlineTimer?.cancel();
      deadlineTimer = null;
    }

    cancelToken?.whenCancel.then((_) {
      cleanupTimers();
      cancelBranch(primaryCancel, 'outer canceled');
      cancelBranch(altCancel, 'outer canceled');
      if (!winnerCompleter.isCompleted) {
        winnerCompleter.completeError(Exception('Race canceled'));
      }
    });

    void maybeCompleteFailure() {
      if (!winnerCompleter.isCompleted && primaryDone && altStarted && altDone) {
        cleanupTimers();
        winnerCompleter.completeError(
          primaryError ?? altError ?? Exception('所有音源均未能解析 ${track.name}'),
        );
      }
    }

    void launchAlternatives() {
      if (altStarted ||
          winnerCompleter.isCompleted ||
          cancelToken?.isCancelled == true) {
        return;
      }
      altStarted = true;
      altTimer?.cancel();
      altTimer = null;
      onStage?.call('resolving_alternatives');
      unawaited(() async {
        try {
          final crossHit = await tryCrossPlatformFallback(
            track: track,
            requestedQuality: requestedQuality,
            tiers: tiers,
            cancelToken: altCancel,
          );
          if (crossHit != null &&
              !winnerCompleter.isCompleted &&
              cancelToken?.isCancelled != true) {
            cleanupTimers();
            cancelBranch(primaryCancel, 'cross-platform won');
            winnerCompleter.complete(crossHit);
            return;
          }
        } catch (e) {
          altError = e;
        } finally {
          altDone = true;
          maybeCompleteFailure();
        }
      }());
    }

    // Start primary platform racing (does NOT get cancelled when alternatives trigger at 5s).
    unawaited(() async {
      try {
        if (poolSources.isEmpty) {
          throw Exception('暂无可用音源支持平台 ${track.source}');
        }
        for (var wave = 0; wave < 2; wave++) {
          if (primaryCancel.isCancelled || winnerCompleter.isCompleted) return;
          if (wave > 0) {
            await sourcePool.init();
            poolSources =
                sourcePool.eligibleSourcesFor(track.source, requestedQuality);
          }
          final waveSpecs = buildWaveSpecs(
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
              platform: track.source,
              maxConcurrency: waveSpecs.length,
              outerCancel: primaryCancel,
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
                  onLog?.call(
                    'warn',
                    '[resolver] $compositeId failed ($latencyMs ms): $err',
                  );
                }
              },
            );
            if (primaryCancel.isCancelled || winnerCompleter.isCompleted) {
              winner.cancelToken.cancel('primary lost to parallel alternative');
              return;
            }
            final winnerParts = winner.sourceId.split('@');
            final winnerSource = winnerParts.first;
            final winnerQuality =
                winnerParts.length > 1 ? winnerParts[1] : requestedQuality;
            final cacheKey = AudioCacheProxy.cacheKey(track.id, winnerQuality);
            urlCache.saveCachedUrl(
              track.id,
              winnerQuality,
              winner.url,
              winnerSource,
            );

            final proxyUri =
                await cacheProxy.startCachingStream(cacheKey, winner);
            cacheProxy.setPinnedKey(cacheKey);
            onLog?.call(
              'info',
              '[resolver] winner=$winnerSource ($winnerQuality/${winner.fileType}, ${winner.latencyMs} ms)',
            );
            cleanupTimers();
            cancelBranch(altCancel, 'primary won');
            if (!winnerCompleter.isCompleted) {
              winnerCompleter.complete(
                ResolvedPlayableMedia(
                  uri: proxyUri,
                  cacheKey: cacheKey,
                  quality: winnerQuality,
                  fromCache: false,
                  sourceName: winnerSource,
                ),
              );
            }
            return;
          } catch (e) {
            if (primaryCancel.isCancelled || winnerCompleter.isCompleted) return;
            primaryError = e;
            onLog?.call(
              'warn',
              '[resolver] wave ${wave + 1} exhausted for ${track.name}: $e',
            );
          }
        }
      } catch (e) {
        primaryError = e;
      } finally {
        primaryDone = true;
        if (!winnerCompleter.isCompleted && cancelToken?.isCancelled != true) {
          if (!altStarted) {
            launchAlternatives();
          } else {
            maybeCompleteFailure();
          }
        }
      }
    }());

    altTimer = Timer(urgentAlternativeTriggerDelay, launchAlternatives);
    deadlineTimer = Timer(urgentTotalTimeout, () {
      if (winnerCompleter.isCompleted) return;
      cleanupTimers();
      cancelBranch(primaryCancel, 'total timeout');
      cancelBranch(altCancel, 'total timeout');
      winnerCompleter
          .completeError(TimeoutException('Audio resolution timeout'));
    });

    try {
      return await winnerCompleter.future;
    } catch (e) {
      cleanupTimers();
      cancelBranch(primaryCancel, 'resolve failed');
      cancelBranch(altCancel, 'resolve failed');
      if (cancelToken?.isCancelled != true && triedComposite.isNotEmpty) {
        scorer.releaseTrackWideCooldown(
          triedComposite,
          track.source,
          requestedQuality,
        );
        urlCache.markUnplayable(track.id);
      }
      rethrow;
    }
  }

  /// Desktop-aligned cross-platform same-song fallback (`findMusicAlternatives`):
  /// searches alternative platforms via [matcher], races up to 2 best matches
  /// (top 4 sources each), and caches the audio under the original track's cache key.
  Future<ResolvedPlayableMedia?> tryCrossPlatformFallback({
    required MusicTrack track,
    required String requestedQuality,
    required List<String> tiers,
    CancelToken? cancelToken,
  }) async {
    if (cancelToken?.isCancelled == true) return null;
    try {
      final matches = await matcher.findFallbackCandidates(
        track,
        cancelToken: cancelToken,
      );
      if (matches.isEmpty || cancelToken?.isCancelled == true) return null;

      // Race up to 2 best cross-platform matches concurrently (top 4 sources each).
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
              platform: alt.source,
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
      final altPlatform =
          parts.length > 2 ? parts[2] : altBySpecId[winner.sourceId]?.source ?? 'alt';
      final cacheKey = AudioCacheProxy.cacheKey(track.id, winnerQuality);
      urlCache.saveCachedUrl(
        track.id,
        winnerQuality,
        winner.url,
        '$winnerSource($altPlatform)',
      );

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
      onLog?.call(
        'warn',
        '[resolver] cross-platform fallback missed for ${track.name}: $e',
      );
      return null;
    }
  }

  /// Resolves a validated audio stream for background offline download across
  /// [downloadQualityFallbackChain] without marking foreground playback busy
  /// or writing into `AudioCacheProxy`.
  Future<({ValidatedAudioStream validated, String actualQuality})?>
      resolveAudioStreamForDownload(
    MusicTrack track,
    String requestedQuality, {
    CancelToken? cancelToken,
  }) async {
    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) {
      throw const SocketException('Network offline');
    }
    await sourcePool.waitUntilPlayable(track.source);
    var initAttempted = false;
    final chain = downloadQualityFallbackChain(requestedQuality);
    final triedByTier = <String, Set<String>>{};
    Object? lastError;

    for (final quality in chain) {
      if (cancelToken?.isCancelled == true) {
        return null;
      }
      var poolSources = sourcePool.eligibleSourcesFor(track.source, quality);
      if (poolSources.isEmpty && !initAttempted) {
        initAttempted = true;
        await sourcePool.init();
        poolSources = sourcePool.eligibleSourcesFor(track.source, quality);
      }
      if (poolSources.isEmpty) continue;

      final picked = scorer.selectCandidates(
        candidateSourceIds: poolSources,
        platform: track.source,
        quality: quality,
        limit: 6,
        urgent: false,
        allowCooldownEscape: true,
      );
      if (picked.isEmpty) continue;

      final specs = picked
          .map(
            (s) => RaceCandidateSpec(
              sourceId: '${s.sourceId}@$quality',
              delay: Duration.zero,
              resolveUrl: (_) => sourcePool.getMusicUrl(
                sourceId: s.sourceId,
                track: track,
                quality: quality,
                timeout: const Duration(milliseconds: 4500),
              ),
            ),
          )
          .toList();

      final tierTried = triedByTier.putIfAbsent(quality, () => <String>{});
      for (final spec in specs) {
        tierTried.add(spec.sourceId);
      }

      try {
        final winner = await racer.race(
          candidates: specs,
          trackInterval: track.interval,
          platform: track.source,
          maxConcurrency: specs.length,
          outerCancel: cancelToken,
          onAttempt: (compositeId, outcome, latencyMs, err) {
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
            if (err != null) {
              onLog?.call(
                'warn',
                '[resolver][download] $compositeId failed ($latencyMs ms): $err',
              );
            }
          },
        );
        if (cancelToken?.isCancelled == true) {
          winner.cancelToken.cancel('canceled after download race win');
          return null;
        }
        return (validated: winner, actualQuality: quality);
      } catch (e) {
        if (cancelToken?.isCancelled == true) return null;
        lastError = e;
        onLog?.call(
          'warn',
          '[resolver][download] quality $quality failed for ${track.name}: $e',
        );
      }
    }

    // All quality tiers failed for this track: release track-wide cooldowns
    // per tier so one unplayable song never poisons healthy sources for foreground playback.
    for (final entry in triedByTier.entries) {
      if (entry.value.isNotEmpty) {
        scorer.releaseTrackWideCooldown(entry.value, track.source, entry.key);
      }
    }

    if (lastError != null) {
      throw lastError;
    }
    return null;
  }
}
