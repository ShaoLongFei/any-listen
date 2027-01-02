import 'dart:async';

import 'package:dio/dio.dart';

import '../cache/audio_cache_proxy.dart';
import '../comments/comment_aggregator.dart';
import '../models/music_models.dart';
import '../net/network_probe.dart';
import '../sources/lx_source_sandbox.dart';
import '../sources/source_racer.dart';
import '../sources/source_scorer.dart';
import '../utils/cover_url_utils.dart';
import 'play_url_cache.dart';
import 'prefetch_scheduler.dart';
import 'track_resolver.dart' show ResolvedPlayableMedia;
import 'track_stream_racer.dart';

/// Owns background audio/asset prefetch scheduling, adaptive network-tier
/// concurrency updates, in-flight prefetch coalescing, and lightweight Tier-2
/// URL pre-resolution.
class TrackWarmupCoordinator {
  TrackWarmupCoordinator({
    required this.sourcePool,
    required this.scorer,
    required this.racer,
    required this.cacheProxy,
    required this.urlCache,
    required this.streamRacer,
    required this.resolveEffectiveQuality,
    required this.hasInstantCache,
    required this.hasValidDownloadedAudio,
    required this.resolveLyric,
    required this.resolveCoverUrl,
    this.commentAggregator,
    this.networkProbe,
    this.onLog,
  }) {
    final initialPolicy = networkProbe?.currentPolicy;
    scheduler = PrefetchScheduler(
      prefetchAudio: prefetchTrack,
      prefetchAssets: prefetchTrackAssets,
      maxConcurrentAudio: initialPolicy?.maxConcurrentAudio ?? 5,
      maxConcurrentAssets: initialPolicy?.maxConcurrentAssets ?? 4,
    );
    if (networkProbe != null) {
      _lastNetworkTier = networkProbe!.snapshot.tier;
      _lastLookahead = networkProbe!.currentPolicy.queuePrefetchLookahead;
      if (networkProbe!.snapshot.tier != NetworkQualityTier.offline) {
        _lastOnlineMaxAutoQuality = networkProbe!.currentPolicy.maxAutoQuality;
      }
      _networkSub = networkProbe!.stream.listen(_onNetworkSnapshot);
    }
  }

  static const int defaultQueuePrefetchLookahead = 15;
  static const int maxUrlPreResolveQueueSize = 40;
  static const int _maxConcurrentUrlPreResolves = 4;
  static const Duration defaultInFlightJoinTimeout = Duration(milliseconds: 700);
  static const Duration defaultPrefetchSlotHoldTimeout = Duration(seconds: 25);

  final LxSourcePool sourcePool;
  final SourceScorer scorer;
  final SourceRacer racer;
  final AudioCacheProxy cacheProxy;
  final PlayUrlCache urlCache;
  final TrackStreamRacer streamRacer;
  final String Function() resolveEffectiveQuality;
  final bool Function(MusicTrack track, {String? desiredQuality})
      hasInstantCache;
  final bool Function(MusicTrack track) hasValidDownloadedAudio;
  final Future<LyricData?> Function(MusicTrack track) resolveLyric;
  final Future<String?> Function(MusicTrack track) resolveCoverUrl;
  final CommentAggregator? commentAggregator;
  final NetworkProbeService? networkProbe;
  final void Function(String level, String message)? onLog;

  late final PrefetchScheduler scheduler;

  StreamSubscription<NetworkProbeSnapshot>? _networkSub;
  String? _lastOnlineMaxAutoQuality;
  NetworkQualityTier? _lastNetworkTier;
  int _lastLookahead = defaultQueuePrefetchLookahead;
  List<MusicTrack>? _lastPrefetchQueue;
  int _lastPrefetchQueueIndex = 0;
  List<MusicTrack>? _lastUpcomingOverride;
  final Map<String, DateTime> _qualityUpgradeCooldown = {};
  final Set<CancelToken> _upgradeCancelTokens = {};
  Timer? _upgradeDelayTimer;

  final Set<String> _prefetchInFlight = {};
  final Map<String, Future<ResolvedPlayableMedia>> _inFlightAudio = {};
  final Set<String> _urlPreResolveInFlight = {};
  final List<MusicTrack> _urlPreResolveQueue = [];
  int _activeUrlPreResolves = 0;
  CancelToken? _predictiveCancelToken;
  int _predictiveGeneration = 0;
  bool _disposed = false;

