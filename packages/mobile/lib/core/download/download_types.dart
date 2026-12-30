import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../models/music_models.dart';
import '../sources/source_racer.dart';

/// Resolved audio stream passed from an injected resolver (e.g. `TrackResolver`)
/// into `DownloadService`.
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

/// Optional Android foreground-service notification bridge.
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

/// Reason why an active download task was canceled by the scheduler.
enum DownloadCancelReason {
  paused,
  waitingWifi,
  canceled,
  lowDisk,
  disposed,
}

/// Thrown internally when an active download task observes cancellation.
class TaskCanceledException implements Exception {
  const TaskCanceledException(this.reason);
  final DownloadCancelReason reason;

  @override
  String toString() => 'Download task canceled (${reason.name})';
}

/// Thrown internally when a resolved download would downgrade an existing file.
class DowngradeRejectedException implements Exception {
  const DowngradeRejectedException(this.message);
  final String message;

  @override
  String toString() => message;
}
