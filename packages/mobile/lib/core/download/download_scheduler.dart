import 'dart:async';
import 'dart:io';
import 'dart:math' as math;

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart' show mapEquals;

import '../net/network_probe.dart';
import 'download_models.dart';
import 'download_store.dart';
import 'download_types.dart';

/// Concurrent offline download scheduler managing queue dispatch, Wi-Fi and
/// low-disk guards, foreground yielding, exponential retry backoff, task
/// lifecycle controls, active-token cleanup coordination, snapshot emission,
/// and foreground-service notifications.
///
/// All persistence and file checks go through [store].
class DownloadScheduler {
  DownloadScheduler({
    required this.store,
    this.networkProbe,
    this.foregroundNotifier,
    this._isForegroundBusy,
    this._getFreeDiskBytes,
    required this.maxConcurrent,
    required this.maxRetries,
    required this.retryDelay,
    required this.minFreeDiskBytes,
    required this.progressThrottle,
    required this.foregroundYieldDelay,
    required this.wifiOnlySettingKey,
    this.onLog,
    required this._onExecuteTask,
  })  : _wifiOnlyEnabled =
            store.getWifiOnlyEnabled(settingKey: wifiOnlySettingKey),
        _snapshot = store.getOverview(),
        _downloadedIndex = Map<String, DownloadedTrackSummary>.unmodifiable(
          store.listDownloadedTrackSummaries(),
        );

  static const Duration defaultMaxRetryDelay = Duration(seconds: 60);
  static const int _fallbackFreeDiskBytes = 10 * 1024 * 1024 * 1024;

  final DownloadStore store;
  final NetworkProbeService? networkProbe;
  final DownloadForegroundNotifier? foregroundNotifier;
  final bool Function()? _isForegroundBusy;
  final Future<int> Function()? _getFreeDiskBytes;
  final int maxConcurrent;
  final int maxRetries;
  final Duration retryDelay;
  final int minFreeDiskBytes;
  final Duration progressThrottle;
  final Duration foregroundYieldDelay;
  final String wifiOnlySettingKey;
  final void Function(String level, String message)? onLog;
  final Future<void> Function(DownloadTaskRecord task, CancelToken token)
      _onExecuteTask;

  final StreamController<DownloadOverviewSnapshot> _controller =
      StreamController<DownloadOverviewSnapshot>.broadcast();
  final StreamController<Map<String, DownloadedTrackSummary>>
      _downloadedIndexController =
      StreamController<Map<String, DownloadedTrackSummary>>.broadcast();
  final Map<String, CancelToken> _activeTokens = {};
  final Map<String, CancelToken> _activeAudioTokens = {};
  final Map<String, DownloadCancelReason> _cancelReasons = {};
  final Map<CancelToken, Completer<void>> _activePartCleanups = {};
  final Map<String, Timer> _retryTimers = {};
  final Set<String> _retryDelayedTaskIds = {};

  StreamSubscription<NetworkProbeSnapshot>? _networkSub;
  Timer? _throttleTimer;
  Timer? _foregroundTimer;
  DownloadOverviewSnapshot _snapshot;
  Map<String, DownloadedTrackSummary> _downloadedIndex;
  bool _wifiOnlyEnabled;
  bool _initialized = false;
  bool _disposed = false;
  bool _isPumping = false;
  bool _pumpRequested = false;
  bool _foregroundRunning = false;
  int _batchCompletedCount = 0;

  Stream<DownloadOverviewSnapshot> get stream => _controller.stream;
  DownloadOverviewSnapshot get snapshot => _snapshot;
  Stream<Map<String, DownloadedTrackSummary>> get downloadedIndexStream =>
      _downloadedIndexController.stream;
  Map<String, DownloadedTrackSummary> get downloadedIndex => _downloadedIndex;
  bool get wifiOnlyEnabled => _wifiOnlyEnabled;
  bool get isDisposed => _disposed;

  // ---- Lifecycle & Settings ----

