import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart' as crypto;
import 'package:dio/dio.dart';
import 'package:path/path.dart' as p;

import '../cache/audio_cache_proxy.dart';
import '../js_runtime/host_crypto.dart';
import '../models/music_models.dart';
import 'download_enrichment_service.dart';
import 'download_models.dart';
import 'download_scheduler.dart';
import 'download_store.dart';
import 'download_types.dart';

class _SingleDigestSink implements Sink<crypto.Digest> {
  crypto.Digest? value;

  @override
  void add(crypto.Digest data) {
    value = data;
  }

  @override
  void close() {}
}

/// Executes a single offline download task: cache reuse/adoption, stream
/// resolution, validated `.part` writing (non-empty, `contentLength`, and
/// placeholder SHA-256 checks), cover/lyric enrichment, downgrade rejection,
/// and atomic commit with mid-download upgrade (`needsHigherUpgrade`) handling.
///
/// All persistence and file operations go through [store] and [enrichment].
class DownloadTaskExecutor {
  DownloadTaskExecutor({
    required this.store,
    required this.scheduler,
    required this.enrichment,
    required this._resolveAudioStream,
    this.cacheProxy,
    required this.placeholderAudioSha256,
    required this.progressThrottle,
    this.onLog,
  });

  final DownloadStore store;
  final DownloadScheduler scheduler;
  final DownloadEnrichmentService enrichment;
  final DownloadAudioResolver _resolveAudioStream;
  final AudioCacheProxy? cacheProxy;
  final String placeholderAudioSha256;
  final Duration progressThrottle;
  final void Function(String level, String message)? onLog;

  int _seq = 0;

  Future<void> executeTask(DownloadTaskRecord task, CancelToken token) async {
    File? partFile;
    try {
      final track = task.toMusicTrack();
      final existing = store.getDownloadedTrack(task.trackKey);
      final existingValid =
          existing != null && store.audioFileExists(existing.audioFileKey);

      // 1. Existing downloaded file already satisfies requestedQuality.
      if (existingValid &&
          downloadQualityRank(existing.actualQuality) >=
              downloadQualityRank(task.requestedQuality)) {
        await _finalizeBindingOnly(task: task);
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

      scheduler.throwIfCanceled(task.taskId, token);

      // 3. Resolve audio stream via injected TrackResolver callback.
      final resolved = await _resolveAudioStream(
        track,
        task.requestedQuality,
        token,
      );
      if (resolved == null) {
        scheduler.throwIfCanceled(task.taskId, token);
        throw Exception('暂无可用音源下载 ${track.name}');
      }
      if (scheduler.isTaskCanceled(task.taskId, token)) {
        resolved.cancelToken?.cancel('task canceled');
        scheduler.throwIfCanceled(task.taskId, token);
      }
      if (resolved.cancelToken != null &&
          !identical(resolved.cancelToken, token)) {
        scheduler.registerAudioToken(task.taskId, resolved.cancelToken!);
      }

      final resolvedQuality = resolved.actualQuality.trim().toLowerCase();
      if (existingValid) {
        final existingRank = downloadQualityRank(existing.actualQuality);
        final resolvedRank = downloadQualityRank(resolvedQuality);
        if (resolvedRank < existingRank) {
          resolved.cancelToken?.cancel('downgrade rejected');
          throw DowngradeRejectedException(
            '未找到高于当前音质(${existing.actualQuality})的音源',
          );
        }
        if (resolvedRank == existingRank) {
          resolved.cancelToken?.cancel('already satisfied');
          await _finalizeBindingOnly(task: task);
          return;
        }
      }

      // 4. Stream download into `.part` file with byte progress & integrity checks.
      store.ensureDirectories();
      final ext = _sanitizeExt(resolved.fileType);
      final audioFileKey = _buildAudioFileKey(task.trackKey, resolvedQuality, ext);
      final finalFile = store.audioFileFor(audioFileKey);
      partFile = File('${finalFile.path}.part');

      store.updateTaskStatus(
        task.taskId,
        DownloadTaskStatus.downloading,
        clearError: true,
      );
      scheduler.syncCollectionStatusesForTask(
        task,
        DownloadTaskStatus.downloading,
      );
      scheduler.emitNow();

      final sizeBytes = await _streamToValidatedPartFile(
        taskId: task.taskId,
        stream: resolved.stream,
        partFile: partFile,
        contentLength: resolved.contentLength,
        token: token,
      );

      scheduler.throwIfCanceled(task.taskId, token);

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
    } on TaskCanceledException {
      store.deleteFileBestEffort(partFile);
    } on DowngradeRejectedException catch (e) {
      store.deleteFileBestEffort(partFile);
      scheduler.markTaskFailed(task, e.message);
    } catch (e) {
      store.deleteFileBestEffort(partFile);
      final reason = scheduler.cancelReasonFor(task.taskId);
      if (reason != null || token.isCancelled || scheduler.isDisposed) {
        return;
      }
      if (!scheduler.isActiveToken(task.taskId, token)) {
        return;
      }
      _log('warn', '[download] task ${task.taskId} (${task.name}) failed: $e');
      scheduler.handleTaskFailure(task, e.toString());
    } finally {
      scheduler.finishTaskSlot(task.taskId, token);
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

      scheduler.throwIfCanceled(task.taskId, token);
      store.ensureDirectories();
      final ext =
          _sanitizeExt(p.extension(cachedFile.path).replaceFirst('.', ''));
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
      } on TaskCanceledException {
        store.deleteFileBestEffort(partFile);
        rethrow;
      } catch (e) {
        store.deleteFileBestEffort(partFile);
        _log(
          'warn',
          '[download] cache adoption failed for ${track.id} ($quality): $e',
        );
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
        final reason =
            scheduler.cancelReasonFor(taskId) ?? DownloadCancelReason.canceled;
        failOnce(TaskCanceledException(reason));
      }
    });
    cancelWatcher.ignore();

