import 'dart:convert';

import '../contracts/generated_constants.dart';
import '../models/music_models.dart';

/// Standard downloadable quality tiers in ascending order.
const List<String> kDownloadableQualities = ContractConstants.downloadableQualities;

const List<String> _kFallbackOrderDesc = ContractConstants.downloadFallbackOrderDesc;

/// Returns the ordinal rank of [quality] according to [kQualityOrder], or `-1` if unknown.
int downloadQualityRank(String quality) {
  return kQualityOrder.indexOf(quality.trim().toLowerCase());
}

/// Builds the descending quality fallback chain starting from [requestedQuality].
List<String> downloadQualityFallbackChain(String requestedQuality) {
  final normalized = requestedQuality.trim().toLowerCase();
  final requestedRank = downloadQualityRank(normalized);
  if (requestedRank < 0) {
    return const ['128k'];
  }
  final chain = <String>[];
  if (!_kFallbackOrderDesc.contains(normalized)) {
    chain.add(normalized);
  }
  for (final tier in _kFallbackOrderDesc) {
    if (downloadQualityRank(tier) <= requestedRank) {
      chain.add(tier);
    }
  }
  return chain.isEmpty ? const ['128k'] : chain;
}

/// Canonical primary key for downloaded tracks across collections: `${source}:${musicId || id}`.
String buildTrackKey(MusicTrack track) {
  final platformId = track.musicId.trim().isNotEmpty
      ? track.musicId.trim()
      : track.id.trim();
  return '${track.source}:$platformId';
}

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

MusicTrack _decodeTrackSnapshot(
  String trackJson, {
  required String fallbackSource,
  required String fallbackId,
  String fallbackName = '',
  String fallbackSinger = '',
  String? fallbackInterval,
  String fallbackAlbumName = '',
}) {
  try {
    final decoded = jsonDecode(trackJson);
    if (decoded is Map) {
      return MusicTrack.fromCatalogJson(
        Map<String, dynamic>.from(decoded),
        fallbackSource,
      );
    }
  } catch (_) {}
  return MusicTrack(
    id: fallbackId,
    name: fallbackName,
    singer: fallbackSinger,
    source: fallbackSource,
    musicId: fallbackId,
    interval: fallbackInterval,
    albumName: fallbackAlbumName,
  );
}

List<String> _decodeStringList(Object? raw) {
  if (raw == null) return const [];
  try {
    final decoded = jsonDecode(raw.toString());
    if (decoded is List) {
      return decoded.map((e) => e.toString()).where((e) => e.isNotEmpty).toList();
    }
  } catch (_) {}
  return const [];
}

class DownloadedTrackRecord {
  const DownloadedTrackRecord({
    required this.trackKey,
    required this.musicId,
    required this.source,
    required this.name,
    required this.singer,
    required this.trackJson,
    required this.isSingle,
    required this.requestedQuality,
    required this.actualQuality,
    required this.audioFileKey,
    required this.audioExt,
    required this.audioSizeBytes,
    required this.downloadedAt,
    required this.updatedAt,
    this.albumName,
    this.interval,
    this.coverFileKey,
    this.coverUrl,
    this.hasLyric = false,
    this.singleAddedAt,
  });

  final String trackKey;
  final String musicId;
  final String source;
  final String name;
  final String singer;
  final String? albumName;
  final String? interval;
  final String trackJson;
  final bool isSingle;
  final String requestedQuality;
  final String actualQuality;
  final String audioFileKey;
  final String audioExt;
  final int audioSizeBytes;
  final String? coverFileKey;
  final String? coverUrl;
  final bool hasLyric;
  final int? singleAddedAt;
  final int downloadedAt;
  final int updatedAt;

