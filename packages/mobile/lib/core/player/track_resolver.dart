import 'dart:io';

import 'package:dio/dio.dart';

import '../cache/audio_cache_proxy.dart';
import '../catalog/catalog_engine.dart';
import '../comments/comment_aggregator.dart';
import '../download/download_models.dart';
import '../download/download_store.dart';
import '../models/music_models.dart';
import '../net/network_probe.dart';
import '../sources/lx_source_sandbox.dart';
import '../sources/source_racer.dart';
import '../sources/source_scorer.dart';
import '../storage/mobile_database.dart';
import 'cross_platform_track_matcher.dart';
import 'play_url_cache.dart';
import 'prefetch_scheduler.dart';
import 'source_preference_store.dart';
import 'track_stream_racer.dart';
import 'track_warmup_coordinator.dart';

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

/// Thin facade coordinating downloads, local/URL caches, multi-wave hedged
/// source racing, cross-platform matching, and background warmup submodules.
class TrackResolver {
  TrackResolver({
    required this.db,
    required this.catalog,
    required this.sourcePool,
    required this.scorer,
    required this.racer,
    required this.cacheProxy,
    this.downloadStore,
    this.commentAggregator,
    this.networkProbe,
    SourcePreferenceStore? preferenceStore,
    this.onLog,
  }) : preferenceStore = preferenceStore ?? SourcePreferenceStore(db: db) {
    _urlCache = PlayUrlCache(db: db);
    _matcher = CrossPlatformTrackMatcher(catalog: catalog, networkProbe: networkProbe);
    _streamRacer = TrackStreamRacer(
      sourcePool: sourcePool, scorer: scorer, racer: racer, cacheProxy: cacheProxy,
      urlCache: _urlCache, matcher: _matcher, networkProbe: networkProbe, onLog: onLog,
    );
    _warmup = TrackWarmupCoordinator(
      sourcePool: sourcePool, scorer: scorer, racer: racer, cacheProxy: cacheProxy,
      urlCache: _urlCache, streamRacer: _streamRacer,
      resolveEffectiveQuality: effectiveNetworkQuality,
      hasInstantCache: hasInstantCache,
      hasValidDownloadedAudio: (track) => _getValidDownloadedAudio(track) != null,
      resolveLyric: resolveLyric, resolveCoverUrl: resolveCoverUrl,
      commentAggregator: commentAggregator, networkProbe: networkProbe, onLog: onLog,
    );
  }

  static const String autoQualityDowngradeSettingKey = 'auto_quality_downgrade';
  static const int urgentPrimaryLimit = TrackStreamRacer.urgentPrimaryLimit;
  static const int urgentHedgeLimit = TrackStreamRacer.urgentHedgeLimit;
  static const Duration urgentHedgeDelay = TrackStreamRacer.urgentHedgeDelay;
  static const Duration urgentAlternativeTriggerDelay = TrackStreamRacer.urgentAlternativeTriggerDelay;
  static const Duration urgentTotalTimeout = TrackStreamRacer.urgentTotalTimeout;
  static const int backgroundPrimaryLimit = TrackStreamRacer.backgroundPrimaryLimit;
  static const int backgroundHedgeLimit = TrackStreamRacer.backgroundHedgeLimit;
  static const int queuePrefetchLookahead = TrackWarmupCoordinator.defaultQueuePrefetchLookahead;

  final MobileDatabase db;
  final CatalogEngine catalog;
  final LxSourcePool sourcePool;
  final SourceScorer scorer;
  final SourceRacer racer;
  final AudioCacheProxy cacheProxy;
  final DownloadStore? downloadStore;
  final CommentAggregator? commentAggregator;
  final NetworkProbeService? networkProbe;
  final SourcePreferenceStore preferenceStore;
  final void Function(String level, String message)? onLog;

  late final PlayUrlCache _urlCache;
  late final CrossPlatformTrackMatcher _matcher;
  late final TrackStreamRacer _streamRacer;
  late final TrackWarmupCoordinator _warmup;
  int _foregroundResolveCount = 0;

  PrefetchScheduler get scheduler => _warmup.scheduler;
  bool get isForegroundResolving => _foregroundResolveCount > 0;
  String get preferredQuality => db.getSetting('preferred_quality') ?? '128k';
  bool get autoQualityDowngradeEnabled =>
      (db.getSetting(autoQualityDowngradeSettingKey) ?? 'true') != 'false';

  String effectiveNetworkQuality({String? preferred}) {
    final base = preferred ?? preferredQuality;
    final probe = networkProbe;
    if (probe == null) return base;
    return probe.currentPolicy.resolveEffectiveQuality(
      base,
      autoDowngradeEnabled: autoQualityDowngradeEnabled,
    );
  }

  ({DownloadedTrackRecord record, File file})? _getValidDownloadedAudio(MusicTrack track) {
    final store = downloadStore;
    if (store == null) return null;
    final record = store.getDownloadedTrack(buildTrackKey(track));
    if (record == null) return null;
    try {
      final file = store.audioFileFor(record.audioFileKey);
      if (file.existsSync() && file.lengthSync() > 0) return (record: record, file: file);
      onLog?.call('warn', '[resolver] downloaded audio missing or empty for ${track.name} (${record.audioFileKey}), falling back');
    } catch (e) {
      onLog?.call('warn', '[resolver] downloaded audio check failed for ${track.name} (${record.audioFileKey}): $e');
    }
    return null;
  }

