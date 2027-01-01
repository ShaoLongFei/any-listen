import 'dart:async';

import '../cache/audio_cache_proxy.dart';
import '../models/music_models.dart';
import '../net/network_probe.dart';
import '../storage/mobile_database.dart';
import 'download_enrichment_service.dart';
import 'download_models.dart';
import 'download_playlist_sync.dart';
import 'download_scheduler.dart';
import 'download_store.dart';
import 'download_task_executor.dart';
import 'download_types.dart';

export 'download_types.dart';

/// 3-slot concurrent offline download scheduler with:
/// - Zero-network `DownloadStore` reuse & `AudioCacheProxy` adoption
/// - Atomic `.part` writes with non-empty, length, and placeholder SHA-256 validation
/// - Safe quality upgrades (never clobbering existing lower-quality files on failure)
/// - `wifiOnly` cellular guard with automatic `waiting_wifi` <-> `queued` transitions
/// - Disk-space guard (pauses active/queued tasks below 200 MiB)
/// - User playlist auto-sync hooks (ignoring `default` and `last_played`)
class DownloadService {
  DownloadService({
    required this.store,
    required this.db,
    required this._resolveAudioStream,
    this.cacheProxy,
    this.networkProbe,
    this._resolveLyric,
    this._fetchCoverBytes,
    this._resolveCoverUrl,
    this._isForegroundBusy,
    this._getFreeDiskBytes,
    this.foregroundNotifier,
    this.maxConcurrent = defaultMaxConcurrent,
    this.maxRetries = defaultMaxRetries,
    this.retryDelay = defaultRetryDelay,
    this.minFreeDiskBytes = defaultMinFreeDiskBytes,
    this.progressThrottle = const Duration(milliseconds: 250),
    this.foregroundYieldDelay = const Duration(milliseconds: 250),
    this.onLog,
  }) {
    _scheduler = DownloadScheduler(
      store: store,
      networkProbe: networkProbe,
      foregroundNotifier: foregroundNotifier,
      isForegroundBusy: _isForegroundBusy,
      getFreeDiskBytes: _getFreeDiskBytes,
      maxConcurrent: maxConcurrent,
      maxRetries: maxRetries,
      retryDelay: retryDelay,
      minFreeDiskBytes: minFreeDiskBytes,
      progressThrottle: progressThrottle,
      foregroundYieldDelay: foregroundYieldDelay,
      wifiOnlySettingKey: wifiOnlySettingKey,
      onLog: onLog,
      onExecuteTask: (task, token) => _executor.executeTask(task, token),
    );
    _enrichment = DownloadEnrichmentService(
      store: store,
      networkProbe: networkProbe,
      fetchCoverBytes: _fetchCoverBytes,
      resolveCoverUrl: _resolveCoverUrl,
      resolveLyric: _resolveLyric,
      isDisposed: () => _scheduler.isDisposed,
      onSnapshotDirty: _scheduler.emitNow,
    );
    _executor = DownloadTaskExecutor(
      store: store,
      scheduler: _scheduler,
      enrichment: _enrichment,
      resolveAudioStream: _resolveAudioStream,
      cacheProxy: cacheProxy,
      placeholderAudioSha256: kPlaceholderAudioSha256,
      progressThrottle: progressThrottle,
      onLog: onLog,
    );
    _playlistSync = DownloadPlaylistSync(
      store: store,
      scheduler: _scheduler,
      enqueueOrBindTrack: _enqueueOrBindTrack,
      removeCollection: removeCollection,
    );
  }

  static const int defaultMaxConcurrent = 3;
  static const int defaultMaxRetries = 3;
  static const Duration defaultRetryDelay = Duration(seconds: 2);
  static const Duration defaultMaxRetryDelay =
      DownloadScheduler.defaultMaxRetryDelay;
  static const String wifiOnlySettingKey = 'download_wifi_only';
  static const int defaultMinFreeDiskBytes = 200 * 1024 * 1024;
  static const String kPlaceholderAudioSha256 =
      '02abc227f1cce24fc02e38b26404442b124f9c8d96dd9c9a85f204c670d40b52';

  final DownloadStore store;
  final MobileDatabase db;
  final AudioCacheProxy? cacheProxy;
  final NetworkProbeService? networkProbe;
  final DownloadForegroundNotifier? foregroundNotifier;
  final DownloadAudioResolver _resolveAudioStream;
  final DownloadLyricResolver? _resolveLyric;
  final DownloadCoverFetcher? _fetchCoverBytes;
  final DownloadCoverUrlResolver? _resolveCoverUrl;
  final bool Function()? _isForegroundBusy;
  final Future<int> Function()? _getFreeDiskBytes;
  final int maxConcurrent;
  final int maxRetries;
  final Duration retryDelay;
  final int minFreeDiskBytes;
  final Duration progressThrottle;
  final Duration foregroundYieldDelay;
  final void Function(String level, String message)? onLog;