    final cleanupCompleter = Completer<void>();
    scheduler.registerPartCleanup(token, cleanupCompleter);

    try {
      sink = partFile.openWrite();
      sub = stream.listen(
        (chunk) {
          if (closed || token.isCancelled || scheduler.isDisposed) {
            final reason = scheduler.cancelReasonFor(taskId) ??
                (scheduler.isDisposed
                    ? DownloadCancelReason.disposed
                    : DownloadCancelReason.canceled);
            failOnce(TaskCanceledException(reason));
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
            scheduler.emitThrottled();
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

      scheduler.throwIfCanceled(taskId, token);

      if (writtenBytes <= 0) {
        throw Exception('下载音频为空');
      }
      if (contentLength != null &&
          contentLength > 0 &&
          writtenBytes < contentLength) {
        throw Exception('下载音频不完整 ($writtenBytes/$contentLength)');
      }
      final shaHex = digestSink.value?.toString() ?? '';
      if (shaHex == placeholderAudioSha256) {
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
      store.deleteFileBestEffort(partFile);
      rethrow;
    } finally {
      scheduler.unregisterPartCleanup(token, cleanupCompleter);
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
    final initialLatestTask = store.findTaskByTrackKey(task.trackKey);
    if (initialLatestTask == null ||
        initialLatestTask.taskId != task.taskId ||
        scheduler.isTaskCanceled(task.taskId, token)) {
      store.deleteFileBestEffort(partFile);
      return;
    }

    String? coverFileKey = existing?.coverFileKey;
    String? newlyCreatedCoverFileKey;
    String? coverUrl =
        DownloadEnrichmentService.normalizeCoverUrl(track.picUrl) ??
            DownloadEnrichmentService.normalizeCoverUrl(existing?.coverUrl);
    if (coverFileKey == null || !store.coverFileExists(coverFileKey)) {
      final resolved = await enrichment.resolveAndPersistCover(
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

    final midLatestTask = store.findTaskByTrackKey(task.trackKey);
    if (midLatestTask == null ||
        midLatestTask.taskId != task.taskId ||
        scheduler.isTaskCanceled(task.taskId, token)) {
      store.deleteFileBestEffort(partFile);
      store.deleteUnreferencedCoverBestEffort(newlyCreatedCoverFileKey);
      return;
    }

    var hasLyric = existing?.hasLyric ?? false;
    var newlyCreatedLyric = false;
    if (!hasLyric) {
      final lyricResult = await enrichment.fetchAndPersistLyricWithStatus(track);
      hasLyric = lyricResult.hasLyric;
      newlyCreatedLyric = lyricResult.newlyCreated;
    }

    final latestTask = store.findTaskByTrackKey(task.trackKey);
    if (latestTask == null ||
        latestTask.taskId != task.taskId ||
        scheduler.isTaskCanceled(task.taskId, token)) {
      store.deleteFileBestEffort(partFile);
      store.deleteUnreferencedCoverBestEffort(newlyCreatedCoverFileKey);
      if (newlyCreatedLyric) {
        try {
          store.deleteDownloadedLyric(track.id);
        } catch (_) {}
      }
      return;
    }

    final latestExisting = store.getDownloadedTrack(task.trackKey);
    final latestExistingValid = latestExisting != null &&
        store.audioFileExists(latestExisting.audioFileKey);
    final now = DateTime.now().millisecondsSinceEpoch;
    if (latestExistingValid &&
        downloadQualityRank(latestExisting.actualQuality) >
            downloadQualityRank(actualQuality)) {
      store.deleteFileBestEffort(partFile);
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
        final nextStatus = scheduler.shouldWaitForWifi(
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
      scheduler.incrementBatchCompleted();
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
        albumName: track.albumName.isNotEmpty
            ? track.albumName
            : latestExisting?.albumName,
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
                !store.coverFileExists(col.coverFileKey!))) {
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
      final nextStatus = scheduler.shouldWaitForWifi(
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
    scheduler.incrementBatchCompleted();
  }

  Future<void> _finalizeBindingOnly({
    required DownloadTaskRecord task,
  }) async {
    final latestTask = store.findTaskByTrackKey(task.trackKey);
    if (scheduler.isDisposed ||
        latestTask == null ||
        latestTask.taskId != task.taskId) {
      return;
    }
    final latestExisting = store.getDownloadedTrack(task.trackKey);
    if (latestExisting == null ||
        !store.audioFileExists(latestExisting.audioFileKey)) {
      final nextStatus = scheduler.shouldWaitForWifi(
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
      final nextStatus = scheduler.shouldWaitForWifi(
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
    scheduler.incrementBatchCompleted();
  }

  String _buildAudioFileKey(String trackKey, String quality, String ext) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final hash = HostCrypto.sha256('$trackKey::$quality::$now::${_seq++}')
        .substring(0, 24);
    return '$hash.$ext';
  }

  static String? _normalizeOptional(String? value) {
    if (value == null) return null;
    final trimmed = value.trim();
    return trimmed.isEmpty ? null : trimmed;
  }

  static String _sanitizeExt(String raw) {
    final cleaned =
        raw.trim().toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');
    return cleaned.isEmpty ? 'mp3' : cleaned;
  }

  void _log(String level, String message) {
    try {
      onLog?.call(level, message);
    } catch (_) {}
  }
}