  MusicTrack toMusicTrack() {
    final decoded = _decodeTrackSnapshot(
      trackJson,
      fallbackSource: source,
      fallbackId: musicId,
      fallbackName: name,
      fallbackSinger: singer,
      fallbackInterval: interval,
      fallbackAlbumName: albumName ?? '',
    );
    final existingPic = decoded.picUrl?.trim();
    final fallbackPic = coverUrl?.trim();
    if ((existingPic == null || existingPic.isEmpty) &&
        fallbackPic != null &&
        fallbackPic.isNotEmpty) {
      return decoded.copyWith(picUrl: fallbackPic);
    }
    return decoded;
  }

  DownloadedTrackRecord copyWith({
    bool? isSingle,
    String? requestedQuality,
    String? actualQuality,
    String? audioFileKey,
    String? audioExt,
    int? audioSizeBytes,
    String? coverFileKey,
    String? coverUrl,
    bool? hasLyric,
    int? singleAddedAt,
    int? downloadedAt,
    int? updatedAt,
  }) {
    return DownloadedTrackRecord(
      trackKey: trackKey,
      musicId: musicId,
      source: source,
      name: name,
      singer: singer,
      albumName: albumName,
      interval: interval,
      trackJson: trackJson,
      isSingle: isSingle ?? this.isSingle,
      requestedQuality: requestedQuality ?? this.requestedQuality,
      actualQuality: actualQuality ?? this.actualQuality,
      audioFileKey: audioFileKey ?? this.audioFileKey,
      audioExt: audioExt ?? this.audioExt,
      audioSizeBytes: audioSizeBytes ?? this.audioSizeBytes,
      coverFileKey: coverFileKey ?? this.coverFileKey,
      coverUrl: coverUrl ?? this.coverUrl,
      hasLyric: hasLyric ?? this.hasLyric,
      singleAddedAt: singleAddedAt ?? this.singleAddedAt,
      downloadedAt: downloadedAt ?? this.downloadedAt,
      updatedAt: updatedAt ?? this.updatedAt,
    );
  }