  late final DownloadScheduler _scheduler;
  late final DownloadEnrichmentService _enrichment;
  late final DownloadTaskExecutor _executor;
  late final DownloadPlaylistSync _playlistSync;

  bool _initialized = false;
  int _seq = 0;

  Stream<DownloadOverviewSnapshot> get stream => _scheduler.stream;
  DownloadOverviewSnapshot get snapshot => _scheduler.snapshot;
  Stream<Map<String, DownloadedTrackSummary>> get downloadedIndexStream =>
      _scheduler.downloadedIndexStream;
  Map<String, DownloadedTrackSummary> get downloadedIndex =>
      _scheduler.downloadedIndex;
  DownloadedTrackSummary? getDownloadedSummary(String trackKey) =>
      _scheduler.downloadedIndex[db.resolveCanonicalTrackKey(trackKey)];
  void refreshDownloadedIndex() => _scheduler.refreshDownloadedIndex();
  bool get wifiOnlyEnabled => _scheduler.wifiOnlyEnabled;

  Future<void> init() async {
    if (_initialized || _scheduler.isDisposed) return;
    _initialized = true;
    _scheduler.init();
    unawaited(backfillMissingCovers());
  }

  /// Best-effort background backfill for missing/broken track & collection covers.
  Future<int> backfillMissingCovers({
    String? prioritizeCollectionId,
    int maxPerRun = 300,
    bool force = false,
  }) =>
      _enrichment.backfillMissingCovers(
        prioritizeCollectionId: prioritizeCollectionId,
        maxPerRun: maxPerRun,
        force: force,
      );

  Future<void> dispose() => _scheduler.dispose();

  // ---- Settings & Task Controls ----

  void setWifiOnly(bool enabled) => _scheduler.setWifiOnly(enabled);
  Future<void> pauseTask(String taskIdOrAll) => _scheduler.pauseTask(taskIdOrAll);
  Future<void> retryTask(String taskIdOrAll) => _scheduler.retryTask(taskIdOrAll);
  Future<void> cancelTask(String taskIdOrAll) => _scheduler.cancelTask(taskIdOrAll);

  Future<void> resumeTask(String taskIdOrAll, {bool allowCellular = false}) =>
      _scheduler.resumeTask(taskIdOrAll, allowCellular: allowCellular);

  /// Computes exponential backoff delay for a 1-indexed [retryAttempt]:
  /// `retryDelay * 2^(retryAttempt - 1)`, capped at [defaultMaxRetryDelay] (or
  /// [retryDelay] if larger). With default `2s` base: `2s -> 4s -> 8s`.
  Duration computeRetryDelay(int retryAttempt) =>
      _scheduler.computeRetryDelay(retryAttempt);

  // ---- Enqueue & Upgrade ----

  Future<void> enqueueTracks(
    List<MusicTrack> tracks,
    String quality, {
    bool allowCellular = false,
  }) async {
    if (_scheduler.isDisposed || tracks.isEmpty) return;
    final normalizedQuality = _normalizeQuality(quality);
    final now = DateTime.now().millisecondsSinceEpoch;
    for (final track in tracks) {
      _enqueueOrBindTrack(
        track: track, requestedQuality: normalizedQuality,
        targetSingle: true, targetCollectionId: null,
        allowCellular: allowCellular, now: now,
      );
    }
    _emitAndPump();
  }