  void init() {
    if (_initialized || _disposed) return;
    _initialized = true;
    _wifiOnlyEnabled =
        store.getWifiOnlyEnabled(settingKey: wifiOnlySettingKey);

    store.ensureDirectories();
    store.cleanupPartFiles();

    store.resetInterruptedTasks(
      wifiOnly: _wifiOnlyEnabled,
      hasWifi: _isWifiAllowedNow(),
    );
    for (final task in store.listTasks()) {
      if (task.status == DownloadTaskStatus.queued ||
          task.status == DownloadTaskStatus.waitingWifi) {
        syncCollectionStatusesForTask(task, task.status);
      }
    }

    _networkSub = networkProbe?.stream.listen(_onNetworkSnapshot);
    foregroundNotifier?.setPauseAllHandler(() {
      unawaited(pauseTask('all'));
    });

    emitNow();
    pump();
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
      final cleanup = cancelActiveTask(taskId, DownloadCancelReason.disposed);
      if (cleanup != null) cleanups.add(cleanup);
    }
    await awaitCleanups(cleanups);

    if (_foregroundRunning) {
      _foregroundRunning = false;
      try {
        await foregroundNotifier?.stop();
      } catch (_) {}
    }

    if (!_controller.isClosed) {
      await _controller.close();
    }
    if (!_downloadedIndexController.isClosed) {
      await _downloadedIndexController.close();
    }
  }

  void setWifiOnly(bool enabled) {
    if (_disposed) return;
    _wifiOnlyEnabled = enabled;
    store.setWifiOnlyEnabled(enabled, settingKey: wifiOnlySettingKey);

    if (enabled && !_isWifiAllowedNow()) {
      final cleanups = _pauseTasksWaitingForWifi();
      if (cleanups.isEmpty) {
        emitNow();
      } else {
        unawaited(_emitAfterCleanups(cleanups));
      }
      return;
    } else if (!enabled) {
      _resumeWaitingWifiTasks();
    }
    emitNow();
    pump();
  }

  // ---- Queue & Task Controls ----

  void pump() {
    if (_disposed) return;
    if (_isPumping) {
      _pumpRequested = true;
      return;
    }
    _isPumping = true;
    unawaited(_pumpLoop());
  }

  Future<void> pauseTask(String taskIdOrAll) async {
    if (_disposed) return;
    final isAll = taskIdOrAll == 'all';
    final tasks = store.listTasks().where((t) {
      if (!t.status.isPending) return false;
      return isAll || t.taskId == taskIdOrAll;
    }).toList();

    final cleanups = <Future<void>>[];
    for (final task in tasks) {
      cancelRetryTimer(task.taskId);
      final cleanup = cancelActiveTask(task.taskId, DownloadCancelReason.paused);
      if (cleanup != null) cleanups.add(cleanup);
      store.updateTaskStatus(
        task.taskId,
        DownloadTaskStatus.paused,
        clearError: true,
      );
      syncCollectionStatusesForTask(task, DownloadTaskStatus.paused);
    }

    await awaitCleanups(cleanups);
    if (!_disposed) {
      emitNow();
    }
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
      final nextStatus = shouldWaitForWifi(allowCellular: effectiveAllowCellular)
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        task.taskId,
        nextStatus,
        allowCellular: allowCellular ? true : null,
        clearError: true,
      );
      syncCollectionStatusesForTask(task, nextStatus);
    }

    emitNow();
    pump();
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
      final nextStatus = shouldWaitForWifi(allowCellular: task.allowCellular)
          ? DownloadTaskStatus.waitingWifi
          : DownloadTaskStatus.queued;
      store.updateTaskStatus(
        task.taskId,
        nextStatus,
        retryCount: 0,
        clearError: true,
      );
      syncCollectionStatusesForTask(task, nextStatus);
    }

    emitNow();
    pump();
  }

  Future<void> cancelTask(String taskIdOrAll) async {
    if (_disposed) return;
    final isAll = taskIdOrAll == 'all';
    final tasks = store.listTasks().where((t) {
      return isAll || t.taskId == taskIdOrAll;
    }).toList();

    final cleanups = <Future<void>>[];
    for (final task in tasks) {
      cancelRetryTimer(task.taskId);
      final cleanup =
          cancelActiveTask(task.taskId, DownloadCancelReason.canceled);
      if (cleanup != null) cleanups.add(cleanup);
      store.deleteTask(task.taskId);
      syncCollectionStatusesForTask(task, DownloadTaskStatus.paused);
    }

    await awaitCleanups(cleanups);
    if (!_disposed) {
      emitNow();
    }
  }

  // ---- Executor & Facade Coordination ----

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

  bool shouldWaitForWifi({required bool allowCellular}) {
    if (!_wifiOnlyEnabled || allowCellular) return false;
    return !_isWifiAllowedNow();
  }

  DownloadTaskStatus initialTaskStatus({required bool allowCellular}) {
    return shouldWaitForWifi(allowCellular: allowCellular)
        ? DownloadTaskStatus.waitingWifi
        : DownloadTaskStatus.queued;
  }

  void syncCollectionStatusesForTask(
    DownloadTaskRecord task,
    DownloadTaskStatus status,
  ) {
    if (task.targetCollections.isEmpty) return;
    final existing = store.getDownloadedTrack(task.trackKey);
    final hasPlayableFile =
        existing != null && store.audioFileExists(existing.audioFileKey);
    final effectiveStatus =
        hasPlayableFile ? DownloadTaskStatus.completed : status;
    for (final colId in task.targetCollections) {
      store.updateCollectionTrackStatus(colId, task.trackKey, effectiveStatus);
    }
  }

  Future<void>? cancelActiveTask(String taskId, DownloadCancelReason reason) {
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

  Future<void> awaitCleanups(List<Future<void>> cleanups) async {
    if (cleanups.isEmpty) return;
    try {
      await Future.wait(cleanups).timeout(const Duration(milliseconds: 500));
    } catch (_) {}
  }

  void cancelRetryTimer(String taskId) {
    _retryTimers.remove(taskId)?.cancel();
    _retryDelayedTaskIds.remove(taskId);
  }

  void registerPartCleanup(CancelToken token, Completer<void> completer) {
    _activePartCleanups[token] = completer;
  }

  void unregisterPartCleanup(CancelToken token, Completer<void> completer) {
    if (identical(_activePartCleanups[token], completer)) {
      _activePartCleanups.remove(token);
    }
  }

  void registerAudioToken(String taskId, CancelToken token) {
    _activeAudioTokens[taskId] = token;
  }

  bool isTaskCanceled(String taskId, CancelToken token) {
    return _disposed || _cancelReasons[taskId] != null || token.isCancelled;
  }

  void throwIfCanceled(String taskId, CancelToken token) {
    if (_disposed) {
      throw const TaskCanceledException(DownloadCancelReason.disposed);
    }
    final reason = _cancelReasons[taskId];
    if (reason != null || token.isCancelled) {
      throw TaskCanceledException(reason ?? DownloadCancelReason.canceled);
    }
  }

  DownloadCancelReason? cancelReasonFor(String taskId) =>
      _cancelReasons[taskId];

  bool isActiveToken(String taskId, CancelToken token) =>
      identical(_activeTokens[taskId], token);

  void finishTaskSlot(String taskId, CancelToken token) {
    _activePartCleanups.remove(token);
    if (identical(_activeTokens[taskId], token)) {
      _activeTokens.remove(taskId);
      final audioToken = _activeAudioTokens.remove(taskId);
      if (audioToken != null && !audioToken.isCancelled) {
        audioToken.cancel('task finished');
      }
      _cancelReasons.remove(taskId);
    }
    if (!_disposed) {
      emitNow();
      pump();
    }
  }

  void handleTaskFailure(DownloadTaskRecord task, String rawError) {
    final current = store.findTaskByTrackKey(task.trackKey);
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
      syncCollectionStatusesForTask(current, DownloadTaskStatus.queued);

      if (delay > Duration.zero) {
        _log(
          'info',
          '[download] task ${task.taskId} (${task.name}) retry $nextRetry/$maxRetries scheduled in ${delay.inMilliseconds}ms',
        );
        _retryDelayedTaskIds.add(task.taskId);
        _retryTimers[task.taskId] = Timer(delay, () {
          _retryTimers.remove(task.taskId);
          _retryDelayedTaskIds.remove(task.taskId);
          pump();
        });
      }
      return;
    }

    markTaskFailed(current, rawError);
  }

  void markTaskFailed(DownloadTaskRecord task, String errorMessage) {
    store.updateTaskStatus(
      task.taskId,
      DownloadTaskStatus.failed,
      errorMessage: errorMessage,
    );
    syncCollectionStatusesForTask(task, DownloadTaskStatus.failed);
  }

  void incrementBatchCompleted() {
    _batchCompletedCount++;
  }

  void emitThrottled() {
    if (_disposed || (_throttleTimer?.isActive ?? false)) return;
    _throttleTimer = Timer(progressThrottle, () {
      _throttleTimer = null;
      emitNow(refreshDownloadedIndex: false);
    });
  }

  void refreshDownloadedIndex() {
    if (_disposed) return;
    final next = store.listDownloadedTrackSummaries();
    if (!mapEquals(next, _downloadedIndex)) {
      _downloadedIndex =
          Map<String, DownloadedTrackSummary>.unmodifiable(next);
      if (!_downloadedIndexController.isClosed) {
        _downloadedIndexController.add(_downloadedIndex);
      }
    }
  }

  void emitNow({bool refreshDownloadedIndex = true}) {
    if (_disposed) return;
    _throttleTimer?.cancel();
    _throttleTimer = null;
    _snapshot = store.getOverview();
    if (!_controller.isClosed) {
      _controller.add(_snapshot);
    }
    if (refreshDownloadedIndex) {
      this.refreshDownloadedIndex();
    }
    _syncForegroundNotifier();
  }

  // ---- Internal Scheduling ----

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
          final latest = store.findTaskByTrackKey(task.trackKey);
          if (latest == null ||
              latest.taskId != task.taskId ||
              latest.status != DownloadTaskStatus.queued ||
              _activeTokens.containsKey(latest.taskId) ||
              _retryDelayedTaskIds.contains(latest.taskId)) {
            continue;
          }
          if (shouldWaitForWifi(allowCellular: latest.allowCellular)) {
            store.updateTaskStatus(
              latest.taskId,
              DownloadTaskStatus.waitingWifi,
              clearError: true,
            );
            syncCollectionStatusesForTask(
              latest,
              DownloadTaskStatus.waitingWifi,
            );
            launched = true;
            continue;
          }

          final token = CancelToken();
          _activeTokens[latest.taskId] = token;
          _cancelReasons.remove(latest.taskId);
          store.updateTaskStatus(
            latest.taskId,
            DownloadTaskStatus.resolving,
            clearError: true,
          );
          syncCollectionStatusesForTask(latest, DownloadTaskStatus.resolving);
          launched = true;
          unawaited(_onExecuteTask(latest, token));
        }

        if (launched) {
          emitNow();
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
      pump();
    });
  }

  void _onNetworkSnapshot(NetworkProbeSnapshot snap) {
    if (_disposed) return;
    if (_wifiOnlyEnabled && !_isWifiAllowedForSnapshot(snap)) {
      final cleanups = _pauseTasksWaitingForWifi();
      if (cleanups.isEmpty) {
        emitNow();
      } else {
        unawaited(_emitAfterCleanups(cleanups));
      }
      return;
    }
    if (_isWifiAllowedForSnapshot(snap)) {
      final resumed = _resumeWaitingWifiTasks();
      if (resumed > 0) {
        emitNow();
        pump();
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
        cancelRetryTimer(task.taskId);
        final cleanup =
            cancelActiveTask(task.taskId, DownloadCancelReason.waitingWifi);
        if (cleanup != null) cleanups.add(cleanup);
        store.updateTaskStatus(
          task.taskId,
          DownloadTaskStatus.waitingWifi,
          clearError: true,
        );
        syncCollectionStatusesForTask(task, DownloadTaskStatus.waitingWifi);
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
      syncCollectionStatusesForTask(task, DownloadTaskStatus.queued);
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
        cancelRetryTimer(task.taskId);
        final cleanup =
            cancelActiveTask(task.taskId, DownloadCancelReason.lowDisk);
        if (cleanup != null) cleanups.add(cleanup);
        store.updateTaskStatus(
          task.taskId,
          DownloadTaskStatus.paused,
          errorMessage: message,
        );
        syncCollectionStatusesForTask(task, DownloadTaskStatus.paused);
      }
    }
    if (cleanups.isEmpty) {
      emitNow();
    } else {
      unawaited(_emitAfterCleanups(cleanups));
    }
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

  Future<void> _emitAfterCleanups(List<Future<void>> cleanups) async {
    await awaitCleanups(cleanups);
    if (!_disposed) {
      emitNow();
    }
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

  void _log(String level, String message) {
    try {
      onLog?.call(level, message);
    } catch (_) {}
  }
}
