import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;
import 'package:dio/dio.dart';
import 'package:path/path.dart' as p;

import '../cache/audio_cache_proxy.dart';
import '../js_runtime/host_crypto.dart';
import '../models/music_models.dart';
import '../net/network_probe.dart';
import '../sources/source_racer.dart';
import '../storage/mobile_database.dart';
import 'download_models.dart';
import 'download_store.dart';

/// Resolved audio stream passed from an injected resolver (e.g. `TrackResolver`)
/// into [DownloadService].
class ResolvedDownloadAudio {
  const ResolvedDownloadAudio({
    required this.stream,
    required this.fileType,
    required this.actualQuality,
    this.contentLength,
    this.sourceId,
    this.cancelToken,
  });

  factory ResolvedDownloadAudio.fromValidated(
    ValidatedAudioStream validated, {
    required String actualQuality,
  }) {
    return ResolvedDownloadAudio(
      stream: validated.combinedStream(),
      fileType: validated.fileType,
      actualQuality: actualQuality,
      contentLength: validated.contentLength,
      sourceId: validated.sourceId,
      cancelToken: validated.cancelToken,
    );
  }

  final Stream<List<int>> stream;
  final String fileType;
  final String actualQuality;
  final int? contentLength;
  final String? sourceId;
  final CancelToken? cancelToken;
}

typedef DownloadAudioResolver = Future<ResolvedDownloadAudio?> Function(
  MusicTrack track,
  String requestedQuality,
  CancelToken cancelToken,
);

typedef DownloadLyricResolver = Future<
    ({String lyric, String? tlyric, String? rlyric})?> Function(
  MusicTrack track,
);

typedef DownloadCoverFetcher = Future<Uint8List?> Function(String url);

typedef DownloadCoverUrlResolver = Future<String?> Function(MusicTrack track);

/// Metadata describing a playlist/chart collection being downloaded offline.
class DownloadCollectionMeta {
  const DownloadCollectionMeta({
    required this.collectionId,
    required this.kind,
    required this.sourceListId,
    required this.name,
    this.sourcePlatform,
    this.author,
    this.description,
    this.coverUrl,
  });

  final String collectionId;

  /// `'user' | 'online' | 'chart'`
  final String kind;
  final String sourceListId;
  final String? sourcePlatform;
  final String name;
  final String? author;
  final String? description;
  final String? coverUrl;
}

/// Optional Android foreground-service notification bridge (implemented in Task 4).
abstract interface class DownloadForegroundNotifier {
  Future<void> startOrUpdate({
    required int activeCount,
    required int completedCount,
    required int totalCount,
    required int percent,
    required String currentTitle,
  });

  Future<void> stop();

  void setPauseAllHandler(void Function() onPauseAll);
}

enum _CancelReason {
  paused,
  waitingWifi,
  canceled,
  lowDisk,
  disposed,
}

class _TaskCanceledException implements Exception {
  const _TaskCanceledException(this.reason);
  final _CancelReason reason;

  @override
  String toString() => 'Download task canceled (${reason.name})';
}

class _DowngradeRejectedException implements Exception {
  const _DowngradeRejectedException(this.message);
  final String message;

  @override
  String toString() => message;
}

class _SingleDigestSink implements Sink<crypto.Digest> {
  crypto.Digest? value;

  @override
  void add(crypto.Digest data) {
    value = data;
  }

  @override
  void close() {}
}