  Future<void> enqueueCollection(
    DownloadCollectionMeta colMeta,
    List<MusicTrack> tracks,
    String quality, {
    bool autoSync = false,
    bool allowCellular = false,
  }) async {
    if (_scheduler.isDisposed) return;
    if (colMeta.kind == DownloadCollectionKind.user &&
        DownloadPlaylistSync.ignoredPlaylistIds.contains(colMeta.sourceListId)) {
      throw ArgumentError(
        'Collection download is not supported for playlist "${colMeta.sourceListId}"',
      );
    }

    final normalizedQuality = _normalizeQuality(quality);
    final now = DateTime.now().millisecondsSinceEpoch;
    final existingCol = store.getCollection(colMeta.collectionId);
    final colTracks = <DownloadCollectionTrackRecord>[];
    final seen = <String>{};
    for (final track in tracks) {
      final trackKey = buildTrackKey(track);
      if (!seen.add(trackKey)) continue;
      final existingTrack = store.getDownloadedTrack(trackKey);
      final satisfied = existingTrack != null &&
          downloadQualityRank(existingTrack.actualQuality) >=
              downloadQualityRank(normalizedQuality) &&
          store.audioFileExists(existingTrack.audioFileKey);
      colTracks.add(DownloadCollectionTrackRecord(
        collectionId: colMeta.collectionId,
        trackKey: trackKey,
        position: (colTracks.length + 1) * MobileDatabase.sparsePositionStep,
        track: track,
        status: satisfied
            ? DownloadTaskStatus.completed
            : _scheduler.initialTaskStatus(allowCellular: allowCellular),
        addedAt: now,
      ));
    }

    final colCoverUrl = _normalizeOptional(colMeta.coverUrl);
    store.upsertCollection(
      DownloadCollectionRecord(
        collectionId: colMeta.collectionId,
        kind: colMeta.kind,
        sourceListId: colMeta.sourceListId,
        sourcePlatform: colMeta.sourcePlatform,
        name: colMeta.name,
        author: colMeta.author,
        description: colMeta.description,
        coverFileKey: existingCol?.coverFileKey,
        coverUrl: colCoverUrl,
        preferredQuality: normalizedQuality,
        autoSync: autoSync,
        totalCount: colTracks.length,
        createdAt: existingCol?.createdAt ?? now,
        updatedAt: now,
      ),
      colTracks,
    );

    if (colCoverUrl != null &&
        (existingCol?.coverFileKey == null ||
            !store.coverFileExists(existingCol!.coverFileKey!))) {
      unawaited(
        _enrichment.fetchAndPersistCollectionCover(colMeta.collectionId, colCoverUrl),
      );
    }

    for (final track in tracks) {
      _enqueueOrBindTrack(
        track: track, requestedQuality: normalizedQuality,
        targetSingle: false, targetCollectionId: colMeta.collectionId,
        allowCellular: allowCellular, now: now,
      );
    }
    _emitAndPump();
  }

  Future<void> upgradeCollectionQuality(
    String collectionId,
    String newQuality, {
    bool allowCellular = false,
  }) async {
    if (_scheduler.isDisposed) return;
    final col = store.getCollection(collectionId);
    if (col == null) return;
    final normalizedQuality = _normalizeQuality(newQuality);
    store.updateCollectionMeta(collectionId, preferredQuality: normalizedQuality);

    final now = DateTime.now().millisecondsSinceEpoch;
    for (final ct in store.getCollectionTracks(collectionId)) {
      _enqueueOrBindTrack(
        track: ct.toMusicTrack(), requestedQuality: normalizedQuality,
        targetSingle: false, targetCollectionId: collectionId,
        allowCellular: allowCellular, now: now,
      );
    }
    _emitAndPump();
  }

  // ---- Removal & Collection Retry ----

  Future<int> removeSingleTracks(List<String> trackKeys) async {
    if (_scheduler.isDisposed || trackKeys.isEmpty) return 0;
    final keySet = trackKeys.toSet();
    return _removeWithCleanup(
      (t) => keySet.contains(t.trackKey) && t.targetCollections.isEmpty,
      () => store.removeSingleTracks(trackKeys),
    );
  }

  Future<int> removeCollection(String collectionId) async {
    if (_scheduler.isDisposed) return 0;
    return _removeWithCleanup(
      (t) =>
          !t.targetSingle &&
          t.targetCollections.length == 1 &&
          t.targetCollections.first == collectionId,
      () => store.removeCollection(collectionId),
    );
  }

  /// Detaches a single track from a downloaded collection, canceling any
  /// pending task that only targeted that collection, and runs orphan file GC.
  Future<int> detachTrackFromCollection(String collectionId, String trackKey) async {
    if (_scheduler.isDisposed) return 0;
    return _removeWithCleanup(
      (t) =>
          t.trackKey == trackKey &&
          !t.targetSingle &&
          t.targetCollections.length == 1 &&
          t.targetCollections.first == collectionId,
      () => store.detachTrackFromCollection(collectionId, trackKey),
    );
  }

  /// Retries all failed tracks belonging to [collectionId], re-enqueueing
  /// tracks whose task row no longer exists without altering collection size.
  Future<void> retryCollectionFailed(
    String collectionId, {
    String? onlyTrackKey,
  }) async {
    if (_scheduler.isDisposed) return;
    final col = store.getCollection(collectionId);
    if (col == null) return;

    final failedRows = store
        .getCollectionTracks(collectionId)
        .where((ct) =>
            ct.status == DownloadTaskStatus.failed &&
            (onlyTrackKey == null || ct.trackKey == onlyTrackKey))
        .toList();
    if (failedRows.isEmpty) return;

    final tasksByKey = {for (final t in store.listTasks()) t.trackKey: t};
    final now = DateTime.now().millisecondsSinceEpoch;
    for (final ct in failedRows) {
      final task = tasksByKey[ct.trackKey];
      if (task != null &&
          task.status == DownloadTaskStatus.failed &&
          task.targetCollections.contains(collectionId)) {
        final next = _scheduler.initialTaskStatus(allowCellular: task.allowCellular);
        store.updateTaskStatus(task.taskId, next, retryCount: 0, clearError: true);
        _scheduler.syncCollectionStatusesForTask(task, next);
      } else {
        _enqueueOrBindTrack(
          track: ct.toMusicTrack(), requestedQuality: col.preferredQuality,
          targetSingle: false, targetCollectionId: collectionId,
          allowCellular: false, now: now,
        );
      }
    }
    _emitAndPump();
  }