  factory DownloadedTrackRecord.fromDbRow(Map<String, Object?> row) {
    return DownloadedTrackRecord(
      trackKey: row['track_key'].toString(),
      musicId: row['music_id'].toString(),
      source: row['source'].toString(),
      name: row['name'].toString(),
      singer: row['singer'].toString(),
      albumName: row['album_name']?.toString(),
      interval: row['interval']?.toString(),
      trackJson: row['track_json'].toString(),
      isSingle: ((row['is_single'] as num?)?.toInt() ?? 0) != 0,
      requestedQuality: row['requested_quality'].toString(),
      actualQuality: row['actual_quality'].toString(),
      audioFileKey: row['audio_file_key'].toString(),
      audioExt: row['audio_ext'].toString(),
      audioSizeBytes: (row['audio_size_bytes'] as num?)?.toInt() ?? 0,
      coverFileKey: row['cover_file_key']?.toString(),
      coverUrl: row['cover_url']?.toString(),
      hasLyric: ((row['has_lyric'] as num?)?.toInt() ?? 0) != 0,
      singleAddedAt: (row['single_added_at'] as num?)?.toInt(),
      downloadedAt: (row['downloaded_at'] as num?)?.toInt() ?? 0,
      updatedAt: (row['updated_at'] as num?)?.toInt() ?? 0,
    );
  }
}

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
    this.coverUrl,
    this.completedCount = 0,
    this.failedCount = 0,
    this.totalSizeBytes = 0,
  });

  final String collectionId;

  /// `'user' | 'online' | 'chart'`
  final String kind;
  final String sourceListId;
  final String? sourcePlatform;
  final String name;
  final String? author;
  final String? description;
  final String? coverFileKey;
  final String? coverUrl;
  final String preferredQuality;
  final bool autoSync;
  final int totalCount;
  final int createdAt;
  final int updatedAt;

  /// Computed aggregate fields populated by `getOverview()` / `getCollection()`.
  final int completedCount;
  final int failedCount;
  final int totalSizeBytes;

  factory DownloadCollectionRecord.fromDbRow(Map<String, Object?> row) {
    return DownloadCollectionRecord(
      collectionId: row['collection_id'].toString(),
      kind: row['kind'].toString(),
      sourceListId: row['source_list_id'].toString(),
      sourcePlatform: row['source_platform']?.toString(),
      name: row['name'].toString(),
      author: row['author']?.toString(),
      description: row['description']?.toString(),
      coverFileKey: row['cover_file_key']?.toString(),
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

class DownloadCollectionTrackRecord {
  const DownloadCollectionTrackRecord({
    required this.collectionId,
    required this.trackKey,
    required this.position,
    required this.trackJson,
    required this.status,
    required this.addedAt,
    this.downloadedTrack,
  });

  final String collectionId;
  final String trackKey;
  final int position;
  final String trackJson;
  final DownloadTaskStatus status;
  final int addedAt;
  final DownloadedTrackRecord? downloadedTrack;

  MusicTrack toMusicTrack() {
    final sep = trackKey.indexOf(':');
    final src = sep > 0 ? trackKey.substring(0, sep) : 'wy';
    final id = sep > 0 ? trackKey.substring(sep + 1) : trackKey;
    return _decodeTrackSnapshot(
      trackJson,
      fallbackSource: src,
      fallbackId: id,
    );
  }

  factory DownloadCollectionTrackRecord.fromDbRow(
    Map<String, Object?> row, {
    DownloadedTrackRecord? downloadedTrack,
  }) {
    return DownloadCollectionTrackRecord(
      collectionId: row['collection_id'].toString(),
      trackKey: row['track_key'].toString(),
      position: (row['position'] as num?)?.toInt() ?? 0,
      trackJson: row['track_json'].toString(),
      status: DownloadTaskStatus.fromValue(row['status']?.toString()),
      addedAt: (row['added_at'] as num?)?.toInt() ?? 0,
      downloadedTrack: downloadedTrack,
    );
  }
}

class DownloadTaskRecord {
  const DownloadTaskRecord({
    required this.taskId,
    required this.trackKey,
    required this.musicId,
    required this.source,
    required this.name,
    required this.singer,
    required this.trackJson,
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
  final String musicId;
  final String source;
  final String name;
  final String singer;
  final String trackJson;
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

  double get progress =>
      totalBytes > 0 ? (progressBytes / totalBytes).clamp(0.0, 1.0) : 0.0;

  MusicTrack toMusicTrack() => _decodeTrackSnapshot(
        trackJson,
        fallbackSource: source,
        fallbackId: musicId,
        fallbackName: name,
        fallbackSinger: singer,
      );

  factory DownloadTaskRecord.fromDbRow(Map<String, Object?> row) {
    return DownloadTaskRecord(
      taskId: row['task_id'].toString(),
      trackKey: row['track_key'].toString(),
      musicId: row['music_id'].toString(),
      source: row['source'].toString(),
      name: row['name'].toString(),
      singer: row['singer'].toString(),
      trackJson: row['track_json'].toString(),
      requestedQuality: row['requested_quality'].toString(),
      targetSingle: ((row['target_single'] as num?)?.toInt() ?? 0) != 0,
      targetCollections: _decodeStringList(row['target_collections']),
      status: DownloadTaskStatus.fromValue(row['status']?.toString()),
      progressBytes: (row['progress_bytes'] as num?)?.toInt() ?? 0,
      totalBytes: (row['total_bytes'] as num?)?.toInt() ?? 0,
      errorMessage: row['error_message']?.toString(),
      retryCount: (row['retry_count'] as num?)?.toInt() ?? 0,
      allowCellular: ((row['allow_cellular'] as num?)?.toInt() ?? 0) != 0,
      createdAt: (row['created_at'] as num?)?.toInt() ?? 0,
      updatedAt: (row['updated_at'] as num?)?.toInt() ?? 0,
    );
  }
}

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