  bool hasInstantCache(MusicTrack track, {String? desiredQuality}) {
    if (_getValidDownloadedAudio(track) != null) return true;
    final target = desiredQuality ?? preferredQuality;
    final idx = kQualityOrder.indexOf(target);
    final tiers = <String>{
      ...TrackStreamRacer.fallbackTiersFor(target),
      if (idx >= 0) ...kQualityOrder.sublist(idx),
    };
    for (final q in tiers) {
      final key = AudioCacheProxy.cacheKey(track.id, q);
      if (cacheProxy.getCompleteFile(key) != null || cacheProxy.isDownloading(key)) return true;
    }
    return false;
  }

  bool isRecentlyUnplayable(String trackId) => _urlCache.isRecentlyUnplayable(trackId);

  static bool isSameSongCandidate(MusicTrack orig, MusicTrack cand) =>
      CrossPlatformTrackMatcher.isSameSongCandidate(orig, cand);

  /// 4-tier waterfall: DownloadStore -> AudioCacheProxy -> in-flight join (700ms)
  /// / Tier-2 URL cache fast-open -> multi-wave hedged racing + cross-platform fallback.
  /// Prioritizes any locally remembered per-track source preference unless [bypassPreference] is true.
  Future<ResolvedPlayableMedia> resolveForPlayback(
    MusicTrack track, {
    String? desiredQuality,
    CancelToken? cancelToken,
    bool allowNegativeCache = false,
    bool bypassPreference = false,
    void Function(String stage)? onStage,
  }) async {
    if (!bypassPreference) {
      final savedPref = preferenceStore.getPreference(track);
      final prefTrack = savedPref?.track;
      if (prefTrack != null &&
          (prefTrack.source != track.source || prefTrack.musicId != track.musicId)) {
        try {
          onLog?.call(
            'info',
            '[resolver] prioritizing saved source preference ${prefTrack.source}:${prefTrack.musicId} for ${track.name}',
          );
          return await _resolveSingleTrackForPlayback(
            prefTrack,
            desiredQuality: desiredQuality,
            cancelToken: cancelToken,
            allowNegativeCache: false,
            onStage: onStage,
          );
        } catch (_) {
          if (cancelToken?.isCancelled == true) rethrow;
          onLog?.call(
            'warn',
            '[resolver] saved preferred source ${prefTrack.source} failed for ${track.name}, falling back to ${track.source}',
          );
        }
      }
    }
    return _resolveSingleTrackForPlayback(
      track,
      desiredQuality: desiredQuality,
      cancelToken: cancelToken,
      allowNegativeCache: allowNegativeCache,
      onStage: onStage,
    );
  }