/// 2-slot concurrent offline download scheduler with:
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
  })  : _wifiOnlyEnabled = db.getSetting(wifiOnlySettingKey) == 'true',
        _snapshot = store.getOverview();

  static const int defaultMaxConcurrent = 3;
  static const int defaultMaxRetries = 3;
  static const Duration defaultRetryDelay = Duration(seconds: 2);
  static const Duration defaultMaxRetryDelay = Duration(seconds: 60);
  static const String wifiOnlySettingKey = 'download_wifi_only';
  static const int defaultMinFreeDiskBytes = 200 * 1024 * 1024;
  static const String kPlaceholderAudioSha256 =
      '02abc227f1cce24fc02e38b26404442b124f9c8d96dd9c9a85f204c670d40b52';
  static const int _fallbackFreeDiskBytes = 10 * 1024 * 1024 * 1024;
  static const Set<String> _ignoredPlaylistIds = {'default', 'last_played'};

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

  final StreamController<DownloadOverviewSnapshot> _controller =
      StreamController<DownloadOverviewSnapshot>.broadcast();
  final Map<String, CancelToken> _activeTokens = {};
  final Map<String, CancelToken> _activeAudioTokens = {};
  final Map<String, _CancelReason> _cancelReasons = {};
  final Map<CancelToken, Completer<void>> _activePartCleanups = {};
  final Map<String, Timer> _retryTimers = {};
  final Set<String> _retryDelayedTaskIds = {};

  StreamSubscription<NetworkProbeSnapshot>? _networkSub;
  Timer? _throttleTimer;
  Timer? _foregroundTimer;
  DownloadOverviewSnapshot _snapshot;
  bool _wifiOnlyEnabled;
  bool _initialized = false;
  bool _disposed = false;
  bool _isPumping = false;
  bool _pumpRequested = false;
  bool _foregroundRunning = false;
  bool _backfillingCovers = false;
  String? _queuedBackfillCollectionId;
  bool _queuedBackfillForce = false;
  final Set<String> _coverBackfillAttemptedKeys = {};
  int _batchCompletedCount = 0;
  int _seq = 0;

  Stream<DownloadOverviewSnapshot> get stream => _controller.stream;
  DownloadOverviewSnapshot get snapshot => _snapshot;
  bool get wifiOnlyEnabled => _wifiOnlyEnabled;

  Future<void> init() async {
    if (_initialized || _disposed) return;
    _initialized = true;
    _wifiOnlyEnabled = db.getSetting(wifiOnlySettingKey) == 'true';

    _ensureDirectories();
    _cleanupPartFiles(store.audioDir);
    _cleanupPartFiles(store.coversDir);

    store.resetInterruptedTasks(
      wifiOnly: _wifiOnlyEnabled,
      hasWifi: _isWifiAllowedNow(),
    );
    for (final task in store.listTasks()) {
      if (task.status == DownloadTaskStatus.queued ||
          task.status == DownloadTaskStatus.waitingWifi) {
        _syncCollectionStatusesForTask(task, task.status);
      }
    }

    _networkSub = networkProbe?.stream.listen(_onNetworkSnapshot);
    foregroundNotifier?.setPauseAllHandler(() {
      unawaited(pauseTask('all'));
    });

    _emitNow();
    _pump();
    unawaited(backfillMissingCovers());
  }

  /// Best-effort background backfill for already-downloaded tracks, pending
  /// collection tracks, and collections whose cover URL or local cover file
  /// was missing or broken (e.g. Kugou/Kuwo tracks that omit `picUrl` in
  /// playlist/chart responses or carry expired URLs).
  Future<int> backfillMissingCovers({
    String? prioritizeCollectionId,
    int maxPerRun = 300,
    bool force = false,
  }) async {
    if (_disposed) return 0;
    if (_fetchCoverBytes == null && _resolveCoverUrl == null) return 0;
    final probe = networkProbe;
    if (probe != null && probe.snapshot.transport == NetworkTransport.offline) {
      return 0;
    }
    if (_backfillingCovers) {
      if (prioritizeCollectionId != null) {
        _queuedBackfillCollectionId = prioritizeCollectionId;
      }
      if (force) {
        _queuedBackfillForce = true;
      }
      return 0;
    }

    _backfillingCovers = true;
    var updated = 0;
    try {
      if (force) {
        if (prioritizeCollectionId != null) {
          final colTracks = store.getCollectionTracks(prioritizeCollectionId);
          for (final ct in colTracks) {
            _coverBackfillAttemptedKeys.remove(ct.trackKey);
          }
        } else {
          _coverBackfillAttemptedKeys.clear();
        }
      }

      // 1. Prioritize downloaded tracks belonging to the requested collection
      final prioritizedKeys = <String>{};
      final prioritizedDownloaded = <DownloadedTrackRecord>[];
      if (prioritizeCollectionId != null) {
        for (final ct in store.getCollectionTracks(prioritizeCollectionId)) {
          final dt = ct.downloadedTrack;
          if (dt != null && prioritizedKeys.add(dt.trackKey)) {
            final hasLocal = dt.coverFileKey != null &&
                dt.coverFileKey!.isNotEmpty &&
                _coverFileExists(dt.coverFileKey!);
            if (!hasLocal && !_coverBackfillAttemptedKeys.contains(dt.trackKey)) {
              prioritizedDownloaded.add(dt);
            }
          }
        }
      }

      final remainingDownloaded = store
          .listAllDownloadedTracks()
          .where((rec) {
            if (prioritizedKeys.contains(rec.trackKey)) return false;
            if (_coverBackfillAttemptedKeys.contains(rec.trackKey)) return false;
            final hasLocal = rec.coverFileKey != null &&
                rec.coverFileKey!.isNotEmpty &&
                _coverFileExists(rec.coverFileKey!);
            return !hasLocal;
          });

      final candidates = <DownloadedTrackRecord>[
        ...prioritizedDownloaded,
        ...remainingDownloaded,
      ].take(maxPerRun).toList();

      const batchSize = 3;
      for (var i = 0; i < candidates.length && !_disposed; i += batchSize) {
        if (probe != null &&
            probe.snapshot.transport == NetworkTransport.offline) {
          break;
        }
        final batch = candidates.skip(i).take(batchSize).toList();
        final results = await Future.wait<bool>(
          batch.map((rec) async {
            if (_disposed) return false;
            final track = rec.toMusicTrack();
            final resolved = await _resolveAndPersistCover(
              track,
              existingCoverUrl: rec.coverUrl,
            );
            final resolvedUrl = resolved.coverUrl;
            final persistedKey = resolved.fileKey;

            if (_disposed) {
              if (resolved.newlyCreated) {
                _deleteUnreferencedCoverBestEffort(persistedKey);
              }
              return false;
            }
            if (persistedKey == null) {
              _coverBackfillAttemptedKeys.add(rec.trackKey);
            }
            if (resolvedUrl == null && persistedKey == null) return false;

            final current = store.getDownloadedTrack(rec.trackKey);
            if (current == null) {
              if (resolved.newlyCreated) {
                _deleteUnreferencedCoverBestEffort(persistedKey);
              }
              return false;
            }

            final currentHasLocal = current.coverFileKey != null &&
                current.coverFileKey!.isNotEmpty &&
                _coverFileExists(current.coverFileKey!);
            if (currentHasLocal &&
                current.coverUrl != null &&
                current.coverUrl!.isNotEmpty) {
              if (resolved.newlyCreated &&
                  persistedKey != current.coverFileKey) {
                _deleteUnreferencedCoverBestEffort(persistedKey);
              }
              return false;
            }

            final currentPicValid = _normalizeCoverUrl(track.picUrl) != null;
            final nextTrackJson =
                resolvedUrl != null && (!currentPicValid || track.picUrl != resolvedUrl)
                    ? jsonEncode(track.copyWith(picUrl: resolvedUrl).toJson())
                    : null;
            if (persistedKey == null &&
                current.coverUrl == resolvedUrl &&
                nextTrackJson == null) {
              return false;
            }

            store.updateTrackCover(
              rec.trackKey,
              coverFileKey: persistedKey,
              coverUrl: resolvedUrl,
              trackJson: nextTrackJson,
            );
            return true;
          }),
        );
        final batchUpdated = results.where((ok) => ok).length;
        if (batchUpdated > 0) {
          updated += batchUpdated;
          _emitNow();
        }
      }

      // 2. Backfill pending/failed/paused collection tracks (not yet in downloaded_tracks)
      if (!_disposed && _resolveCoverUrl != null) {
        final collections = store.getOverview().collections;
        final orderedCols = <DownloadCollectionRecord>[
          if (prioritizeCollectionId != null)
            ...collections.where((c) => c.collectionId == prioritizeCollectionId),
          ...collections.where((c) => c.collectionId != prioritizeCollectionId),
        ];
        final pendingTargets =
            <({String collectionId, DownloadCollectionTrackRecord row})>[];
        for (final col in orderedCols) {
          for (final ct in store.getCollectionTracks(col.collectionId)) {
            if (ct.downloadedTrack != null) continue;
            if (_coverBackfillAttemptedKeys.contains('col:${ct.trackKey}')) {
              continue;
            }
            if (_normalizeCoverUrl(ct.toMusicTrack().picUrl) != null) continue;
            pendingTargets.add((collectionId: col.collectionId, row: ct));
          }
        }

        final cappedPending = pendingTargets.take(maxPerRun).toList();
        for (var i = 0; i < cappedPending.length && !_disposed; i += batchSize) {
          if (probe != null &&
              probe.snapshot.transport == NetworkTransport.offline) {
            break;
          }
          final batch = cappedPending.skip(i).take(batchSize).toList();
          final results = await Future.wait<bool>(
            batch.map((item) async {
              if (_disposed) return false;
              final track = item.row.toMusicTrack();
              final resolvedUrl = await _resolveEffectiveCoverUrl(track);
              if (_disposed) return false;
              if (resolvedUrl == null) {
                _coverBackfillAttemptedKeys.add('col:${item.row.trackKey}');
                return false;
              }
              final nextJson = jsonEncode(
                track.copyWith(picUrl: resolvedUrl).toJson(),
              );
              store.updateCollectionTrackJson(
                item.collectionId,
                item.row.trackKey,
                nextJson,
              );
              return true;
            }),
          );
          final batchUpdated = results.where((ok) => ok).length;
          if (batchUpdated > 0) {
            updated += batchUpdated;
            _emitNow();
          }
        }
      }

      // 3. Backfill collection covers (e.g. user playlists created without coverUrl)
      if (!_disposed) {
        var colUpdated = false;
        for (final col in store.getOverview().collections) {
          if (_disposed) break;
          final hasLocalCol = col.coverFileKey != null &&
              col.coverFileKey!.isNotEmpty &&
              _coverFileExists(col.coverFileKey!);
          if (hasLocalCol) continue;

          String? colCoverUrl = _normalizeCoverUrl(col.coverUrl);
          String? colCoverKey;
          if (colCoverUrl != null) {
            colCoverKey = await _fetchAndPersistCover(colCoverUrl);
          }
          if (colCoverKey == null) {
            final colTracks = store.getCollectionTracks(col.collectionId);
            for (final ct in colTracks) {
              final dt = ct.downloadedTrack;
              if (dt != null &&
                  dt.coverFileKey != null &&
                  dt.coverFileKey!.isNotEmpty &&
                  _coverFileExists(dt.coverFileKey!)) {
                colCoverKey = dt.coverFileKey;
                colCoverUrl ??= _normalizeCoverUrl(dt.coverUrl);
                break;
              }
              colCoverUrl ??= _normalizeCoverUrl(dt?.coverUrl) ??
                  _normalizeCoverUrl(ct.toMusicTrack().picUrl);
            }
          }
          if (_disposed) break;
          if (colCoverKey != null ||
              (colCoverUrl != null && colCoverUrl != col.coverUrl)) {
            if (store.getCollection(col.collectionId) != null) {
              store.updateCollectionMeta(
                col.collectionId,
                coverFileKey: colCoverKey,
                coverUrl: colCoverUrl,
              );
              colUpdated = true;
              updated++;
            }
          }
        }
        if (colUpdated && !_disposed) {
          _emitNow();
        }
      }
    } finally {
      _backfillingCovers = false;
    }

    if (!_disposed &&
        (_queuedBackfillCollectionId != null || _queuedBackfillForce)) {
      final nextColId = _queuedBackfillCollectionId;
      final nextForce = _queuedBackfillForce;
      _queuedBackfillCollectionId = null;
      _queuedBackfillForce = false;
      updated += await backfillMissingCovers(
        prioritizeCollectionId: nextColId,
        maxPerRun: maxPerRun,
        force: nextForce,
      );
    }
    return updated;
  }

  Future<void> dispose() async {
    if (_disposed) return;
    _disposed = true;
    await _networkSub?.cancel();
    _networkSub = null;
    _throttleTimer?.cancel();
    _throttleTimer = null;
    _foregroundTimer?.cancel();
    _foregroundTimer = null;
    for (final timer in _retryTimers.values) {
      timer.cancel();
    }
    _retryTimers.clear();
    _retryDelayedTaskIds.clear();

    final cleanups = <Future<void>>[];
    for (final taskId in List<String>.from(_activeTokens.keys)) {
      final cleanup = _cancelActiveTask(taskId, _CancelReason.disposed);
      if (cleanup != null) cleanups.add(cleanup);
    }
    await _awaitCleanups(cleanups);

    if (_foregroundRunning) {
      _foregroundRunning = false;
      try {
        await foregroundNotifier?.stop();
      } catch (_) {}
    }

    if (!_controller.isClosed) {
      await _controller.close();
    }
  }

  // ---- Public API: Settings ----

  void setWifiOnly(bool enabled) {
    if (_disposed) return;
    _wifiOnlyEnabled = enabled;
    db.setSetting(wifiOnlySettingKey, enabled ? 'true' : 'false');

    if (enabled && !_isWifiAllowedNow()) {
      final cleanups = _pauseTasksWaitingForWifi();
      if (cleanups.isEmpty) {
        _emitNow();
      } else {
        unawaited(_emitAfterCleanups(cleanups));
      }
      return;
    } else if (!enabled) {
      _resumeWaitingWifiTasks();
    }
    _emitNow();
    _pump();
  }

  // ---- Public API: Enqueue & Upgrade ----

  Future<void> enqueueTracks(
    List<MusicTrack> tracks,
    String quality, {
    bool allowCellular = false,
  }) async {
    if (_disposed || tracks.isEmpty) return;
    final normalizedQuality = _normalizeQuality(quality);
    final now = DateTime.now().millisecondsSinceEpoch;

    for (final track in tracks) {
      _enqueueOrBindTrack(
        track: track,
        requestedQuality: normalizedQuality,
        targetSingle: true,
        targetCollectionId: null,
        allowCellular: allowCellular,
        now: now,
      );
    }

    _emitNow();
    _pump();
  }

  Future<void> enqueueCollection(
    DownloadCollectionMeta colMeta,
    List<MusicTrack> tracks,
    String quality, {
    bool autoSync = false,
    bool allowCellular = false,
  }) async {
    if (_disposed) return;
    if (colMeta.kind == 'user' &&
        _ignoredPlaylistIds.contains(colMeta.sourceListId)) {
      throw ArgumentError(
        'Collection download is not supported for playlist "${colMeta.sourceListId}"',
      );
    }

    final normalizedQuality = _normalizeQuality(quality);
    final now = DateTime.now().millisecondsSinceEpoch;
    final existingCol = store.getCollection(colMeta.collectionId);
    final colTracks = <DownloadCollectionTrackRecord>[];
    final seen = <String>{};

    for (var i = 0; i < tracks.length; i++) {
      final track = tracks[i];
      final trackKey = buildTrackKey(track);
      if (!seen.add(trackKey)) continue;

      final existingTrack = store.getDownloadedTrack(trackKey);
      final alreadySatisfied = existingTrack != null &&
          downloadQualityRank(existingTrack.actualQuality) >=
              downloadQualityRank(normalizedQuality) &&
          _audioFileExists(existingTrack.audioFileKey);
      final initialStatus = alreadySatisfied
          ? DownloadTaskStatus.completed
          : _initialTaskStatus(allowCellular: allowCellular);

      colTracks.add(
        DownloadCollectionTrackRecord(
          collectionId: colMeta.collectionId,
          trackKey: trackKey,
          position: colTracks.length,
          trackJson: jsonEncode(track.toJson()),
          status: initialStatus,
          addedAt: now,
        ),
      );
    }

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
        coverUrl: _normalizeOptional(colMeta.coverUrl),
        preferredQuality: normalizedQuality,
        autoSync: autoSync,
        totalCount: colTracks.length,
        createdAt: existingCol?.createdAt ?? now,
        updatedAt: now,
      ),
      colTracks,
    );

    final colCoverUrl = _normalizeOptional(colMeta.coverUrl);
    if (colCoverUrl != null &&
        (existingCol?.coverFileKey == null ||
            !_coverFileExists(existingCol!.coverFileKey!))) {
      unawaited(_fetchAndPersistCollectionCover(colMeta.collectionId, colCoverUrl));
    }

    for (final track in tracks) {
      _enqueueOrBindTrack(
        track: track,
        requestedQuality: normalizedQuality,
        targetSingle: false,
        targetCollectionId: colMeta.collectionId,
        allowCellular: allowCellular,
        now: now,
      );
    }

    _emitNow();
    _pump();
  }

  Future<void> upgradeCollectionQuality(
    String collectionId,
    String newQuality, {
    bool allowCellular = false,
  }) async {
    if (_disposed) return;
    final col = store.getCollection(collectionId);
    if (col == null) return;

    final normalizedQuality = _normalizeQuality(newQuality);
    store.updateCollectionMeta(collectionId, preferredQuality: normalizedQuality);

    final now = DateTime.now().millisecondsSinceEpoch;
    final colTracks = store.getCollectionTracks(collectionId);
    for (final ct in colTracks) {
      final track = ct.toMusicTrack();
      _enqueueOrBindTrack(
        track: track,
        requestedQuality: normalizedQuality,
        targetSingle: false,
        targetCollectionId: collectionId,
        allowCellular: allowCellular,
        now: now,
      );
    }

    _emitNow();
    _pump();
  }

  // ---- Public API: Task Controls ----

  Future<void> pauseTask(String taskIdOrAll) async {
    if (_disposed) return;
    final isAll = taskIdOrAll == 'all';
    final tasks = store.listTasks().where((t) {
      if (!t.status.isPending) return false;
      return isAll || t.taskId == taskIdOrAll;
    }).toList();

    final cleanups = <Future<void>>[];
    for (final task in tasks) {
      _cancelRetryTimer(task.taskId);
      final cleanup = _cancelActiveTask(task.taskId, _CancelReason.paused);
      if (cleanup != null) cleanups.add(cleanup);
      store.updateTaskStatus(
        task.taskId,
        DownloadTaskStatus.paused,
        clearError: true,
      );
      _syncCollectionStatusesForTask(task, DownloadTaskStatus.paused);
    }

    await _awaitCleanups(cleanups);
    _emitNow();
  }

  Future<void> resumeTask(
    String taskIdOrAll, {
    bool allowCellular = false,
  }) async {
    if (_disposed) return;
    final isAll = taskIdOrAll == 'all';
    final tasks = store.listTasks().where((t) {
      final resumable = t.status == DownloadTaskStatus.paused ||
          t.status == DownloadTaskStatus.waitingWifi;
      if (!resumable) return false;
      return isAll || t.taskId == taskIdOrAll;
    }).toList();

    for (final task in tasks) {
      final effectiveAllowCellular = allowCellular || task.allowCellular;
      final nextStatus = _shouldWaitForWifi(allowCellular: effectiveAllowCellular)
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        task.taskId,
        nextStatus,
        allowCellular: allowCellular ? true : null,
        clearError: true,
      );
      _syncCollectionStatusesForTask(task, nextStatus);
    }

    _emitNow();
    _pump();
  }

  Future<void> retryTask(String taskIdOrAll) async {
    if (_disposed) return;
    final isAll = taskIdOrAll == 'all';
    final tasks = store.listTasks().where((t) {
      final retryable = t.status == DownloadTaskStatus.failed;
      if (!retryable) return false;
      return isAll || t.taskId == taskIdOrAll;
    }).toList();

    for (final task in tasks) {
      final nextStatus = _shouldWaitForWifi(allowCellular: task.allowCellular)
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        task.taskId,
        nextStatus,
        retryCount: 0,
        clearError: true,
      );
      _syncCollectionStatusesForTask(task, nextStatus);
    }

    _emitNow();
    _pump();
  }

  Future<void> cancelTask(String taskIdOrAll) async {
    if (_disposed) return;
    final isAll = taskIdOrAll == 'all';
    final tasks = store.listTasks().where((t) {
      return isAll || t.taskId == taskIdOrAll;
    }).toList();

    final cleanups = <Future<void>>[];
    for (final task in tasks) {
      _cancelRetryTimer(task.taskId);
      final cleanup = _cancelActiveTask(task.taskId, _CancelReason.canceled);
      if (cleanup != null) cleanups.add(cleanup);
      store.deleteTask(task.taskId);
      _syncCollectionStatusesForTask(task, DownloadTaskStatus.paused);
    }

    await _awaitCleanups(cleanups);
    _emitNow();
  }

  // ---- Public API: Removal ----

  Future<int> removeSingleTracks(List<String> trackKeys) async {
    if (_disposed || trackKeys.isEmpty) return 0;
    final keySet = trackKeys.toSet();
    for (final task in store.listTasks()) {
      if (keySet.contains(task.trackKey) && task.targetCollections.isEmpty) {
        _cancelRetryTimer(task.taskId);
        _cancelActiveTask(task.taskId, _CancelReason.canceled);
      }
    }
    final removed = store.removeSingleTracks(trackKeys);
    _emitNow();
    return removed;
  }

  Future<int> removeCollection(String collectionId) async {
    if (_disposed) return 0;
    for (final task in store.listTasks()) {
      if (!task.targetSingle &&
          task.targetCollections.length == 1 &&
          task.targetCollections.first == collectionId) {
        _cancelRetryTimer(task.taskId);
        _cancelActiveTask(task.taskId, _CancelReason.canceled);
      }
    }
    final removed = store.removeCollection(collectionId);
    _emitNow();
    return removed;
  }

  /// Detaches a single track from a downloaded collection, canceling any
  /// pending task that only targeted that collection, and runs orphan file GC.
  Future<int> detachTrackFromCollection(
    String collectionId,
    String trackKey,
  ) async {
    if (_disposed) return 0;
    for (final task in store.listTasks()) {
      if (task.trackKey == trackKey &&
          !task.targetSingle &&
          task.targetCollections.length == 1 &&
          task.targetCollections.first == collectionId) {
        _cancelRetryTimer(task.taskId);
        _cancelActiveTask(task.taskId, _CancelReason.canceled);
      }
    }
    final removed = store.detachTrackFromCollection(collectionId, trackKey);
    _emitNow();
    return removed;
  }

  /// Retries all failed tracks belonging to [collectionId], re-enqueueing
  /// tracks whose task row no longer exists without altering collection size.
  Future<void> retryCollectionFailed(
    String collectionId, {
    String? onlyTrackKey,
  }) async {
    if (_disposed) return;
    final col = store.getCollection(collectionId);
    if (col == null) return;

    final colTracks = store.getCollectionTracks(collectionId);
    final failedRows = colTracks.where((ct) {
      if (ct.status != DownloadTaskStatus.failed) return false;
      return onlyTrackKey == null || ct.trackKey == onlyTrackKey;
    }).toList();
    if (failedRows.isEmpty) return;

    final existingTasksByKey = <String, DownloadTaskRecord>{
      for (final task in store.listTasks()) task.trackKey: task,
    };
    final now = DateTime.now().millisecondsSinceEpoch;

    for (final ct in failedRows) {
      final task = existingTasksByKey[ct.trackKey];
      if (task != null &&
          task.status == DownloadTaskStatus.failed &&
          task.targetCollections.contains(collectionId)) {
        final nextStatus = _shouldWaitForWifi(allowCellular: task.allowCellular)
            ? DownloadTaskStatus.waitingWifi
            : DownloadTaskStatus.queued;
        store.updateTaskStatus(
          task.taskId,
          nextStatus,
          retryCount: 0,
          clearError: true,
        );
        _syncCollectionStatusesForTask(task, nextStatus);
      } else {
        _enqueueOrBindTrack(
          track: ct.toMusicTrack(),
          requestedQuality: col.preferredQuality,
          targetSingle: false,
          targetCollectionId: collectionId,
          allowCellular: false,
          now: now,
        );
      }
    }

    _emitNow();
    _pump();
  }

  // ---- Public API: User Playlist Auto-Sync Hooks ----

  Future<void> onUserPlaylistTracksAdded(
    String listId,
    List<MusicTrack> tracks,
  ) async {
    if (_disposed || _ignoredPlaylistIds.contains(listId) || tracks.isEmpty) {
      return;
    }
    final colIds = store.findAutoSyncCollectionIdsByUserListId(listId);
    if (colIds.isEmpty) return;

    final now = DateTime.now().millisecondsSinceEpoch;
    for (final colId in colIds) {
      final col = store.getCollection(colId);
      if (col == null) continue;
      final existingTracks = store.getCollectionTracks(colId);
      final existingKeys = existingTracks.map((e) => e.trackKey).toSet();
      var nextPos = existingTracks.isEmpty
          ? 0
          : existingTracks.map((e) => e.position).reduce(math.max) + 1;

      final addedRows = <DownloadCollectionTrackRecord>[];
      for (final track in tracks) {
        final trackKey = buildTrackKey(track);
        if (!existingKeys.add(trackKey)) continue;

        final existingDownloaded = store.getDownloadedTrack(trackKey);
        final alreadySatisfied = existingDownloaded != null &&
            downloadQualityRank(existingDownloaded.actualQuality) >=
                downloadQualityRank(col.preferredQuality) &&
            _audioFileExists(existingDownloaded.audioFileKey);

        addedRows.add(
          DownloadCollectionTrackRecord(
            collectionId: colId,
            trackKey: trackKey,
            position: nextPos++,
            trackJson: jsonEncode(track.toJson()),
            status: alreadySatisfied
                ? DownloadTaskStatus.completed
                : _initialTaskStatus(allowCellular: false),
            addedAt: now,
          ),
        );
      }

      if (addedRows.isNotEmpty) {
        store.upsertCollection(
          DownloadCollectionRecord(
            collectionId: col.collectionId,
            kind: col.kind,
            sourceListId: col.sourceListId,
            sourcePlatform: col.sourcePlatform,
            name: col.name,
            author: col.author,
            description: col.description,
            coverFileKey: col.coverFileKey,
            coverUrl: col.coverUrl,
            preferredQuality: col.preferredQuality,
            autoSync: col.autoSync,
            totalCount: existingKeys.length,
            createdAt: col.createdAt,
            updatedAt: now,
          ),
          addedRows,
        );
      }

      for (final track in tracks) {
        _enqueueOrBindTrack(
          track: track,
          requestedQuality: col.preferredQuality,
          targetSingle: false,
          targetCollectionId: colId,
          allowCellular: false,
          now: now,
        );
      }
    }

    _emitNow();
    _pump();
  }

  Future<void> onUserPlaylistTracksRemoved(
    String listId,
    List<MusicTrack> tracks,
  ) async {
    if (_disposed || _ignoredPlaylistIds.contains(listId) || tracks.isEmpty) {
      return;
    }
    final colIds = store.findAutoSyncCollectionIdsByUserListId(listId);
    if (colIds.isEmpty) return;

    final trackKeys = tracks.map(buildTrackKey).toSet();
    for (final colId in colIds) {
      for (final task in store.listTasks()) {
        if (trackKeys.contains(task.trackKey) &&
            !task.targetSingle &&
            task.targetCollections.length == 1 &&
            task.targetCollections.first == colId) {
          _cancelRetryTimer(task.taskId);
          _cancelActiveTask(task.taskId, _CancelReason.canceled);
        }
      }
      for (final trackKey in trackKeys) {
        store.detachTrackFromCollection(colId, trackKey);
      }
    }

    _emitNow();
  }

  Future<void> onUserPlaylistRenamed(String listId, String name) async {
    if (_disposed || _ignoredPlaylistIds.contains(listId)) return;
    final trimmed = name.trim();
    if (trimmed.isEmpty) return;

    final colIds = <String>{
      ...store.findAutoSyncCollectionIdsByUserListId(listId),
      if (store.getCollection('user:$listId') != null) 'user:$listId',
    };
    for (final colId in colIds) {
      store.updateCollectionMeta(colId, name: trimmed);
    }
    if (colIds.isNotEmpty) {
      _emitNow();
    }
  }

  Future<void> onUserPlaylistDeleted(String listId) async {
    if (_disposed || _ignoredPlaylistIds.contains(listId)) return;
    final colIds = store.findAutoSyncCollectionIdsByUserListId(listId);
    if (colIds.isEmpty) return;
    for (final colId in colIds) {
      await removeCollection(colId);
    }
  }

  // ---- Internal Scheduling ----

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
        existing != null && _audioFileExists(existing.audioFileKey);

    if (existingValid &&
        downloadQualityRank(existing.actualQuality) >=
            downloadQualityRank(requestedQuality)) {
      if (targetSingle && !existing.isSingle) {
        store.upsertDownloadedTrack(
          existing.copyWith(
            isSingle: true,
            singleAddedAt: existing.singleAddedAt ?? now,
            updatedAt: now,
          ),
        );
      }
      if (targetCollectionId != null) {
        store.updateCollectionTrackStatus(
          targetCollectionId,
          trackKey,
          DownloadTaskStatus.completed,
        );
      }
      return;
    }

    final initialStatus = _initialTaskStatus(allowCellular: allowCellular);
    final candidateTask = DownloadTaskRecord(
      taskId: _nextId('dl'),
      trackKey: trackKey,
      musicId: track.musicId.trim().isNotEmpty ? track.musicId.trim() : track.id.trim(),
      source: track.source,
      name: track.name,
      singer: track.singer,
      trackJson: jsonEncode(track.toJson()),
      requestedQuality: requestedQuality,
      targetSingle: targetSingle,
      targetCollections:
          targetCollectionId == null ? const [] : <String>[targetCollectionId],
      status: initialStatus,
      allowCellular: allowCellular,
      createdAt: now,
      updatedAt: now,
    );
    store.upsertTask(candidateTask);

    final merged = _findTaskByTrackKey(trackKey);
    if (merged == null) return;

    if (merged.status == DownloadTaskStatus.waitingWifi &&
        (allowCellular || !_shouldWaitForWifi(allowCellular: merged.allowCellular))) {
      store.updateTaskStatus(
        merged.taskId,
        DownloadTaskStatus.queued,
        allowCellular: allowCellular ? true : null,
        clearError: true,
      );
      _syncCollectionStatusesForTask(merged, DownloadTaskStatus.queued);
    } else if (merged.status == DownloadTaskStatus.paused) {
      final nextStatus = _shouldWaitForWifi(
        allowCellular: allowCellular || merged.allowCellular,
      )
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        merged.taskId,
        nextStatus,
        allowCellular: allowCellular ? true : null,
        clearError: true,
      );
      _syncCollectionStatusesForTask(merged, nextStatus);
    } else if (targetCollectionId != null && !existingValid) {
      store.updateCollectionTrackStatus(
        targetCollectionId,
        trackKey,
        merged.status,
      );
    }
  }

  void _onNetworkSnapshot(NetworkProbeSnapshot snap) {
    if (_disposed) return;
    if (_wifiOnlyEnabled && !_isWifiAllowedForSnapshot(snap)) {
      final cleanups = _pauseTasksWaitingForWifi();
      if (cleanups.isEmpty) {
        _emitNow();
      } else {
        unawaited(_emitAfterCleanups(cleanups));
      }
      return;
    }
    if (_isWifiAllowedForSnapshot(snap)) {
      final resumed = _resumeWaitingWifiTasks();
      if (resumed > 0) {
        _emitNow();
        _pump();
      }
    }
  }

  List<Future<void>> _pauseTasksWaitingForWifi() {
    final cleanups = <Future<void>>[];
    for (final task in store.listTasks()) {
      if (task.allowCellular) continue;
      if (task.status == DownloadTaskStatus.queued ||
          task.status == DownloadTaskStatus.resolving ||
          task.status == DownloadTaskStatus.downloading) {
        _cancelRetryTimer(task.taskId);
        final cleanup = _cancelActiveTask(task.taskId, _CancelReason.waitingWifi);
        if (cleanup != null) cleanups.add(cleanup);
        store.updateTaskStatus(
          task.taskId,
          DownloadTaskStatus.waitingWifi,
          clearError: true,
        );
        _syncCollectionStatusesForTask(task, DownloadTaskStatus.waitingWifi);
      }
    }
    return cleanups;
  }

  int _resumeWaitingWifiTasks() {
    var count = 0;
    for (final task in store.listTasks()) {
      if (task.status != DownloadTaskStatus.waitingWifi) continue;
      store.updateTaskStatus(
        task.taskId,
        DownloadTaskStatus.queued,
        clearError: true,
      );
      _syncCollectionStatusesForTask(task, DownloadTaskStatus.queued);
      count++;
    }
    return count;
  }

  void _pauseAllForLowDisk() {
    const message = '存储空间不足（可用空间低于 200 MiB），已自动暂停下载';
    final cleanups = <Future<void>>[];
    for (final task in store.listTasks()) {
      if (task.status == DownloadTaskStatus.queued ||
          task.status == DownloadTaskStatus.resolving ||
          task.status == DownloadTaskStatus.downloading) {
        _cancelRetryTimer(task.taskId);
        final cleanup = _cancelActiveTask(task.taskId, _CancelReason.lowDisk);
        if (cleanup != null) cleanups.add(cleanup);
        store.updateTaskStatus(
          task.taskId,
          DownloadTaskStatus.paused,
          errorMessage: message,
        );
        _syncCollectionStatusesForTask(task, DownloadTaskStatus.paused);
      }
    }
    if (cleanups.isEmpty) {
      _emitNow();
    } else {
      unawaited(_emitAfterCleanups(cleanups));
    }
  }

  void _pump() {
    if (_disposed) return;
    if (_isPumping) {
      _pumpRequested = true;
      return;
    }
    _isPumping = true;
    unawaited(_pumpLoop());
  }

  Future<void> _pumpLoop() async {
    try {
      do {
        _pumpRequested = false;
        if (_disposed) return;
        if (_activeTokens.length >= maxConcurrent) return;

        if (_isForegroundBusy?.call() == true) {
          _scheduleForegroundRetry();
          return;
        }

        final candidates = store
            .listTasks()
            .where(
              (t) =>
                  t.status == DownloadTaskStatus.queued &&
                  !_activeTokens.containsKey(t.taskId) &&
                  !_retryDelayedTaskIds.contains(t.taskId),
            )
            .toList();
        if (candidates.isEmpty) return;

        final freeBytes = await _readFreeDiskBytes();
        if (_disposed) return;
        if (freeBytes < minFreeDiskBytes) {
          _pauseAllForLowDisk();
          return;
        }

        var launched = false;
        for (final task in candidates) {
          if (_disposed || _activeTokens.length >= maxConcurrent) break;
          if (_isForegroundBusy?.call() == true) {
            _scheduleForegroundRetry();
            break;
          }
          if (_shouldWaitForWifi(allowCellular: task.allowCellular)) {
            store.updateTaskStatus(
              task.taskId,
              DownloadTaskStatus.waitingWifi,
              clearError: true,
            );
            _syncCollectionStatusesForTask(task, DownloadTaskStatus.waitingWifi);
            launched = true;
            continue;
          }

          final token = CancelToken();
          _activeTokens[task.taskId] = token;
          _cancelReasons.remove(task.taskId);
          store.updateTaskStatus(
            task.taskId,
            DownloadTaskStatus.resolving,
            clearError: true,
          );
          _syncCollectionStatusesForTask(task, DownloadTaskStatus.resolving);
          launched = true;
          unawaited(_executeTask(task, token));
        }

        if (launched) {
          _emitNow();
        }
      } while (_pumpRequested && !_disposed);
    } finally {
      _isPumping = false;
    }
  }

  void _scheduleForegroundRetry() {
    if (_disposed || (_foregroundTimer?.isActive ?? false)) return;
    _foregroundTimer = Timer(foregroundYieldDelay, () {
      _foregroundTimer = null;
      _pump();
    });
  }

  Future<void> _executeTask(DownloadTaskRecord task, CancelToken token) async {
    File? partFile;
    try {
      final track = task.toMusicTrack();
      final existing = store.getDownloadedTrack(task.trackKey);
      final existingValid =
          existing != null && _audioFileExists(existing.audioFileKey);

      // 1. Existing downloaded file already satisfies requestedQuality.
      if (existingValid &&
          downloadQualityRank(existing.actualQuality) >=
              downloadQualityRank(task.requestedQuality)) {
        await _finalizeBindingOnly(
          task: task,
          existing: existing,
        );
        return;
      }

      // 2. Try zero-network adoption from AudioCacheProxy (exact or higher quality).
      final adopted = await _tryAdoptFromCacheProxy(
        track: track,
        task: task,
        existing: existingValid ? existing : null,
        token: token,
      );
      if (adopted != null) {
        partFile = adopted.partFile;
        await _commitDownloadedFile(
          task: task,
          track: track,
          existing: existingValid ? existing : null,
          partFile: adopted.partFile,
          audioFileKey: adopted.audioFileKey,
          audioExt: adopted.audioExt,
          audioSizeBytes: adopted.audioSizeBytes,
          actualQuality: adopted.actualQuality,
          token: token,
        );
        partFile = null;
        return;
      }

      _throwIfCanceled(task.taskId, token);

      // 3. Resolve audio stream via injected TrackResolver callback.
      final resolved = await _resolveAudioStream(
        track,
        task.requestedQuality,
        token,
      );
      if (resolved == null) {
        _throwIfCanceled(task.taskId, token);
        throw Exception('暂无可用音源下载 ${track.name}');
      }
      if (_isTaskCanceled(task.taskId, token)) {
        resolved.cancelToken?.cancel('task canceled');
        _throwIfCanceled(task.taskId, token);
      }
      if (resolved.cancelToken != null &&
          !identical(resolved.cancelToken, token)) {
        _activeAudioTokens[task.taskId] = resolved.cancelToken!;
      }

      final resolvedQuality = resolved.actualQuality.trim().toLowerCase();
      if (existingValid) {
        final existingRank = downloadQualityRank(existing.actualQuality);
        final resolvedRank = downloadQualityRank(resolvedQuality);
        if (resolvedRank < existingRank) {
          resolved.cancelToken?.cancel('downgrade rejected');
          throw _DowngradeRejectedException(
            '未找到高于当前音质(${existing.actualQuality})的音源',
          );
        }
        if (resolvedRank == existingRank) {
          resolved.cancelToken?.cancel('already satisfied');
          await _finalizeBindingOnly(task: task, existing: existing);
          return;
        }
      }

      // 4. Stream download into `.part` file with byte progress & integrity checks.
      _ensureDirectories();
      final ext = _sanitizeExt(resolved.fileType);
      final audioFileKey = _buildAudioFileKey(task.trackKey, resolvedQuality, ext);
      final finalFile = store.audioFileFor(audioFileKey);
      partFile = File('${finalFile.path}.part');

      store.updateTaskStatus(
        task.taskId,
        DownloadTaskStatus.downloading,
        clearError: true,
      );
      _syncCollectionStatusesForTask(task, DownloadTaskStatus.downloading);
      _emitNow();

      final sizeBytes = await _streamToValidatedPartFile(
        taskId: task.taskId,
        stream: resolved.stream,
        partFile: partFile,
        contentLength: resolved.contentLength,
        token: token,
      );

      _throwIfCanceled(task.taskId, token);

      await _commitDownloadedFile(
        task: task,
        track: track,
        existing: existingValid ? existing : null,
        partFile: partFile,
        audioFileKey: audioFileKey,
        audioExt: ext,
        audioSizeBytes: sizeBytes,
        actualQuality: resolvedQuality,
        token: token,
      );
      partFile = null;
    } on _TaskCanceledException {
      _deleteFileBestEffort(partFile);
    } on _DowngradeRejectedException catch (e) {
      _deleteFileBestEffort(partFile);
      _markTaskFailed(task, e.message);
    } catch (e) {
      _deleteFileBestEffort(partFile);
      final reason = _cancelReasons[task.taskId];
      if (reason != null || token.isCancelled || _disposed) {
        return;
      }
      if (!identical(_activeTokens[task.taskId], token)) {
        return;
      }
      _log('warn', '[download] task ${task.taskId} (${task.name}) failed: $e');
      _handleTaskFailure(task, e.toString());
    } finally {
      _activePartCleanups.remove(token);
      if (identical(_activeTokens[task.taskId], token)) {
        _activeTokens.remove(task.taskId);
        final audioToken = _activeAudioTokens.remove(task.taskId);
        if (audioToken != null && !audioToken.isCancelled) {
          audioToken.cancel('task finished');
        }
        _cancelReasons.remove(task.taskId);
      }
      if (!_disposed) {
        _emitNow();
        _pump();
      }
    }
  }

  Future<
      ({
        File partFile,
        String audioFileKey,
        String audioExt,
        int audioSizeBytes,
        String actualQuality,
      })?> _tryAdoptFromCacheProxy({
    required MusicTrack track,
    required DownloadTaskRecord task,
    required DownloadedTrackRecord? existing,
    required CancelToken token,
  }) async {
    final proxy = cacheProxy;
    if (proxy == null) return null;

    final reqRank = downloadQualityRank(task.requestedQuality);
    final candidateQualities = <String>[
      task.requestedQuality,
      for (final q in kDownloadableQualities)
        if (q != task.requestedQuality && downloadQualityRank(q) >= reqRank) q,
    ];

    for (final quality in candidateQualities) {
      if (existing != null &&
          downloadQualityRank(quality) <=
              downloadQualityRank(existing.actualQuality)) {
        continue;
      }
      final key = AudioCacheProxy.cacheKey(track.id, quality);
      final cachedFile = proxy.getCompleteFile(key);
      if (cachedFile == null) continue;

      _throwIfCanceled(task.taskId, token);
      _ensureDirectories();
      final ext = _sanitizeExt(p.extension(cachedFile.path).replaceFirst('.', ''));
      final audioFileKey = _buildAudioFileKey(task.trackKey, quality, ext);
      final partFile = File('${store.audioFileFor(audioFileKey).path}.part');

      try {
        final sizeBytes = await _streamToValidatedPartFile(
          taskId: task.taskId,
          stream: cachedFile.openRead(),
          partFile: partFile,
          contentLength: cachedFile.lengthSync(),
          token: token,
        );
        return (
          partFile: partFile,
          audioFileKey: audioFileKey,
          audioExt: ext,
          audioSizeBytes: sizeBytes,
          actualQuality: quality,
        );
      } on _TaskCanceledException {
        _deleteFileBestEffort(partFile);
        rethrow;
      } catch (e) {
        _deleteFileBestEffort(partFile);
        _log('warn', '[download] cache adoption failed for ${track.id} ($quality): $e');
      }
    }
    return null;
  }

  Future<int> _streamToValidatedPartFile({
    required String taskId,
    required Stream<List<int>> stream,
    required File partFile,
    required int? contentLength,
    required CancelToken token,
  }) async {
    IOSink? sink;
    StreamSubscription<List<int>>? sub;
    final digestSink = _SingleDigestSink();
    final hashInput = crypto.sha256.startChunkedConversion(digestSink);
    var writtenBytes = 0;
    var lastProgressEmitMs = 0;
    var closed = false;
    final completer = Completer<void>();

    void failOnce(Object error) {
      if (!completer.isCompleted) {
        completer.completeError(error);
      }
    }

    final cancelWatcher = token.whenCancel.then((_) {
      if (!completer.isCompleted) {
        final reason = _cancelReasons[taskId] ?? _CancelReason.canceled;
        failOnce(_TaskCanceledException(reason));
      }
    });
    cancelWatcher.ignore();

    final cleanupCompleter = Completer<void>();
    _activePartCleanups[token] = cleanupCompleter;

    try {
      sink = partFile.openWrite();
      sub = stream.listen(
        (chunk) {
          if (closed || token.isCancelled || _disposed) {
            final reason = _cancelReasons[taskId] ??
                (_disposed ? _CancelReason.disposed : _CancelReason.canceled);
            failOnce(_TaskCanceledException(reason));
            return;
          }
          if (chunk.isEmpty) return;
          sink!.add(chunk);
          hashInput.add(chunk);
          writtenBytes += chunk.length;

          final nowMs = DateTime.now().millisecondsSinceEpoch;
          if (lastProgressEmitMs == 0 ||
              nowMs - lastProgressEmitMs >= progressThrottle.inMilliseconds) {
            lastProgressEmitMs = nowMs;
            store.updateTaskProgress(
              taskId,
              progressBytes: writtenBytes,
              totalBytes: contentLength != null && contentLength > 0
                  ? contentLength
                  : null,
            );
            _emitThrottled();
          }
        },
        onError: (Object error, StackTrace stackTrace) {
          failOnce(error);
        },
        onDone: () {
          if (!completer.isCompleted) {
            completer.complete();
          }
        },
        cancelOnError: true,
      );

      await completer.future;
      closed = true;
      await sub.cancel();
      sub = null;

      await sink.flush();
      await sink.close();
      sink = null;
      hashInput.close();

      _throwIfCanceled(taskId, token);

      if (writtenBytes <= 0) {
        throw Exception('下载音频为空');
      }
      if (contentLength != null &&
          contentLength > 0 &&
          writtenBytes < contentLength) {
        throw Exception('下载音频不完整 ($writtenBytes/$contentLength)');
      }
      final shaHex = digestSink.value?.toString() ?? '';
      if (shaHex == kPlaceholderAudioSha256) {
        throw Exception('检测到无效占位音频，已拒绝保存');
      }

      store.updateTaskProgress(
        taskId,
        progressBytes: writtenBytes,
        totalBytes: contentLength != null && contentLength > 0
            ? contentLength
            : writtenBytes,
      );
      return writtenBytes;
    } catch (_) {
      closed = true;
      try {
        await sub?.cancel();
      } catch (_) {}
      try {
        await sink?.close();
      } catch (_) {}
      try {
        hashInput.close();
      } catch (_) {}
      _deleteFileBestEffort(partFile);
      rethrow;
    } finally {
      if (identical(_activePartCleanups[token], cleanupCompleter)) {
        _activePartCleanups.remove(token);
      }
      if (!cleanupCompleter.isCompleted) {
        cleanupCompleter.complete();
      }
    }
  }

  Future<void> _commitDownloadedFile({
    required DownloadTaskRecord task,
    required MusicTrack track,
    required DownloadedTrackRecord? existing,
    required File partFile,
    required String audioFileKey,
    required String audioExt,
    required int audioSizeBytes,
    required String actualQuality,
    required CancelToken token,
  }) async {
    final initialLatestTask = _findTaskByTrackKey(task.trackKey);
    if (initialLatestTask == null ||
        initialLatestTask.taskId != task.taskId ||
        _isTaskCanceled(task.taskId, token)) {
      _deleteFileBestEffort(partFile);
      return;
    }

    String? coverFileKey = existing?.coverFileKey;
    String? newlyCreatedCoverFileKey;
    String? coverUrl = _normalizeCoverUrl(track.picUrl) ??
        _normalizeCoverUrl(existing?.coverUrl);
    if (coverFileKey == null || !_coverFileExists(coverFileKey)) {
      final resolved = await _resolveAndPersistCover(
        track,
        existingCoverUrl: existing?.coverUrl,
      );
      coverUrl = resolved.coverUrl ?? coverUrl;
      if (resolved.fileKey != null) {
        coverFileKey = resolved.fileKey;
        if (resolved.newlyCreated) {
          newlyCreatedCoverFileKey = resolved.fileKey;
        }
      }
    }

    final midLatestTask = _findTaskByTrackKey(task.trackKey);
    if (midLatestTask == null ||
        midLatestTask.taskId != task.taskId ||
        _isTaskCanceled(task.taskId, token)) {
      _deleteFileBestEffort(partFile);
      _deleteUnreferencedCoverBestEffort(newlyCreatedCoverFileKey);
      return;
    }

    var hasLyric = existing?.hasLyric ?? false;
    var newlyCreatedLyric = false;
    if (!hasLyric) {
      final lyricResult = await _fetchAndPersistLyricWithStatus(track);
      hasLyric = lyricResult.hasLyric;
      newlyCreatedLyric = lyricResult.newlyCreated;
    }

    final latestTask = _findTaskByTrackKey(task.trackKey);
    if (latestTask == null ||
        latestTask.taskId != task.taskId ||
        _isTaskCanceled(task.taskId, token)) {
      _deleteFileBestEffort(partFile);
      _deleteUnreferencedCoverBestEffort(newlyCreatedCoverFileKey);
      if (newlyCreatedLyric) {
        try {
          db.deleteDownloadedLyric(track.id);
        } catch (_) {}
      }
      return;
    }

    final latestExisting = store.getDownloadedTrack(task.trackKey);
    final latestExistingValid =
        latestExisting != null && _audioFileExists(latestExisting.audioFileKey);
    final now = DateTime.now().millisecondsSinceEpoch;
    if (latestExistingValid &&
        downloadQualityRank(latestExisting.actualQuality) >
            downloadQualityRank(actualQuality)) {
      _deleteFileBestEffort(partFile);
      if (latestTask.targetSingle && !latestExisting.isSingle) {
        store.upsertDownloadedTrack(
          latestExisting.copyWith(
            isSingle: true,
            singleAddedAt: latestExisting.singleAddedAt ?? now,
            updatedAt: now,
          ),
        );
      }
      for (final colId in latestTask.targetCollections) {
        store.updateCollectionTrackStatus(
          colId,
          task.trackKey,
          DownloadTaskStatus.completed,
        );
      }
      final needsHigherUpgrade =
          downloadQualityRank(latestTask.requestedQuality) >
                  downloadQualityRank(task.requestedQuality) &&
              downloadQualityRank(latestTask.requestedQuality) >
                  downloadQualityRank(latestExisting.actualQuality);
      if (needsHigherUpgrade) {
        final nextStatus = _shouldWaitForWifi(
          allowCellular: latestTask.allowCellular,
        )
            ? DownloadTaskStatus.waitingWifi
            : DownloadTaskStatus.queued;
        store.updateTaskStatus(
          latestTask.taskId,
          nextStatus,
          retryCount: 0,
          clearError: true,
        );
      } else {
        store.deleteTask(task.taskId);
      }
      _batchCompletedCount++;
      return;
    }

    final finalFile = store.audioFileFor(audioFileKey);
    if (finalFile.existsSync()) {
      finalFile.deleteSync();
    }
    partFile.renameSync(finalFile.path);

    final mergedSingle = latestTask.targetSingle;
    final mergedCollections = latestTask.targetCollections;
    final isSingle = mergedSingle || (latestExisting?.isSingle ?? false);
    final mergedCoverFileKey =
        _normalizeOptional(coverFileKey) ?? latestExisting?.coverFileKey;
    final mergedCoverUrl = coverUrl ?? latestExisting?.coverUrl;
    final mergedHasLyric = hasLyric || (latestExisting?.hasLyric ?? false);
    final trackForJson =
        (track.picUrl == null || track.picUrl!.trim().isEmpty) &&
                mergedCoverUrl != null
            ? track.copyWith(picUrl: mergedCoverUrl)
            : track;

    store.upsertDownloadedTrack(
      DownloadedTrackRecord(
        trackKey: task.trackKey,
        musicId: task.musicId,
        source: task.source,
        name: task.name,
        singer: task.singer,
        albumName:
            track.albumName.isNotEmpty ? track.albumName : latestExisting?.albumName,
        interval: track.interval ?? latestExisting?.interval,
        trackJson: jsonEncode(trackForJson.toJson()),
        isSingle: isSingle,
        requestedQuality: task.requestedQuality,
        actualQuality: actualQuality,
        audioFileKey: audioFileKey,
        audioExt: audioExt,
        audioSizeBytes: audioSizeBytes,
        coverFileKey: mergedCoverFileKey,
        coverUrl: mergedCoverUrl,
        hasLyric: mergedHasLyric,
        singleAddedAt: mergedSingle
            ? (latestExisting?.singleAddedAt ?? now)
            : latestExisting?.singleAddedAt,
        downloadedAt: latestExisting?.downloadedAt ?? now,
        updatedAt: now,
      ),
    );

    for (final colId in mergedCollections) {
      store.updateCollectionTrackStatus(
        colId,
        task.trackKey,
        DownloadTaskStatus.completed,
      );
      if (mergedCoverFileKey != null || mergedCoverUrl != null) {
        final col = store.getCollection(colId);
        if (col != null &&
            (col.coverFileKey == null ||
                col.coverFileKey!.isEmpty ||
                !_coverFileExists(col.coverFileKey!))) {
          store.updateCollectionMeta(
            colId,
            coverFileKey: mergedCoverFileKey,
            coverUrl: col.coverUrl ?? mergedCoverUrl,
          );
        }
      }
    }

    final needsHigherUpgrade =
        downloadQualityRank(latestTask.requestedQuality) >
                downloadQualityRank(task.requestedQuality) &&
            downloadQualityRank(latestTask.requestedQuality) >
                downloadQualityRank(actualQuality);

    if (needsHigherUpgrade) {
      final nextStatus = _shouldWaitForWifi(
        allowCellular: latestTask.allowCellular,
      )
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        latestTask.taskId,
        nextStatus,
        retryCount: 0,
        clearError: true,
      );
    } else {
      store.deleteTask(task.taskId);
    }
    _batchCompletedCount++;
  }

  Future<void> _finalizeBindingOnly({
    required DownloadTaskRecord task,
    required DownloadedTrackRecord existing,
  }) async {
    final latestTask = _findTaskByTrackKey(task.trackKey);
    if (_disposed || latestTask == null || latestTask.taskId != task.taskId) {
      return;
    }
    final latestExisting = store.getDownloadedTrack(task.trackKey);
    if (latestExisting == null || !_audioFileExists(latestExisting.audioFileKey)) {
      final nextStatus = _shouldWaitForWifi(
        allowCellular: latestTask.allowCellular,
      )
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        latestTask.taskId,
        nextStatus,
        retryCount: 0,
        clearError: true,
      );
      return;
    }
    final mergedSingle = latestTask.targetSingle;
    final mergedCollections = latestTask.targetCollections;
    final now = DateTime.now().millisecondsSinceEpoch;

    if (mergedSingle && !latestExisting.isSingle) {
      store.upsertDownloadedTrack(
        latestExisting.copyWith(
          isSingle: true,
          singleAddedAt: latestExisting.singleAddedAt ?? now,
          updatedAt: now,
        ),
      );
    }
    for (final colId in mergedCollections) {
      store.updateCollectionTrackStatus(
        colId,
        task.trackKey,
        DownloadTaskStatus.completed,
      );
    }

    final needsHigherUpgrade =
        downloadQualityRank(latestTask.requestedQuality) >
                downloadQualityRank(task.requestedQuality) &&
            downloadQualityRank(latestTask.requestedQuality) >
                downloadQualityRank(latestExisting.actualQuality);
    if (needsHigherUpgrade) {
      final nextStatus = _shouldWaitForWifi(
        allowCellular: latestTask.allowCellular,
      )
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        latestTask.taskId,
        nextStatus,
        retryCount: 0,
        clearError: true,
      );
    } else {
      store.deleteTask(task.taskId);
    }
    _batchCompletedCount++;
  }

  /// Computes exponential backoff delay for a 1-indexed [retryAttempt]:
  /// `retryDelay * 2^(retryAttempt - 1)`, capped at [defaultMaxRetryDelay] (or
  /// [retryDelay] if larger). With default `2s` base: `2s -> 4s -> 8s`.
  Duration computeRetryDelay(int retryAttempt) {
    if (retryDelay <= Duration.zero || retryAttempt <= 0) {
      return Duration.zero;
    }
    final shift = math.min(retryAttempt - 1, 10);
    final scaledUs = retryDelay.inMicroseconds * (1 << shift);
    final capUs = math.max(
      retryDelay.inMicroseconds,
      defaultMaxRetryDelay.inMicroseconds,
    );
    return Duration(microseconds: math.min(scaledUs, capUs));
  }

  void _handleTaskFailure(DownloadTaskRecord task, String rawError) {
    final current = _findTaskByTrackKey(task.trackKey);
    if (current == null || current.taskId != task.taskId) return;

    if (current.retryCount < maxRetries) {
      final nextRetry = current.retryCount + 1;
      final delay = computeRetryDelay(nextRetry);
      store.updateTaskStatus(
        task.taskId,
        DownloadTaskStatus.queued,
        retryCount: nextRetry,
        errorMessage: rawError,
      );
      _syncCollectionStatusesForTask(current, DownloadTaskStatus.queued);

      if (delay > Duration.zero) {
        _log(
          'info',
          '[download] task ${task.taskId} (${task.name}) retry $nextRetry/$maxRetries scheduled in ${delay.inMilliseconds}ms',
        );
        _retryDelayedTaskIds.add(task.taskId);
        _retryTimers[task.taskId] = Timer(delay, () {
          _retryTimers.remove(task.taskId);
          _retryDelayedTaskIds.remove(task.taskId);
          _pump();
        });
      }
      return;
    }

    _markTaskFailed(current, rawError);
  }

  void _markTaskFailed(DownloadTaskRecord task, String errorMessage) {
    store.updateTaskStatus(
      task.taskId,
      DownloadTaskStatus.failed,
      errorMessage: errorMessage,
    );
    _syncCollectionStatusesForTask(task, DownloadTaskStatus.failed);
  }

  static String? _normalizeCoverUrl(String? raw) {
    final trimmed = _normalizeOptional(raw);
    if (trimmed == null) return null;
    final lower = trimmed.toLowerCase();
    if (lower == 'no_pic' ||
        lower.contains('/undefined/') ||
        lower.endsWith('/undefined') ||
        lower.contains('/null/')) {
      return null;
    }
    var out = trimmed;
    if (out.contains('{size}')) {
      out = out.replaceAll('{size}', '400');
    }
    if (out.startsWith('//')) {
      out = 'https:$out';
    }
    if (!out.startsWith('http://') && !out.startsWith('https://')) {
      return null;
    }
    return out;
  }

  Future<String?> _resolveEffectiveCoverUrl(
    MusicTrack track, {
    String? existingCoverUrl,
    bool ignoreDirect = false,
  }) async {
    if (!ignoreDirect) {
      final direct = _normalizeCoverUrl(track.picUrl) ??
          _normalizeCoverUrl(existingCoverUrl);
      if (direct != null) return direct;
    }
    final resolver = _resolveCoverUrl;
    if (resolver == null || _disposed) return null;
    try {
      final queryTrack = ignoreDirect ? track.copyWith(picUrl: '') : track;
      final resolved = await resolver(queryTrack);
      return _normalizeCoverUrl(resolved);
    } catch (_) {
      return null;
    }
  }

  Future<({String? coverUrl, String? fileKey, bool newlyCreated})>
      _resolveAndPersistCover(
    MusicTrack track, {
    String? existingCoverUrl,
  }) async {
    final directUrl = _normalizeCoverUrl(track.picUrl) ??
        _normalizeCoverUrl(existingCoverUrl);
    if (directUrl != null) {
      final fetched = await _fetchAndPersistCoverWithStatus(directUrl);
      if (fetched != null) {
        return (
          coverUrl: directUrl,
          fileKey: fetched.fileKey,
          newlyCreated: fetched.newlyCreated,
        );
      }
      if (_disposed) {
        return (coverUrl: null, fileKey: null, newlyCreated: false);
      }
      // Direct URL failed to download (e.g. expired/404/HTML): try fresh resolution.
      final freshUrl = await _resolveEffectiveCoverUrl(
        track,
        ignoreDirect: true,
      );
      if (freshUrl != null && freshUrl != directUrl && !_disposed) {
        final freshFetched = await _fetchAndPersistCoverWithStatus(freshUrl);
        return (
          coverUrl: freshUrl,
          fileKey: freshFetched?.fileKey,
          newlyCreated: freshFetched?.newlyCreated ?? false,
        );
      }
      return (coverUrl: directUrl, fileKey: null, newlyCreated: false);
    }

    final resolvedUrl = await _resolveEffectiveCoverUrl(
      track,
      ignoreDirect: true,
    );
    if (resolvedUrl == null || _disposed) {
      return (coverUrl: null, fileKey: null, newlyCreated: false);
    }
    final fetched = await _fetchAndPersistCoverWithStatus(resolvedUrl);
    return (
      coverUrl: resolvedUrl,
      fileKey: fetched?.fileKey,
      newlyCreated: fetched?.newlyCreated ?? false,
    );
  }

  Future<String?> _fetchAndPersistCover(String url) async {
    final result = await _fetchAndPersistCoverWithStatus(url);
    return result?.fileKey;
  }

  Future<({String fileKey, bool newlyCreated})?> _fetchAndPersistCoverWithStatus(
    String url,
  ) async {
    final fetcher = _fetchCoverBytes;
    if (fetcher == null || _disposed) return null;
    try {
      final bytes = await fetcher(url);
      if (bytes == null || bytes.isEmpty || _disposed) return null;
      _ensureDirectories();
      final ext = _detectImageExt(bytes);
      final fileKey = '${HostCrypto.sha256(url).substring(0, 24)}.$ext';
      final finalFile = store.coverFileFor(fileKey);
      if (finalFile.existsSync() && finalFile.lengthSync() > 0) {
        return (fileKey: fileKey, newlyCreated: false);
      }
      final partFile = File('${finalFile.path}.part');
      try {
        partFile.writeAsBytesSync(bytes, flush: true);
        if (finalFile.existsSync()) finalFile.deleteSync();
        partFile.renameSync(finalFile.path);
        return (fileKey: fileKey, newlyCreated: true);
      } catch (_) {
        _deleteFileBestEffort(partFile);
        return null;
      }
    } catch (_) {
      return null;
    }
  }

  void _deleteUnreferencedCoverBestEffort(String? coverFileKey) {
    if (coverFileKey == null || coverFileKey.isEmpty) return;
    try {
      if (!store.isCoverKeyReferenced(coverFileKey)) {
        _deleteFileBestEffort(store.coverFileFor(coverFileKey));
      }
    } catch (_) {}
  }

  Future<void> _fetchAndPersistCollectionCover(
    String collectionId,
    String coverUrl,
  ) async {
    final key = await _fetchAndPersistCover(coverUrl);
    if (key == null || _disposed) return;
    if (store.getCollection(collectionId) == null) return;
    store.updateCollectionMeta(collectionId, coverFileKey: key);
    _emitNow();
  }

  Future<({bool hasLyric, bool newlyCreated})> _fetchAndPersistLyricWithStatus(
    MusicTrack track,
  ) async {
    if (db.getDownloadedLyric(track.id) != null) {
      return (hasLyric: true, newlyCreated: false);
    }
    final resolver = _resolveLyric;
    if (resolver == null || _disposed) {
      return (hasLyric: false, newlyCreated: false);
    }
    try {
      final result = await resolver(track);
      if (result == null || result.lyric.trim().isEmpty || _disposed) {
        return (hasLyric: false, newlyCreated: false);
      }
      db.saveDownloadedLyric(
        track.id,
        name: track.name,
        singer: track.singer,
        interval: track.interval,
        lyric: result.lyric,
        tlyric: result.tlyric,
        rlyric: result.rlyric,
      );
      return (hasLyric: true, newlyCreated: true);
    } catch (_) {
      return (hasLyric: false, newlyCreated: false);
    }
  }

  // ---- Snapshot & Foreground Notification ----

  void _emitThrottled() {
    if (_disposed || (_throttleTimer?.isActive ?? false)) return;
    _throttleTimer = Timer(progressThrottle, () {
      _throttleTimer = null;
      _emitNow();
    });
  }

  void _emitNow() {
    if (_disposed) return;
    _throttleTimer?.cancel();
    _throttleTimer = null;
    _snapshot = store.getOverview();
    if (!_controller.isClosed) {
      _controller.add(_snapshot);
    }
    _syncForegroundNotifier();
  }

  void _syncForegroundNotifier() {
    final notifier = foregroundNotifier;
    if (notifier == null || _disposed) return;

    final activeTasks = _snapshot.tasks
        .where(
          (t) =>
              t.status == DownloadTaskStatus.queued ||
              t.status == DownloadTaskStatus.resolving ||
              t.status == DownloadTaskStatus.downloading,
        )
        .toList();

    if (activeTasks.isEmpty) {
      _batchCompletedCount = 0;
      if (_foregroundRunning) {
        _foregroundRunning = false;
        unawaited(notifier.stop().catchError((_) {}));
      }
      return;
    }

    final totalCount = _batchCompletedCount + activeTasks.length;
    var progressSum = 0.0;
    for (final t in activeTasks) {
      progressSum += t.progress;
    }
    final percent =
        (((_batchCompletedCount + progressSum) / math.max(1, totalCount)) * 100)
            .round()
            .clamp(0, 100);

    final currentTask = activeTasks.firstWhere(
      (t) => t.status == DownloadTaskStatus.downloading,
      orElse: () => activeTasks.firstWhere(
        (t) => t.status == DownloadTaskStatus.resolving,
        orElse: () => activeTasks.first,
      ),
    );

    _foregroundRunning = true;
    unawaited(
      notifier
          .startOrUpdate(
            activeCount: activeTasks.length,
            completedCount: _batchCompletedCount,
            totalCount: totalCount,
            percent: percent,
            currentTitle: currentTask.name,
          )
          .catchError((_) {}),
    );
  }

  // ---- Helpers ----

  DownloadTaskRecord? _findTaskByTrackKey(String trackKey) {
    for (final task in store.listTasks()) {
      if (task.trackKey == trackKey) return task;
    }
    return null;
  }

  void _syncCollectionStatusesForTask(
    DownloadTaskRecord task,
    DownloadTaskStatus status,
  ) {
    if (task.targetCollections.isEmpty) return;
    final existing = store.getDownloadedTrack(task.trackKey);
    final hasPlayableFile =
        existing != null && _audioFileExists(existing.audioFileKey);
    final effectiveStatus =
        hasPlayableFile ? DownloadTaskStatus.completed : status;
    for (final colId in task.targetCollections) {
      store.updateCollectionTrackStatus(colId, task.trackKey, effectiveStatus);
    }
  }

  Future<void>? _cancelActiveTask(String taskId, _CancelReason reason) {
    final token = _activeTokens[taskId];
    Future<void>? cleanupFuture;
    if (token != null) {
      cleanupFuture = _activePartCleanups[token]?.future;
      _cancelReasons[taskId] = reason;
      if (!token.isCancelled) {
        token.cancel(reason.name);
      }
    }
    final audioToken = _activeAudioTokens[taskId];
    if (audioToken != null && !audioToken.isCancelled) {
      audioToken.cancel(reason.name);
    }
    return cleanupFuture;
  }

  Future<void> _awaitCleanups(List<Future<void>> cleanups) async {
    if (cleanups.isEmpty) return;
    try {
      await Future.wait(cleanups).timeout(const Duration(milliseconds: 500));
    } catch (_) {}
  }

  Future<void> _emitAfterCleanups(List<Future<void>> cleanups) async {
    await _awaitCleanups(cleanups);
    if (!_disposed) {
      _emitNow();
    }
  }

  void _cancelRetryTimer(String taskId) {
    _retryTimers.remove(taskId)?.cancel();
    _retryDelayedTaskIds.remove(taskId);
  }

  bool _isTaskCanceled(String taskId, CancelToken token) {
    return _disposed || _cancelReasons[taskId] != null || token.isCancelled;
  }

  void _throwIfCanceled(String taskId, CancelToken token) {
    if (_disposed) {
      throw const _TaskCanceledException(_CancelReason.disposed);
    }
    final reason = _cancelReasons[taskId];
    if (reason != null || token.isCancelled) {
      throw _TaskCanceledException(reason ?? _CancelReason.canceled);
    }
  }

  DownloadTaskStatus _initialTaskStatus({required bool allowCellular}) {
    return _shouldWaitForWifi(allowCellular: allowCellular)
        ? DownloadTaskStatus.waitingWifi
        : DownloadTaskStatus.queued;
  }

  bool _shouldWaitForWifi({required bool allowCellular}) {
    if (!_wifiOnlyEnabled || allowCellular) return false;
    return !_isWifiAllowedNow();
  }

  bool _isWifiAllowedNow() {
    final probe = networkProbe;
    if (probe == null) return true;
    return _isWifiAllowedForSnapshot(probe.snapshot);
  }

  bool _isWifiAllowedForSnapshot(NetworkProbeSnapshot snap) {
    if (snap.transport == NetworkTransport.cellular ||
        snap.transport == NetworkTransport.offline ||
        snap.isMetered) {
      return false;
    }
    return true;
  }

  Future<int> _readFreeDiskBytes() async {
    final injected = _getFreeDiskBytes;
    if (injected != null) {
      return injected();
    }
    try {
      var probeDir = store.downloadsRootDir;
      while (!probeDir.existsSync() && probeDir.parent.path != probeDir.path) {
        probeDir = probeDir.parent;
      }
      final result = await Process.run(
        'df',
        ['-Pk', probeDir.path],
      ).timeout(const Duration(seconds: 2));
      if (result.exitCode != 0) return _fallbackFreeDiskBytes;
      final lines = result.stdout
          .toString()
          .split(RegExp(r'\r?\n'))
          .where((l) => l.trim().isNotEmpty)
          .toList();
      if (lines.length < 2) return _fallbackFreeDiskBytes;
      final fields = lines.last.trim().split(RegExp(r'\s+'));
      if (fields.length < 4) return _fallbackFreeDiskBytes;
      final availableKb = int.tryParse(fields[3]);
      if (availableKb == null || availableKb < 0) return _fallbackFreeDiskBytes;
      return availableKb * 1024;
    } catch (_) {
      return _fallbackFreeDiskBytes;
    }
  }

  void _ensureDirectories() {
    if (!store.audioDir.existsSync()) {
      store.audioDir.createSync(recursive: true);
    }
    if (!store.coversDir.existsSync()) {
      store.coversDir.createSync(recursive: true);
    }
  }

  void _cleanupPartFiles(Directory dir) {
    if (!dir.existsSync()) return;
    try {
      for (final entity in dir.listSync()) {
        if (entity is File && entity.path.endsWith('.part')) {
          _deleteFileBestEffort(entity);
        }
      }
    } catch (_) {}
  }

  bool _audioFileExists(String audioFileKey) {
    if (audioFileKey.isEmpty) return false;
    try {
      final file = store.audioFileFor(audioFileKey);
      return file.existsSync() && file.lengthSync() > 0;
    } catch (_) {
      return false;
    }
  }

  bool _coverFileExists(String coverFileKey) {
    if (coverFileKey.isEmpty) return false;
    try {
      final file = store.coverFileFor(coverFileKey);
      return file.existsSync() && file.lengthSync() > 0;
    } catch (_) {
      return false;
    }
  }

  void _deleteFileBestEffort(File? file) {
    if (file == null) return;
    try {
      if (file.existsSync()) file.deleteSync();
    } catch (_) {}
  }

  String _buildAudioFileKey(String trackKey, String quality, String ext) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final hash = HostCrypto.sha256('$trackKey::$quality::$now::${_seq++}')
        .substring(0, 24);
    return '$hash.$ext';
  }

  String _nextId(String prefix) {
    return '${prefix}_${DateTime.now().millisecondsSinceEpoch}_${_seq++}';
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

  static String _sanitizeExt(String raw) {
    final cleaned = raw.trim().toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');
    return cleaned.isEmpty ? 'mp3' : cleaned;
  }

  static String _detectImageExt(Uint8List bytes) {
    if (bytes.length >= 4 &&
        bytes[0] == 0x89 &&
        bytes[1] == 0x50 &&
        bytes[2] == 0x4e &&
        bytes[3] == 0x47) {
      return 'png';
    }
    if (bytes.length >= 12 &&
        bytes[0] == 0x52 &&
        bytes[1] == 0x49 &&
        bytes[2] == 0x46 &&
        bytes[3] == 0x46 &&
        bytes[8] == 0x57 &&
        bytes[9] == 0x45 &&
        bytes[10] == 0x42 &&
        bytes[11] == 0x50) {
      return 'webp';
    }
    return 'jpg';
  }

  void _log(String level, String message) {
    try {
      onLog?.call(level, message);
    } catch (_) {}
  }
}