  int get urlPreResolveQueueLength => _urlPreResolveQueue.length;

  static int _qualityCapRank(String? cap) {
    if (cap == null) return 999;
    final idx = kQualityOrder.indexOf(cap);
    return idx >= 0 ? idx : 999;
  }

  void _onNetworkSnapshot(NetworkProbeSnapshot snap) {
    final policy = snap.policy;
    final prevTier = _lastNetworkTier;
    final prevLookahead = _lastLookahead;
    _lastNetworkTier = snap.tier;
    _lastLookahead = policy.queuePrefetchLookahead;

    scheduler.updateConcurrency(
      maxConcurrentAudio: policy.maxConcurrentAudio,
      maxConcurrentAssets: policy.maxConcurrentAssets,
    );

    var shouldResetCache = false;
    if (prevTier == NetworkQualityTier.offline &&
        snap.tier != NetworkQualityTier.offline) {
      shouldResetCache = true;
    }
    if (snap.tier != NetworkQualityTier.offline) {
      final prevRank = _qualityCapRank(_lastOnlineMaxAutoQuality);
      final nextRank = _qualityCapRank(policy.maxAutoQuality);
      _lastOnlineMaxAutoQuality = policy.maxAutoQuality;
      if (nextRank > prevRank) {
        shouldResetCache = true;
      }
    }
    if (shouldResetCache) {
      // Do NOT clear PlayUrlCache here; only reset scheduler completion memory
      // so lower-quality tracks can upgrade when network recovers.
      scheduler.resetQualityCache();
    }
    if (policy.queuePrefetchLookahead > prevLookahead &&
        _lastPrefetchQueue != null &&
        _lastPrefetchQueue!.isNotEmpty) {
      prefetchUpcoming(
        _lastPrefetchQueue!,
        _lastPrefetchQueueIndex,
        upcomingOverride: _lastUpcomingOverride,
      );
    }
  }

  /// Joins an in-flight background prefetch for [cacheKey] briefly (default 700ms)
  /// so a nearly-finished prefetch is reused without stalling foreground clicks.
  Future<ResolvedPlayableMedia?> joinInFlightAudio(
    String cacheKey, {
    Duration timeout = defaultInFlightJoinTimeout,
    CancelToken? cancelToken,
  }) async {
    final pendingPrefetch = _inFlightAudio[cacheKey];
    if (pendingPrefetch == null) return null;
    try {
      final joined = await pendingPrefetch.timeout(timeout);
      if (cancelToken?.isCancelled != true) {
        cacheProxy.setPinnedKey(joined.cacheKey);
        return joined;
      }
    } catch (_) {
      // Fall through to full urgent race immediately if background race failed or timed out.
    }
    return null;
  }

