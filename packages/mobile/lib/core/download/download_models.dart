import 'package:flutter/foundation.dart';

import '../contracts/generated_constants.dart';
import '../models/music_models.dart';

/// Standard downloadable quality tiers in ascending order.
const List<String> kDownloadableQualities =
    ContractConstants.downloadableQualities;

/// Returns the ordinal rank (0-based) of [quality] according to [AudioQuality], or `-1` if unknown.
int downloadQualityRank(String quality) {
  final parsed = AudioQuality.fromWire(quality);
  return parsed == null ? -1 : parsed.rank - 1;
}

/// Builds the descending quality fallback chain starting from [requestedQuality].
List<String> downloadQualityFallbackChain(String requestedQuality) {
  final parsed = AudioQuality.fromWire(requestedQuality);
  if (parsed == null) {
    return const <String>['128k'];
  }
  return List<String>.of(parsed.fallbackOrderWire);
}

/// Canonical primary key for downloaded tracks across collections.
/// Delegates directly to `buildTrackIdFromTrack` (100% parity with `track-id.json`).
String buildTrackKey(MusicTrack track) => buildTrackIdFromTrack(track);

enum DownloadTaskStatus {
  queued('queued'),
  resolving('resolving'),
  downloading('downloading'),
  paused('paused'),
  waitingWifi('waiting_wifi'),
  completed('completed'),
  failed('failed');

  const DownloadTaskStatus(this.value);
  final String value;

  bool get isActive => this == resolving || this == downloading;

  bool get isPending =>
      this == queued ||
      this == resolving ||
      this == downloading ||
      this == waitingWifi;

  static DownloadTaskStatus fromValue(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    return DownloadTaskStatus.values.firstWhere(
      (s) => s.value == normalized,
      orElse: () => DownloadTaskStatus.queued,
    );
  }
}

/// Lightweight immutable read-model entry stored in `downloadedTrackIndexProvider`
/// so list tiles and mini-player bars never hit SQLite during `build()`.
@immutable
class DownloadedTrackSummary {
  const DownloadedTrackSummary({
    required this.trackKey,
    required this.actualQuality,
    required this.requestedQuality,
    required this.audioFileKey,
    required this.audioExt,
    required this.audioSizeBytes,
    required this.isSingle,
    this.coverFileKey,
    this.coverSizeBytes = 0,
    this.coverUrl,
    this.hasLyric = false,
  });

  final String trackKey;
  final String actualQuality;
  final String requestedQuality;
  final String audioFileKey;
  final String audioExt;
  final int audioSizeBytes;
  final bool isSingle;
  final String? coverFileKey;
  final int coverSizeBytes;
  final String? coverUrl;
  final bool hasLyric;