  Future<ResolvedPlayableMedia> _resolveSingleTrackForPlayback(
    MusicTrack track, {
    String? desiredQuality,
    CancelToken? cancelToken,
    bool allowNegativeCache = false,
    void Function(String stage)? onStage,
  }) async {
    final userPreferred = desiredQuality ?? preferredQuality;
    final cacheTiers = TrackStreamRacer.fallbackTiersFor(userPreferred);

    final downloaded = _getValidDownloadedAudio(track);
    if (downloaded != null) {
      final rec = downloaded.record;
      _urlCache.clearUnplayable(track.id);
      onLog?.call('info', '[resolver] download hit ${track.name} (${rec.actualQuality})');
      return ResolvedPlayableMedia(
        uri: Uri.file(downloaded.file.path),
        cacheKey: 'download:${rec.trackKey}:${rec.actualQuality}',
        quality: rec.actualQuality, fromCache: true,
        localFile: downloaded.file, sourceName: 'download',
      );
    }

    for (final q in cacheTiers) {
      final key = AudioCacheProxy.cacheKey(track.id, q);
      final completeFile = cacheProxy.getCompleteFile(key);
      if (completeFile != null) {
        _urlCache.clearUnplayable(track.id);
        cacheProxy.setPinnedKey(key);
        onLog?.call('info', '[resolver] cache hit ${track.name} ($q)');
        return ResolvedPlayableMedia(
          uri: Uri.file(completeFile.path), cacheKey: key, quality: q,
          fromCache: true, localFile: completeFile, sourceName: '本地缓存',
        );
      }
      if (cacheProxy.isDownloading(key)) {
        _urlCache.clearUnplayable(track.id);
        await cacheProxy.ensureRunning();
        cacheProxy.setPinnedKey(key);
        onLog?.call('info', '[resolver] attach prefetch stream ${track.name} ($q)');
        return ResolvedPlayableMedia(
          uri: Uri.parse('http://127.0.0.1:${cacheProxy.port}/track/$key'),
          cacheKey: key, quality: q, fromCache: true, sourceName: '预取缓存',
        );
      }
    }

    if (networkProbe?.snapshot.tier == NetworkQualityTier.offline) {
      throw const SocketException('Network offline');
    }
    if (allowNegativeCache && isRecentlyUnplayable(track.id)) {
      onLog?.call('info', '[resolver] fast-skip recently unplayable ${track.name}');
      throw Exception('该曲目暂无可用音源 (${track.name})');
    }
    _urlCache.clearUnplayable(track.id);

    final requestedQuality = desiredQuality ?? effectiveNetworkQuality(preferred: userPreferred);
    if (requestedQuality != userPreferred && networkProbe != null) {
      final snap = networkProbe!.snapshot;
      onLog?.call('info', '[resolver] adaptive quality: $userPreferred -> $requestedQuality (${snap.tier.name}, score=${snap.score})');
    }
    final tiers = TrackStreamRacer.fallbackTiersFor(requestedQuality);

    try {
      _foregroundResolveCount++;
      scheduler.beginUrgentPlayback();

      final joinKey = AudioCacheProxy.cacheKey(track.id, requestedQuality);
      final joined = await _warmup.joinInFlightAudio(joinKey, cancelToken: cancelToken);
      if (joined != null) {
        onLog?.call('info', '[resolver] joined in-flight prefetch ${track.name} (${joined.quality})');
        return joined;
      }

      for (final q in tiers) {
        final cachedUrl = _urlCache.getCachedUrl(track.id, q);
        if (cachedUrl == null) continue;
        try {
          final validated = await racer.openAndValidateUrl(
            sourceId: '${cachedUrl.sourceName}@$q',
            url: cachedUrl.url,
            trackInterval: track.interval,
            platform: track.source,
            cancelToken: cancelToken,
          );
          if (cancelToken?.isCancelled == true) {
            validated.cancelToken.cancel('canceled after url-cache open');
            throw Exception('Race canceled');
          }
          final cacheKey = AudioCacheProxy.cacheKey(track.id, q);
          final proxyUri = await cacheProxy.startCachingStream(cacheKey, validated);
          cacheProxy.setPinnedKey(cacheKey);
          onLog?.call('info', '[resolver] url-cache fast-start ${track.name} via ${cachedUrl.sourceName} ($q/${validated.fileType}, ${validated.latencyMs} ms)');
          return ResolvedPlayableMedia(
            uri: proxyUri, cacheKey: cacheKey, quality: q,
            fromCache: false, sourceName: cachedUrl.sourceName,
          );
        } catch (_) {
          if (cancelToken?.isCancelled == true) rethrow;
          _urlCache.evictCachedUrl(track.id, q);
        }
      }

      return await _streamRacer.raceForPlayback(
        track: track, requestedQuality: requestedQuality, tiers: tiers,
        cancelToken: cancelToken, onStage: onStage,
      );
    } finally {
      _foregroundResolveCount--;
      scheduler.endUrgentPlayback();
      _warmup.pumpLightUrlPreResolves();
    }
  }

  void prefetchUpcoming(List<MusicTrack> queue, int currentIndex) =>
      _warmup.prefetchUpcoming(queue, currentIndex);

  void warmPredictiveNext(MusicTrack track) => _warmup.warmPredictiveNext(track);

  void cancelPredictiveNext() => _warmup.cancelPredictiveNext();

  void claimPagePrefetch(String owner, List<MusicTrack> tracks, {int limit = 10}) =>
      _warmup.claimPagePrefetch(owner, tracks, limit: limit);

  void scheduleLightUrlPreResolve(Iterable<MusicTrack> tracks) =>
      _warmup.scheduleLightUrlPreResolve(tracks);

  void speculativeTouchWarm(MusicTrack track) => _warmup.speculativeTouchWarm(track);

  void releasePagePrefetch(String owner) => _warmup.releasePagePrefetch(owner);

  void notifyQualityChanged() => _warmup.notifyQualityChanged();

  Future<void> prefetchTrack(MusicTrack track) => _warmup.prefetchTrack(track);

  Future<({ValidatedAudioStream validated, String actualQuality})?>
      resolveAudioStreamForDownload(
    MusicTrack track,
    String requestedQuality, {
    CancelToken? cancelToken,
  }) =>
          _streamRacer.resolveAudioStreamForDownload(
            track, requestedQuality, cancelToken: cancelToken,
          );

  Future<LyricData?> resolveLyric(MusicTrack track) async {
    final downloaded = db.getDownloadedLyric(track.id);
    if (downloaded != null) return downloaded;
    final cached = db.getCachedLyric(track.id);
    if (cached != null) return cached;
    final fetched = await catalog.getMusicLyric(track);
    if (fetched != null) db.saveCachedLyric(track, fetched);
    return fetched;
  }

  Future<String?> resolveCoverUrl(
    MusicTrack track, {
    bool ignoreExistingPicUrl = false,
  }) async {
    final primary = await catalog.getMusicPic(track, ignoreExistingPicUrl: ignoreExistingPicUrl);
    if (primary != null && primary.isNotEmpty) return primary;
    return _matcher.searchFallbackCoverUrl(track);
  }

  void dispose() => _warmup.dispose();
}