  // ---- User Playlist Auto-Sync Hooks ----

  Future<void> onUserPlaylistTracksAdded(String listId, List<MusicTrack> tracks) =>
      _playlistSync.onUserPlaylistTracksAdded(listId, tracks);

  Future<void> onUserPlaylistTracksRemoved(String listId, List<MusicTrack> tracks) =>
      _playlistSync.onUserPlaylistTracksRemoved(listId, tracks);

  Future<void> onUserPlaylistRenamed(String listId, String name) =>
      _playlistSync.onUserPlaylistRenamed(listId, name);

  Future<void> onUserPlaylistDeleted(String listId) =>
      _playlistSync.onUserPlaylistDeleted(listId);

  // ---- Internal Helpers ----

  Future<int> _removeWithCleanup(
    bool Function(DownloadTaskRecord task) shouldCancel,
    int Function() applyRemove,
  ) async {
    final cleanups = <Future<void>>[];
    for (final task in store.listTasks()) {
      if (shouldCancel(task)) {
        _scheduler.cancelRetryTimer(task.taskId);
        final cleanup = _scheduler.cancelActiveTask(
          task.taskId,
          DownloadCancelReason.canceled,
        );
        if (cleanup != null) cleanups.add(cleanup);
      }
    }
    // Commit SQLite deletion before awaiting cleanup so concurrent active-task
    // exits cannot dispatch queued siblings and dispose() cannot drop deletes.
    final removed = applyRemove();
    if (cleanups.isNotEmpty) {
      await _scheduler.awaitCleanups(cleanups);
    }
    if (!_scheduler.isDisposed) {
      _scheduler.emitNow();
    }
    return removed;
  }

  void _enqueueOrBindTrack({
    required MusicTrack track,
    required String requestedQuality,
    required bool targetSingle,
    required String? targetCollectionId,
    required bool allowCellular,
    required int now,
  }) {
    final trackKey = buildTrackKey(track);
    final existing = store.getDownloadedTrack(trackKey);
    final existingValid =
        existing != null && store.audioFileExists(existing.audioFileKey);

    if (existingValid &&
        downloadQualityRank(existing.actualQuality) >=
            downloadQualityRank(requestedQuality)) {
      if (targetSingle && !existing.isSingle) {
        store.upsertDownloadedTrack(existing.copyWith(
          isSingle: true,
          singleAddedAt: existing.singleAddedAt ?? now,
          updatedAt: now,
        ));
      }
      if (targetCollectionId != null) {
        store.updateCollectionTrackStatus(
          targetCollectionId, trackKey, DownloadTaskStatus.completed,
        );
      }
      return;
    }

    store.upsertTask(DownloadTaskRecord(
      taskId: 'dl_${DateTime.now().millisecondsSinceEpoch}_${_seq++}',
      trackKey: trackKey,
      track: track,
      requestedQuality: requestedQuality,
      targetSingle: targetSingle,
      targetCollections: targetCollectionId == null ? const [] : <String>[targetCollectionId],
      status: _scheduler.initialTaskStatus(allowCellular: allowCellular),
      allowCellular: allowCellular,
      createdAt: now,
      updatedAt: now,
    ));

    final merged = store.findTaskByTrackKey(trackKey);
    if (merged == null) return;
    final canPromoteWaiting = merged.status == DownloadTaskStatus.waitingWifi &&
        (allowCellular || !_scheduler.shouldWaitForWifi(allowCellular: merged.allowCellular));
    if (canPromoteWaiting || merged.status == DownloadTaskStatus.paused) {
      final next = canPromoteWaiting
          ? DownloadTaskStatus.queued
          : _scheduler.initialTaskStatus(allowCellular: allowCellular || merged.allowCellular);
      store.updateTaskStatus(
        merged.taskId, next,
        allowCellular: allowCellular ? true : null, clearError: true,
      );
      _scheduler.syncCollectionStatusesForTask(merged, next);
    } else if (targetCollectionId != null && !existingValid) {
      store.updateCollectionTrackStatus(targetCollectionId, trackKey, merged.status);
    }
  }

  void _emitAndPump() {
    _scheduler.emitNow();
    _scheduler.pump();
  }

  static String _normalizeQuality(String quality) {
    final normalized = quality.trim().toLowerCase();
    return normalized.isEmpty ? '128k' : normalized;
  }

  static String? _normalizeOptional(String? value) {
    if (value == null) return null;
    final trimmed = value.trim();
    return trimmed.isEmpty ? null : trimmed;
  }
}