  /// Claims up to the network-policy lookahead (default 15) upcoming queue tracks
  /// and schedules bundled asset prefetch for current + immediate successors.
  /// When [upcomingOverride] is supplied (e.g. from shuffle bag or empty for single-loop),
  /// it is used directly instead of sequential queue order.
  void prefetchUpcoming(
    List<MusicTrack> queue,
    int currentIndex, {
    List<MusicTrack>? upcomingOverride,
  }) {
    if (queue.isEmpty) {
      _lastPrefetchQueue = null;
      _lastUpcomingOverride = null;
      scheduler.release('queue');
      return;
    }
    _lastPrefetchQueue = List<MusicTrack>.of(queue);
    _lastPrefetchQueueIndex = currentIndex;
    _lastUpcomingOverride = upcomingOverride != null ? List<MusicTrack>.of(upcomingOverride) : null;
    final lookahead = networkProbe?.currentPolicy.queuePrefetchLookahead ??
        defaultQueuePrefetchLookahead;
    if (lookahead <= 0) {
      return;
    }
    final count = queue.length;
    final start = currentIndex < 0 ? 0 : currentIndex;

    if (start >= 0 && start < count) {
      scheduler.scheduleAssets(queue[start], includeComments: true);
    }

    final upcoming = <MusicTrack>[];
    if (upcomingOverride != null) {
      final seen = <String>{};
      for (final t in upcomingOverride) {
        if (upcoming.length >= lookahead) break;
        if (seen.add(t.id)) {
          upcoming.add(t);
          if (upcoming.length <= 3) {
            scheduler.scheduleAssets(t, includeComments: true);
          } else if (upcoming.length <= 6) {
            scheduler.scheduleAssets(t, includeComments: false);
          }
        }
      }
      if (upcoming.isEmpty) {
        scheduler.release('queue');
        return;
      }
      scheduler.claim('queue', upcoming, limit: lookahead);
      return;
    }

    final seen = <String>{};
    for (var offset = 1; offset <= lookahead && offset < count; offset++) {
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
    scheduler.claim('queue', upcoming, limit: lookahead);
  }

  /// Stale-while-revalidate silent quality upgrade: while the user plays an instant
  /// lower-tier cached copy with 0ms latency, quietly fetch a strictly higher tier
  /// in the background on good/excellent networks so future plays upgrade seamlessly.
  void scheduleSilentQualityUpgrade(
    MusicTrack track, {
    required String cachedQuality,
    required String targetQuality,
  }) {
    if (_disposed || track.id.isEmpty) return;
    final cachedRank = kQualityOrder.indexOf(cachedQuality);
    final targetRank = kQualityOrder.indexOf(targetQuality);
    if (cachedRank < 0 || targetRank <= cachedRank) return;

    final tier = networkProbe?.snapshot.tier;
    if (tier == NetworkQualityTier.offline || tier == NetworkQualityTier.poor) {
      return;
    }

    final cooldownKey = '${track.id}::$targetQuality';
    final now = DateTime.now();
    final lastTried = _qualityUpgradeCooldown[cooldownKey];
    if (lastTried != null && now.difference(lastTried) < const Duration(minutes: 30)) {
      return;
    }
    _qualityUpgradeCooldown[cooldownKey] = now;
    if (_qualityUpgradeCooldown.length > 200) {
      _qualityUpgradeCooldown.remove(_qualityUpgradeCooldown.keys.first);
    }

    // Defer briefly so the instant cached playback finishes opening cleanly before
    // background upgrade racing runs.
    _upgradeDelayTimer?.cancel();
    _upgradeDelayTimer = Timer(const Duration(milliseconds: 1200), () {
      if (_disposed) return;
      final token = CancelToken();
      _upgradeCancelTokens.add(token);
      unawaited(
        prefetchTrack(track, cancelToken: token)
            .catchError((_) {})
            .whenComplete(() => _upgradeCancelTokens.remove(token)),
      );
    });
  }

  /// Claims a page/owner's top tracks for two-tier background warmup:
  /// full audio caching for the top [limit] tracks and URL-only pre-resolution
  /// for up to 16 additional tracks.
  void claimPagePrefetch(
    String owner,
    List<MusicTrack> tracks, {
    int limit = 10,
  }) {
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
    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) return;
    final quality = resolveEffectiveQuality();
    for (final t in tracks) {
      if (t.id.isEmpty) continue;
      if (hasInstantCache(t, desiredQuality: quality)) continue;
      if (urlCache.getCachedUrl(t.id, quality) != null) continue;
      if (urlCache.isRecentlyUnplayable(t.id)) continue;
      final key = PlayUrlCache.cacheKey(t.id, quality);
      if (_urlPreResolveInFlight.contains(key)) continue;
      if (_urlPreResolveQueue.any((e) => e.id == t.id)) continue;
      _urlPreResolveQueue.add(t);
    }
    while (_urlPreResolveQueue.length > maxUrlPreResolveQueueSize) {
      _urlPreResolveQueue.removeAt(0);
    }
    pumpLightUrlPreResolves();
  }