  factory DownloadedTrackSummary.fromRecord(DownloadedTrackRecord record) {
    return DownloadedTrackSummary(
      trackKey: record.trackKey,
      actualQuality: record.actualQuality,
      requestedQuality: record.requestedQuality,
      audioFileKey: record.audioFileKey,
      audioExt: record.audioExt,
      audioSizeBytes: record.audioSizeBytes,
      isSingle: record.isSingle,
      coverFileKey: record.coverFileKey,
      coverSizeBytes: record.coverSizeBytes,
      coverUrl: record.coverUrl,
      hasLyric: record.hasLyric,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is DownloadedTrackSummary &&
          trackKey == other.trackKey &&
          actualQuality == other.actualQuality &&
          requestedQuality == other.requestedQuality &&
          audioFileKey == other.audioFileKey &&
          audioExt == other.audioExt &&
          audioSizeBytes == other.audioSizeBytes &&
          isSingle == other.isSingle &&
          coverFileKey == other.coverFileKey &&
          coverSizeBytes == other.coverSizeBytes &&
          coverUrl == other.coverUrl &&
          hasLyric == other.hasLyric;

  @override
  int get hashCode => Object.hash(
        trackKey,
        actualQuality,
        requestedQuality,
        audioFileKey,
        audioExt,
        audioSizeBytes,
        isSingle,
        coverFileKey,
        coverSizeBytes,
        coverUrl,
        hasLyric,
      );
}

@immutable
class DownloadedTrackRecord {
  const DownloadedTrackRecord({
    required this.trackKey,
    required this.track,
    required this.isSingle,
    required this.requestedQuality,
    required this.actualQuality,
    required this.audioFileKey,
    required this.audioExt,
    required this.audioSizeBytes,
    required this.downloadedAt,
    required this.updatedAt,
    this.coverFileKey,
    this.coverSizeBytes = 0,
    this.coverUrl,
    this.hasLyric = false,
    this.singleAddedAt,
  });

  final String trackKey;
  final MusicTrack track;
  final bool isSingle;
  final String requestedQuality;
  final String actualQuality;
  final String audioFileKey;
  final String audioExt;
  final int audioSizeBytes;
  final String? coverFileKey;
  final int coverSizeBytes;
  final String? coverUrl;
  final bool hasLyric;
  final int? singleAddedAt;
  final int downloadedAt;
  final int updatedAt;

  String get musicId => track.musicId;
  String get source => track.source;
  String get name => track.name;
  String get singer => track.singer;
  String? get albumName => track.albumName.isEmpty ? null : track.albumName;
  String? get interval => track.interval;

  MusicTrack toMusicTrack() {
    final existingPic = track.picUrl?.trim();
    final fallbackPic = coverUrl?.trim();
    if ((existingPic == null || existingPic.isEmpty) &&
        fallbackPic != null &&
        fallbackPic.isNotEmpty) {
      return track.copyWith(picUrl: fallbackPic);
    }
    return track;
  }

  DownloadedTrackSummary toSummary() => DownloadedTrackSummary.fromRecord(this);

  DownloadedTrackRecord copyWith({
    MusicTrack? track,
    bool? isSingle,
    String? requestedQuality,
    String? actualQuality,
    String? audioFileKey,
    String? audioExt,
    int? audioSizeBytes,
    String? coverFileKey,
    int? coverSizeBytes,
    String? coverUrl,
    bool? hasLyric,
    int? singleAddedAt,
    int? downloadedAt,
    int? updatedAt,
  }) {
    return DownloadedTrackRecord(
      trackKey: trackKey,
      track: track ?? this.track,
      isSingle: isSingle ?? this.isSingle,
      requestedQuality: requestedQuality ?? this.requestedQuality,
      actualQuality: actualQuality ?? this.actualQuality,
      audioFileKey: audioFileKey ?? this.audioFileKey,
      audioExt: audioExt ?? this.audioExt,
      audioSizeBytes: audioSizeBytes ?? this.audioSizeBytes,
      coverFileKey: coverFileKey ?? this.coverFileKey,
      coverSizeBytes: coverSizeBytes ?? this.coverSizeBytes,
      coverUrl: coverUrl ?? this.coverUrl,
      hasLyric: hasLyric ?? this.hasLyric,
      singleAddedAt: singleAddedAt ?? this.singleAddedAt,
      downloadedAt: downloadedAt ?? this.downloadedAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  factory DownloadedTrackRecord.fromJoinedRow(
    Map<String, Object?> row, {
    required MusicTrack track,
  }) {
    return DownloadedTrackRecord(
      trackKey: row['track_key'].toString(),
      track: track,
      isSingle: ((row['is_single'] as num?)?.toInt() ?? 0) != 0,
      requestedQuality: row['requested_quality'].toString(),
      actualQuality: row['actual_quality'].toString(),
      audioFileKey: row['audio_file_key'].toString(),
      audioExt: row['audio_ext'].toString(),
      audioSizeBytes: (row['audio_size_bytes'] as num?)?.toInt() ?? 0,
      coverFileKey: row['cover_file_key']?.toString(),
      coverSizeBytes: (row['cover_size_bytes'] as num?)?.toInt() ?? 0,
      coverUrl: row['cover_url']?.toString() ?? track.picUrl,
      hasLyric: ((row['has_lyric'] as num?)?.toInt() ?? 0) != 0,
      singleAddedAt: (row['single_added_at'] as num?)?.toInt(),
      downloadedAt: (row['downloaded_at'] as num?)?.toInt() ?? 0,
      updatedAt: (row['updated_at'] as num?)?.toInt() ?? 0,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is DownloadedTrackRecord &&
          trackKey == other.trackKey &&
          track == other.track &&
          isSingle == other.isSingle &&
          requestedQuality == other.requestedQuality &&
          actualQuality == other.actualQuality &&
          audioFileKey == other.audioFileKey &&
          audioExt == other.audioExt &&
          audioSizeBytes == other.audioSizeBytes &&
          coverFileKey == other.coverFileKey &&
          coverSizeBytes == other.coverSizeBytes &&
          coverUrl == other.coverUrl &&
          hasLyric == other.hasLyric &&
          singleAddedAt == other.singleAddedAt &&
          downloadedAt == other.downloadedAt &&
          updatedAt == other.updatedAt;

  @override
  int get hashCode => Object.hash(
        trackKey,
        track,
        isSingle,
        requestedQuality,
        actualQuality,
        audioFileKey,
        audioExt,
        audioSizeBytes,
        coverFileKey,
        coverSizeBytes,
        coverUrl,
        hasLyric,
        singleAddedAt,
        downloadedAt,
        updatedAt,
      );
}

@immutable
class DownloadCollectionRecord {
  const DownloadCollectionRecord({
    required this.collectionId,
    required this.kind,
    required this.sourceListId,
    required this.name,
    required this.preferredQuality,
    required this.autoSync,
    required this.totalCount,
    required this.createdAt,
    required this.updatedAt,
    this.sourcePlatform,
    this.author,
    this.description,
    this.coverFileKey,
    this.coverSizeBytes = 0,
    this.coverUrl,
    this.completedCount = 0,
    this.failedCount = 0,
    this.totalSizeBytes = 0,
  });

  final String collectionId;
  final DownloadCollectionKind kind;
  final String sourceListId;
  final String? sourcePlatform;
  final String name;
  final String? author;
  final String? description;
  final String? coverFileKey;
  final int coverSizeBytes;
  final String? coverUrl;
  final String preferredQuality;
  final bool autoSync;
  final int totalCount;
  final int createdAt;
  final int updatedAt;

  final int completedCount;
  final int failedCount;
  final int totalSizeBytes;

  factory DownloadCollectionRecord.fromDbRow(Map<String, Object?> row) {
    return DownloadCollectionRecord(
      collectionId: row['collection_id'].toString(),
      kind: DownloadCollectionKind.fromWire(row['kind']?.toString()),
      sourceListId: row['source_list_id'].toString(),
      sourcePlatform: row['source_platform']?.toString(),
      name: row['name'].toString(),
      author: row['author']?.toString(),
      description: row['description']?.toString(),
      coverFileKey: row['cover_file_key']?.toString(),
      coverSizeBytes: (row['cover_size_bytes'] as num?)?.toInt() ?? 0,
      coverUrl: row['cover_url']?.toString(),
      preferredQuality: row['preferred_quality'].toString(),
      autoSync: ((row['auto_sync'] as num?)?.toInt() ?? 0) != 0,
      totalCount: (row['total_count'] as num?)?.toInt() ?? 0,
      createdAt: (row['created_at'] as num?)?.toInt() ?? 0,
      updatedAt: (row['updated_at'] as num?)?.toInt() ?? 0,
      completedCount: (row['completed_count'] as num?)?.toInt() ?? 0,
      failedCount: (row['failed_count'] as num?)?.toInt() ?? 0,
      totalSizeBytes: (row['total_size_bytes'] as num?)?.toInt() ?? 0,
    );
  }
}

@immutable
class DownloadCollectionTrackRecord {
  const DownloadCollectionTrackRecord({
    required this.collectionId,
    required this.trackKey,
    required this.position,
    required this.track,
    required this.status,
    required this.addedAt,
    this.downloadedTrack,
  });

  final String collectionId;
  final String trackKey;
  final double position;
  final MusicTrack track;
  final DownloadTaskStatus status;
  final int addedAt;
  final DownloadedTrackRecord? downloadedTrack;

  MusicTrack toMusicTrack() => downloadedTrack?.toMusicTrack() ?? track;
}

@immutable
class DownloadTaskRecord {
  const DownloadTaskRecord({
    required this.taskId,
    required this.trackKey,
    required this.track,
    required this.requestedQuality,
    required this.targetSingle,
    required this.targetCollections,
    required this.status,
    required this.createdAt,
    required this.updatedAt,
    this.progressBytes = 0,
    this.totalBytes = 0,
    this.errorMessage,
    this.retryCount = 0,
    this.allowCellular = false,
  });

  final String taskId;
  final String trackKey;
  final MusicTrack track;
  final String requestedQuality;
  final bool targetSingle;
  final List<String> targetCollections;
  final DownloadTaskStatus status;
  final int progressBytes;
  final int totalBytes;
  final String? errorMessage;
  final int retryCount;
  final bool allowCellular;
  final int createdAt;
  final int updatedAt;

  String get musicId => track.musicId;
  String get source => track.source;
  String get name => track.name;
  String get singer => track.singer;

  double get progress =>
      totalBytes > 0 ? (progressBytes / totalBytes).clamp(0.0, 1.0) : 0.0;

  MusicTrack toMusicTrack() => track;
}

@immutable
class DownloadOverviewSnapshot {
  const DownloadOverviewSnapshot({
    required this.singles,
    required this.collections,
    required this.tasks,
    required this.totalBytes,
  });

  final List<DownloadedTrackRecord> singles;
  final List<DownloadCollectionRecord> collections;
  final List<DownloadTaskRecord> tasks;
  final int totalBytes;

  int get activeTaskCount => tasks
      .where(
        (t) =>
            t.status == DownloadTaskStatus.queued ||
            t.status == DownloadTaskStatus.resolving ||
            t.status == DownloadTaskStatus.downloading,
      )
      .length;
}