  /// Speculatively warms a single track's URL immediately on touch-down (`onTapDown`).
  void speculativeTouchWarm(MusicTrack track) {
    if (track.id.isEmpty) return;
    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) return;
    final quality = resolveEffectiveQuality();
    if (hasInstantCache(track, desiredQuality: quality)) return;
    if (urlCache.getCachedUrl(track.id, quality) != null) return;
    if (urlCache.isRecentlyUnplayable(track.id)) return;
    unawaited(_resolveUrlOnly(track, quality));
  }

  void pumpLightUrlPreResolves() {
    if (_disposed || scheduler.isUrgentPlayback) return;
    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) return;
    while (_activeUrlPreResolves < _maxConcurrentUrlPreResolves &&
        _urlPreResolveQueue.isNotEmpty &&
        !scheduler.isUrgentPlayback &&
        !_disposed) {
      final track = _urlPreResolveQueue.removeAt(0);
      final quality = resolveEffectiveQuality();
      final key = PlayUrlCache.cacheKey(track.id, quality);
      if (hasInstantCache(track, desiredQuality: quality) ||
          urlCache.getCachedUrl(track.id, quality) != null ||
          _urlPreResolveInFlight.contains(key)) {
        continue;
      }
      _activeUrlPreResolves++;
      unawaited(() async {
        try {
          await _resolveUrlOnly(track, quality);
        } finally {
          _activeUrlPreResolves--;
          pumpLightUrlPreResolves();
        }
      }());
    }
  }

  Future<void> _resolveUrlOnly(MusicTrack track, String quality) async {
    final key = PlayUrlCache.cacheKey(track.id, quality);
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
            // Silent light pre-resolve failure.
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
        urlCache.saveCachedUrl(track.id, quality, hit.url, hit.sourceId);
      }
    } catch (_) {
      // Silent background URL pre-resolve.
    } finally {
      _urlPreResolveInFlight.remove(key);
    }
  }

  /// Proactively warms the exact upcoming track (head + tail-moov into AudioCacheProxy
  /// plus cover/lyric assets) when playback reaches <= 25s remaining (or < 35s short tracks).
  /// Cancels any previous in-flight predictive warmup cleanly.
  void warmPredictiveNext(MusicTrack track) {
    if (_disposed || track.id.isEmpty) return;
    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) return;
    final quality = resolveEffectiveQuality();
    scheduler.scheduleAssets(track, includeComments: true);
    if (hasInstantCache(track, desiredQuality: quality)) return;

    cancelPredictiveNext();
    final gen = ++_predictiveGeneration;
    final token = CancelToken();
    _predictiveCancelToken = token;

    scheduler.forgetCompleted(track.id);
    unawaited(() async {
      try {
        if (_disposed || token.isCancelled || gen != _predictiveGeneration) return;
        await prefetchTrack(track, cancelToken: token);
      } catch (_) {
        // Predictive warmup is best-effort.
      } finally {
        if (identical(_predictiveCancelToken, token)) {
          _predictiveCancelToken = null;
        }
      }
    }());
  }

  /// Cancels any in-flight predictive next-track warmup (called on skip, queue change, stop, or dispose).
  void cancelPredictiveNext() {
    _predictiveGeneration++;
    final token = _predictiveCancelToken;
    _predictiveCancelToken = null;
    if (token != null && !token.isCancelled) {
      token.cancel('predictive warmup superseded');
    }
  }

  void releasePagePrefetch(String owner) {
    scheduler.release(owner);
  }

  void notifyQualityChanged() {
    scheduler.resetQualityCache();
  }

  Future<void> prefetchTrackAssets(
    MusicTrack track, {
    required bool includeComments,
  }) async {
    final tasks = <Future<void>>[
      resolveLyric(track).then((_) {}).catchError((_) {}),
      if (CoverUrlUtils.normalizeUrl(track.picUrl) == null)
        resolveCoverUrl(track).then((_) {}).catchError((_) {}),
      if (includeComments && commentAggregator != null)
        commentAggregator!
            .fetchAggregatedHotComments(track)
            .then((_) {})
            .catchError((_) {}),
    ];
    await Future.wait(tasks);
  }

  /// Prefetches a single track into local audio cache (shared with foreground playback
  /// via [_inFlightAudio]) and holds the worker slot up to 25s until download finishes.
  Future<void> prefetchTrack(MusicTrack track, {CancelToken? cancelToken}) async {
    if (_disposed || cancelToken?.isCancelled == true) return;
    if (hasValidDownloadedAudio(track)) return;
    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) return;
    final quality = resolveEffectiveQuality();
    final targetIdx = kQualityOrder.indexOf(quality);
    final satisfiedTiers =
        targetIdx >= 0 ? kQualityOrder.sublist(targetIdx) : <String>[quality];
    for (final q in satisfiedTiers) {
      final k = AudioCacheProxy.cacheKey(track.id, q);
      if (cacheProxy.getCompleteFile(k) != null ||
          cacheProxy.isDownloading(k) ||
          _prefetchInFlight.contains(k)) {
        return;
      }
    }
    // Stop at the first already-cached tier so upgrading e.g. 320k -> flac
    // only races strictly higher tiers (['flac']) and never downloads worse tiers ('128k').
    final tiers = <String>[];
    for (final q in TrackStreamRacer.fallbackTiersFor(quality)) {
      final k = AudioCacheProxy.cacheKey(track.id, q);
      if (cacheProxy.getCompleteFile(k) != null ||
          cacheProxy.isDownloading(k) ||
          _prefetchInFlight.contains(k)) {
        break;
      }
      tiers.add(q);
    }
    if (tiers.isEmpty) return;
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
        if (!completer.isCompleted) {
          completer.completeError(Exception('No eligible sources'));
        }
        return;
      }

      final tried = <String>{};
      ValidatedAudioStream? winner;
      for (var wave = 0; wave < 2 && winner == null; wave++) {
        if (wave > 0) {
          await sourcePool.init();
          eligible = sourcePool.eligibleSourcesFor(track.source, quality);
        }
        final specs = streamRacer.buildWaveSpecs(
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
            platform: track.source,
            maxConcurrency: specs.length,
            outerCancel: cancelToken,
            onAttempt: (compositeId, outcome, latencyMs, _) {
              if (_disposed || cancelToken?.isCancelled == true) return;
              final parts = compositeId.split('@');
              final rawSourceId = parts.first;
              final tier = parts.length > 1 ? parts[1] : quality;
              try {
                scorer.recordAttempt(
                  sourceId: rawSourceId,
                  platform: track.source,
                  quality: tier,
                  outcome: outcome,
                  latencyMs: latencyMs,
                );
              } catch (_) {}
            },
          );
        } catch (_) {
          // Try wave 2 if wave 1 failed.
        }
      }

      if (winner == null) {
        if (tried.isNotEmpty) {
          scorer.releaseTrackWideCooldown(tried, track.source, quality);
          // Never poison PlayUrlCache._unplayableUntilMs from background prefetch:
          // prefetch only races primary-platform sources without cross-platform fallback,
          // and PrefetchScheduler._audioDone already prevents background retry loops.
        }
        if (!completer.isCompleted) {
          completer.completeError(Exception('Prefetch waves exhausted'));
        }
        return;
      }

      final winnerParts = winner.sourceId.split('@');
      final winnerSource = winnerParts.first;
      final winnerQuality = winnerParts.length > 1 ? winnerParts[1] : quality;
      final cacheKey = AudioCacheProxy.cacheKey(track.id, winnerQuality);
      urlCache.saveCachedUrl(track.id, winnerQuality, winner.url, winnerSource);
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
      // (capped at 25s) so background downloads never fan out and starve active playback.
      try {
        await cacheProxy
            .waitForDownload(cacheKey)
            .timeout(defaultPrefetchSlotHoldTimeout);
      } catch (_) {}
      onLog?.call(
        'info',
        '[prefetch] cached ${track.name} via $winnerSource ($winnerQuality)',
      );
    } catch (e) {
      if (!completer.isCompleted) completer.completeError(e);
      // Prefetch failures are silent.
    } finally {
      _prefetchInFlight.remove(flightKey);
      _inFlightAudio.remove(flightKey);
    }
  }

  void dispose() {
    _disposed = true;
    _upgradeDelayTimer?.cancel();
    _upgradeDelayTimer = null;
    for (final token in List<CancelToken>.from(_upgradeCancelTokens)) {
      if (!token.isCancelled) token.cancel('warmup disposed');
    }
    _upgradeCancelTokens.clear();
    cancelPredictiveNext();
    _urlPreResolveQueue.clear();
    unawaited(_networkSub?.cancel());
    _networkSub = null;
    scheduler.dispose();
  }
}
