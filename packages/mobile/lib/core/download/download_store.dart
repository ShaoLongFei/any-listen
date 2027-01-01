import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart';

import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'download_models.dart';

/// Transactional persistence layer and reference-counted file GC for offline downloads.
///
/// Backed by normalized v1 tables in `app.sqlite`:
/// - `tracks` (canonical shared master table; NO `ON DELETE CASCADE` on `tracks`)
/// - `downloaded_tracks` (FK -> `tracks`, with `cover_size_bytes` for pure-SQL accounting)
/// - `download_collections` + `download_collection_tracks` (FK -> `tracks`)
/// - `download_tasks` + `download_task_targets` (FK `ON DELETE CASCADE`, zero JSON arrays)
class DownloadStore {
  DownloadStore({
    required this.db,
    required this.downloadsRootDir,
  });

  final MobileDatabase db;
  final Directory downloadsRootDir;

  Database get _sql => db.appDb;

  Directory get audioDir => Directory(p.join(downloadsRootDir.path, 'audio'));
  Directory get coversDir => Directory(p.join(downloadsRootDir.path, 'covers'));

  void _validateFileKey(String fileKey) {
    if (fileKey.isEmpty ||
        fileKey == '.' ||
        fileKey == '..' ||
        fileKey.contains('/') ||
        fileKey.contains('\\')) {
      throw ArgumentError.value(fileKey, 'fileKey', 'Invalid download file key');
    }
  }

  File audioFileFor(String fileKey) {
    _validateFileKey(fileKey);
    return File(p.join(audioDir.path, fileKey));
  }

  File coverFileFor(String fileKey) {
    _validateFileKey(fileKey);
    return File(p.join(coversDir.path, fileKey));
  }

  int coverFileSizeBytes(String? fileKey) {
    if (fileKey == null || fileKey.isEmpty) return 0;
    try {
      final f = coverFileFor(fileKey);
      return f.existsSync() ? f.lengthSync() : 0;
    } catch (_) {
      return 0;
    }
  }

  // ---- Settings & Lyrics Boundary ----

  bool getWifiOnlyEnabled({String settingKey = 'download_wifi_only'}) {
    return db.getBoolSetting(settingKey, defaultValue: false);
  }

  void setWifiOnlyEnabled(
    bool enabled, {
    String settingKey = 'download_wifi_only',
  }) {
    db.setBoolSetting(settingKey, enabled);
  }

  bool hasDownloadedLyric(String trackId) {
    return db.getDownloadedLyric(trackId) != null;
  }

  void saveDownloadedLyric(
    String trackId, {
    required String name,
    required String singer,
    String? interval,
    required String lyric,
    String? tlyric,
    String? rlyric,
    String? awlyric,
  }) {
    db.saveDownloadedLyric(
      trackId,
      name: name,
      singer: singer,
      interval: interval,
      lyric: lyric,
      tlyric: tlyric,
      rlyric: rlyric,
      awlyric: awlyric,
    );
  }

  void deleteDownloadedLyric(String trackId) {
    db.deleteDownloadedLyric(trackId);
  }

  // ---- Directories & File Boundary ----

  void ensureDirectories() {
    if (!audioDir.existsSync()) {
      audioDir.createSync(recursive: true);
    }
    if (!coversDir.existsSync()) {
      coversDir.createSync(recursive: true);
    }
  }

  void cleanupPartFiles() {
    _cleanupPartFilesInDir(audioDir);
    _cleanupPartFilesInDir(coversDir);
  }

  void _cleanupPartFilesInDir(Directory dir) {
    if (!dir.existsSync()) return;
    try {
      for (final entity in dir.listSync()) {
        if (entity is File && entity.path.endsWith('.part')) {
          deleteFileBestEffort(entity);
        }
      }
    } catch (_) {}
  }

  bool audioFileExists(String audioFileKey) {
    if (audioFileKey.isEmpty) return false;
    try {
      final file = audioFileFor(audioFileKey);
      return file.existsSync() && file.lengthSync() > 0;
    } catch (_) {
      return false;
    }
  }

  bool coverFileExists(String coverFileKey) {
    if (coverFileKey.isEmpty) return false;
    try {
      final file = coverFileFor(coverFileKey);
      return file.existsSync() && file.lengthSync() > 0;
    } catch (_) {
      return false;
    }
  }

  void deleteFileBestEffort(File? file) {
    if (file == null) return;
    try {
      if (file.existsSync()) file.deleteSync();
    } catch (_) {}
  }

  void deleteUnreferencedCoverBestEffort(String? coverFileKey) {
    if (coverFileKey == null || coverFileKey.isEmpty) return;
    try {
      if (!isCoverKeyReferenced(coverFileKey)) {
        deleteFileBestEffort(coverFileFor(coverFileKey));
      }
    } catch (_) {}
  }

  T _runInTransaction<T>(T Function() action) {
    _sql.execute('BEGIN TRANSACTION');
    try {
      final result = action();
      _sql.execute('COMMIT');
      return result;
    } catch (_) {
      _sql.execute('ROLLBACK');
      rethrow;
    }
  }

  bool _isAudioKeyReferenced(String audioFileKey) {
    return _sql.select(
      'SELECT 1 FROM downloaded_tracks WHERE audio_file_key = ? LIMIT 1',
      [audioFileKey],
    ).isNotEmpty;
  }

  bool isCoverKeyReferenced(String coverFileKey) =>
      _isCoverKeyReferenced(coverFileKey);

  bool _isCoverKeyReferenced(String coverFileKey) {
    final inTracks = _sql.select(
      'SELECT 1 FROM downloaded_tracks WHERE cover_file_key = ? LIMIT 1',
      [coverFileKey],
    ).isNotEmpty;
    if (inTracks) return true;
    return _sql.select(
      'SELECT 1 FROM download_collections WHERE cover_file_key = ? LIMIT 1',
      [coverFileKey],
    ).isNotEmpty;
  }

  void _deleteFilesBestEffort(
    Iterable<String> audioKeys,
    Iterable<String> coverKeys,
  ) {
    for (final key in audioKeys) {
      try {
        final file = audioFileFor(key);
        if (file.existsSync()) file.deleteSync();
      } catch (_) {}
    }
    for (final key in coverKeys) {
      try {
        final file = coverFileFor(key);
        if (file.existsSync()) file.deleteSync();
      } catch (_) {}
    }
  }

  bool _gcTrackIfOrphaned(
    String trackKey,
    Set<String> orphanAudioKeys,
    Set<String> orphanCoverKeys,
  ) {
    final rows = _sql.select(
      'SELECT is_single, audio_file_key, cover_file_key FROM downloaded_tracks WHERE track_key = ? LIMIT 1',
      [trackKey],
    );
    if (rows.isEmpty) return false;
    final row = rows.first;
    final isSingle = ((row['is_single'] as num?)?.toInt() ?? 0) != 0;
    if (isSingle) return false;

    final refRows = _sql.select(
      'SELECT COUNT(*) AS cnt FROM download_collection_tracks WHERE track_key = ?',
      [trackKey],
    );
    final refCount = (refRows.first['cnt'] as num?)?.toInt() ?? 0;
    if (refCount > 0) return false;

    final audioKey = row['audio_file_key']?.toString();
    final coverKey = row['cover_file_key']?.toString();

    _sql.execute('DELETE FROM downloaded_tracks WHERE track_key = ?', [trackKey]);
    _sql.execute('DELETE FROM asset_pool_refs WHERE track_key = ?', [trackKey]);
    db.deleteDownloadedLyric(trackKey);

    if (audioKey != null &&
        audioKey.isNotEmpty &&
        !_isAudioKeyReferenced(audioKey)) {
      orphanAudioKeys.add(audioKey);
    }
    if (coverKey != null &&
        coverKey.isNotEmpty &&
        !_isCoverKeyReferenced(coverKey)) {
      orphanCoverKeys.add(coverKey);
    }
    return true;
  }

  void _pruneOrphanedTasks({String? trackKey}) {
    if (trackKey != null) {
      _sql.execute(
        '''
        DELETE FROM download_tasks
        WHERE track_key = ?
          AND target_single = 0
          AND NOT EXISTS (
            SELECT 1 FROM download_task_targets dtt
            WHERE dtt.task_id = download_tasks.task_id
          )
        ''',
        [trackKey],
      );
    } else {
      _sql.execute('''
        DELETE FROM download_tasks
        WHERE target_single = 0
          AND NOT EXISTS (
            SELECT 1 FROM download_task_targets dtt
            WHERE dtt.task_id = download_tasks.task_id
          )
      ''');
    }
  }

  void _stripCollectionFromTasks(String collectionId, {String? trackKey}) {
    final affectedRows = trackKey == null
        ? _sql.select(
            'SELECT task_id FROM download_task_targets WHERE collection_id = ?',
            [collectionId],
          )
        : _sql.select(
            '''
            SELECT dtt.task_id
            FROM download_task_targets dtt
            JOIN download_tasks dt ON dt.task_id = dtt.task_id
            WHERE dtt.collection_id = ? AND dt.track_key = ?
            ''',
            [collectionId, trackKey],
          );
    if (affectedRows.isEmpty) return;

    final affectedIds = affectedRows.map((r) => r['task_id'].toString()).toSet();
    if (trackKey == null) {
      _sql.execute(
        'DELETE FROM download_task_targets WHERE collection_id = ?',
        [collectionId],
      );
    } else {
      _sql.execute(
        '''
        DELETE FROM download_task_targets
        WHERE collection_id = ?
          AND task_id IN (SELECT task_id FROM download_tasks WHERE track_key = ?)
        ''',
        [collectionId, trackKey],
      );
    }
    for (final taskId in affectedIds) {
      _sql.execute(
        '''
        DELETE FROM download_tasks
        WHERE task_id = ?
          AND target_single = 0
          AND NOT EXISTS (
            SELECT 1 FROM download_task_targets dtt
            WHERE dtt.task_id = download_tasks.task_id
          )
        ''',
        [taskId],
      );
    }
  }

  // ---- SQL Select Helpers ----

  static const String _trackColumnsAliased = '''
    t.track_key AS t_track_key,
    t.platform AS t_platform,
    t.platform_ref_json AS t_platform_ref_json,
    t.name AS t_name,
    t.singer AS t_singer,
    t.album_name AS t_album_name,
    t.duration_ms AS t_duration_ms,
    t.cover_url AS t_cover_url,
    t.year AS t_year,
    t.track_no AS t_track_no,
    t.disc_no AS t_disc_no,
    t.qualities_json AS t_qualities_json,
    t.is_preview AS t_is_preview
  ''';

  static MusicTrack _trackFromAliasedRow(Map<String, Object?> row) {
    return MusicTrack.fromTrackRow(<String, Object?>{
      'track_key': row['t_track_key'],
      'platform': row['t_platform'],
      'platform_ref_json': row['t_platform_ref_json'],
      'name': row['t_name'],
      'singer': row['t_singer'],
      'album_name': row['t_album_name'],
      'duration_ms': row['t_duration_ms'],
      'cover_url': row['t_cover_url'],
      'year': row['t_year'],
      'track_no': row['t_track_no'],
      'disc_no': row['t_disc_no'],
      'qualities_json': row['t_qualities_json'],
      'is_preview': row['t_is_preview'],
    });
  }

  static const String _collectionAggregateSelect = '''
    SELECT
      c.*,
      (SELECT COUNT(*) FROM download_collection_tracks dct
        WHERE dct.collection_id = c.collection_id AND dct.status = 'completed') AS completed_count,
      (SELECT COUNT(*) FROM download_collection_tracks dct
        WHERE dct.collection_id = c.collection_id AND dct.status = 'failed') AS failed_count,
      (SELECT COALESCE(SUM(dt.audio_size_bytes), 0)
         FROM download_collection_tracks dct
         JOIN downloaded_tracks dt ON dt.track_key = dct.track_key
        WHERE dct.collection_id = c.collection_id) AS total_size_bytes
    FROM download_collections c
  ''';

  // ---- Overview & Tracks ----

  DownloadOverviewSnapshot getOverview() {
    final singleRows = _sql.select(
      '''
      SELECT dt.*, $_trackColumnsAliased
      FROM downloaded_tracks dt
      JOIN tracks t ON t.track_key = dt.track_key
      WHERE dt.is_single = 1
      ORDER BY dt.single_added_at DESC, dt.downloaded_at DESC
      ''',
    );
    final collectionRows = _sql.select(
      '$_collectionAggregateSelect ORDER BY c.updated_at DESC',
    );
    return DownloadOverviewSnapshot(
      singles: singleRows
          .map(
            (r) => DownloadedTrackRecord.fromJoinedRow(
              r,
              track: _trackFromAliasedRow(r),
            ),
          )
          .toList(),
      collections:
          collectionRows.map(DownloadCollectionRecord.fromDbRow).toList(),
      tasks: listTasks(),
      totalBytes: totalDownloadBytes(),
    );
  }

  DownloadedTrackRecord? getDownloadedTrack(String trackKey) {
    final canonical = db.resolveCanonicalTrackKey(trackKey);
    final rows = _sql.select(
      '''
      SELECT dt.*, $_trackColumnsAliased
      FROM downloaded_tracks dt
      JOIN tracks t ON t.track_key = dt.track_key
      WHERE dt.track_key = ?
      LIMIT 1
      ''',
      [canonical],
    );
    if (rows.isEmpty) return null;
    final r = rows.first;
    return DownloadedTrackRecord.fromJoinedRow(
      r,
      track: _trackFromAliasedRow(r),
    );
  }

  List<DownloadedTrackRecord> listAllDownloadedTracks() {
    final rows = _sql.select(
      '''
      SELECT dt.*, $_trackColumnsAliased
      FROM downloaded_tracks dt
      JOIN tracks t ON t.track_key = dt.track_key
      ORDER BY dt.updated_at DESC, dt.downloaded_at DESC
      ''',
    );
    return rows
        .map(
          (r) => DownloadedTrackRecord.fromJoinedRow(
            r,
            track: _trackFromAliasedRow(r),
          ),
        )
        .toList();
  }

  /// Builds an in-memory `trackKey -> DownloadedTrackSummary` map for reactive UI read-models.
  Map<String, DownloadedTrackSummary> listDownloadedTrackSummaries() {
    final rows = _sql.select(
      '''
      SELECT dt.track_key, dt.actual_quality, dt.requested_quality,
             dt.audio_file_key, dt.audio_ext, dt.audio_size_bytes,
             dt.is_single, dt.cover_file_key, dt.cover_size_bytes,
             COALESCE(dt.cover_url, t.cover_url) AS effective_cover_url,
             dt.has_lyric
      FROM downloaded_tracks dt
      JOIN tracks t ON t.track_key = dt.track_key
      ''',
    );
    return <String, DownloadedTrackSummary>{
      for (final r in rows)
        r['track_key'].toString(): DownloadedTrackSummary(
          trackKey: r['track_key'].toString(),
          actualQuality: r['actual_quality'].toString(),
          requestedQuality: r['requested_quality'].toString(),
          audioFileKey: r['audio_file_key'].toString(),
          audioExt: r['audio_ext'].toString(),
          audioSizeBytes: (r['audio_size_bytes'] as num?)?.toInt() ?? 0,
          isSingle: ((r['is_single'] as num?)?.toInt() ?? 0) != 0,
          coverFileKey: r['cover_file_key']?.toString(),
          coverSizeBytes: (r['cover_size_bytes'] as num?)?.toInt() ?? 0,
          coverUrl: r['effective_cover_url']?.toString(),
          hasLyric: ((r['has_lyric'] as num?)?.toInt() ?? 0) != 0,
        ),
    };
  }

  void updateTrackCover(
    String trackKey, {
    String? coverFileKey,
    int? coverSizeBytes,
    String? coverUrl,
  }) {
    final canonical = db.resolveCanonicalTrackKey(trackKey);
    final sets = <String>[];
    final args = <Object?>[];
    if (coverFileKey != null && coverFileKey.isNotEmpty) {
      final resolvedSize = coverSizeBytes ?? coverFileSizeBytes(coverFileKey);
      sets.add('cover_file_key = ?');
      args.add(coverFileKey);
      sets.add('cover_size_bytes = ?');
      args.add(resolvedSize);
    }
    if (coverUrl != null && coverUrl.isNotEmpty) {
      sets.add('cover_url = ?');
      args.add(coverUrl);
    }
    if (sets.isEmpty) return;

    final orphanCovers = <String>{};
    _runInTransaction(() {
      final rows = _sql.select(
        'SELECT cover_file_key FROM downloaded_tracks WHERE track_key = ? LIMIT 1',
        [canonical],
      );
      if (rows.isEmpty) return;
      final oldCoverKey = rows.first['cover_file_key']?.toString();
      final now = DateTime.now().millisecondsSinceEpoch;

      sets.add('updated_at = ?');
      args.add(now);
      args.add(canonical);
      _sql.execute(
        'UPDATE downloaded_tracks SET ${sets.join(', ')} WHERE track_key = ?',
        args,
      );

      if (coverUrl != null && coverUrl.isNotEmpty) {
        db.updateTrackCover(canonical, coverUrl);
      }
      if (coverFileKey != null && coverFileKey.isNotEmpty) {
        final sz = coverSizeBytes ?? coverFileSizeBytes(coverFileKey);
        _sql.execute(
          "DELETE FROM asset_pool_refs WHERE kind = 'cover' AND track_key = ?",
          [canonical],
        );
        _sql.execute(
          '''
          INSERT OR REPLACE INTO asset_pool_refs (kind, file_key, track_key, size_bytes, created_at)
          VALUES ('cover', ?, ?, ?, ?)
          ''',
          [coverFileKey, canonical, sz, now],
        );
      }

      if (oldCoverKey != null &&
          oldCoverKey.isNotEmpty &&
          coverFileKey != null &&
          oldCoverKey != coverFileKey &&
          !_isCoverKeyReferenced(oldCoverKey)) {
        orphanCovers.add(oldCoverKey);
      }
    });

    _deleteFilesBestEffort(const {}, orphanCovers);
  }

  void upsertDownloadedTrack(DownloadedTrackRecord record) {
    final orphanAudioKeys = <String>{};
    final orphanCoverKeys = <String>{};
    final resolvedCoverSize = record.coverSizeBytes > 0
        ? record.coverSizeBytes
        : coverFileSizeBytes(record.coverFileKey);

    _runInTransaction(() {
      final canonicalKey = db.upsertTrack(
        record.coverUrl != null &&
                record.coverUrl!.trim().isNotEmpty &&
                (record.track.picUrl == null ||
                    record.track.picUrl!.trim().isEmpty)
            ? record.track.copyWith(picUrl: record.coverUrl)
            : record.track,
        nowMs: record.updatedAt,
      );

      final existingRows = _sql.select(
        'SELECT audio_file_key, cover_file_key FROM downloaded_tracks WHERE track_key = ? LIMIT 1',
        [canonicalKey],
      );
      final oldAudioKey = existingRows.isEmpty
          ? null
          : existingRows.first['audio_file_key']?.toString();
      final oldCoverKey = existingRows.isEmpty
          ? null
          : existingRows.first['cover_file_key']?.toString();

      _sql.execute(
        '''
        INSERT INTO downloaded_tracks (
          track_key, is_single, requested_quality, actual_quality,
          audio_file_key, audio_ext, audio_size_bytes,
          cover_file_key, cover_size_bytes, cover_url,
          has_lyric, single_added_at, downloaded_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(track_key) DO UPDATE SET
          is_single = CASE
            WHEN downloaded_tracks.is_single = 1 OR excluded.is_single = 1 THEN 1
            ELSE 0
          END,
          requested_quality = excluded.requested_quality,
          actual_quality = excluded.actual_quality,
          audio_file_key = excluded.audio_file_key,
          audio_ext = excluded.audio_ext,
          audio_size_bytes = excluded.audio_size_bytes,
          cover_file_key = COALESCE(excluded.cover_file_key, downloaded_tracks.cover_file_key),
          cover_size_bytes = CASE
            WHEN excluded.cover_file_key IS NOT NULL THEN excluded.cover_size_bytes
            ELSE downloaded_tracks.cover_size_bytes
          END,
          cover_url = COALESCE(excluded.cover_url, downloaded_tracks.cover_url),
          has_lyric = CASE
            WHEN downloaded_tracks.has_lyric = 1 OR excluded.has_lyric = 1 THEN 1
            ELSE 0
          END,
          single_added_at = COALESCE(downloaded_tracks.single_added_at, excluded.single_added_at),
          updated_at = excluded.updated_at
        ''',
        [
          canonicalKey,
          record.isSingle ? 1 : 0,
          record.requestedQuality,
          record.actualQuality,
          record.audioFileKey,
          record.audioExt,
          record.audioSizeBytes,
          record.coverFileKey,
          resolvedCoverSize,
          record.coverUrl,
          record.hasLyric ? 1 : 0,
          record.isSingle ? (record.singleAddedAt ?? record.downloadedAt) : null,
          record.downloadedAt,
          record.updatedAt,
        ],
      );

      // Update asset_pool_refs
      _sql.execute(
        "DELETE FROM asset_pool_refs WHERE kind = 'audio' AND track_key = ?",
        [canonicalKey],
      );
      _sql.execute(
        '''
        INSERT OR REPLACE INTO asset_pool_refs (kind, file_key, track_key, size_bytes, created_at)
        VALUES ('audio', ?, ?, ?, ?)
        ''',
        [record.audioFileKey, canonicalKey, record.audioSizeBytes, record.updatedAt],
      );
      if (record.coverFileKey != null && record.coverFileKey!.isNotEmpty) {
        _sql.execute(
          "DELETE FROM asset_pool_refs WHERE kind = 'cover' AND track_key = ?",
          [canonicalKey],
        );
        _sql.execute(
          '''
          INSERT OR REPLACE INTO asset_pool_refs (kind, file_key, track_key, size_bytes, created_at)
          VALUES ('cover', ?, ?, ?, ?)
          ''',
          [record.coverFileKey, canonicalKey, resolvedCoverSize, record.updatedAt],
        );
      }

      if (oldAudioKey != null &&
          oldAudioKey.isNotEmpty &&
          oldAudioKey != record.audioFileKey &&
          !_isAudioKeyReferenced(oldAudioKey)) {
        orphanAudioKeys.add(oldAudioKey);
      }
      if (oldCoverKey != null &&
          oldCoverKey.isNotEmpty &&
          record.coverFileKey != null &&
          oldCoverKey != record.coverFileKey &&
          !_isCoverKeyReferenced(oldCoverKey)) {
        orphanCoverKeys.add(oldCoverKey);
      }
    });

    _deleteFilesBestEffort(orphanAudioKeys, orphanCoverKeys);
  }

  int removeSingleTracks(List<String> trackKeys) {
    final uniqueKeys = trackKeys
        .where((k) => k.isNotEmpty)
        .map(db.resolveCanonicalTrackKey)
        .toSet();
    if (uniqueKeys.isEmpty) return 0;

    final orphanAudioKeys = <String>{};
    final orphanCoverKeys = <String>{};
    final now = DateTime.now().millisecondsSinceEpoch;
    var removedCount = 0;

    _runInTransaction(() {
      for (final trackKey in uniqueKeys) {
        _sql.execute(
          '''
          UPDATE download_tasks
          SET target_single = 0, updated_at = ?
          WHERE track_key = ? AND target_single = 1
          ''',
          [now, trackKey],
        );
        _pruneOrphanedTasks(trackKey: trackKey);

        _sql.execute(
          '''
          UPDATE downloaded_tracks
          SET is_single = 0, single_added_at = NULL, updated_at = ?
          WHERE track_key = ?
          ''',
          [now, trackKey],
        );
        if (_gcTrackIfOrphaned(trackKey, orphanAudioKeys, orphanCoverKeys)) {
          removedCount++;
        }
      }
    });

    _deleteFilesBestEffort(orphanAudioKeys, orphanCoverKeys);
    return removedCount;
  }

  // ---- Collections ----

  void upsertCollection(
    DownloadCollectionRecord col,
    List<DownloadCollectionTrackRecord> tracks,
  ) {
    final orphanCoverKeys = <String>{};
    final resolvedCoverSize = col.coverSizeBytes > 0
        ? col.coverSizeBytes
        : coverFileSizeBytes(col.coverFileKey);

    _runInTransaction(() {
      final existingRows = _sql.select(
        'SELECT cover_file_key FROM download_collections WHERE collection_id = ? LIMIT 1',
        [col.collectionId],
      );
      final oldCoverKey = existingRows.isEmpty
          ? null
          : existingRows.first['cover_file_key']?.toString();

      _sql.execute(
        '''
        INSERT INTO download_collections (
          collection_id, kind, source_list_id, source_platform, name, author,
          description, cover_file_key, cover_size_bytes, cover_url,
          preferred_quality, auto_sync, total_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(collection_id) DO UPDATE SET
          kind = excluded.kind,
          source_list_id = excluded.source_list_id,
          source_platform = excluded.source_platform,
          name = excluded.name,
          author = excluded.author,
          description = excluded.description,
          cover_file_key = COALESCE(excluded.cover_file_key, download_collections.cover_file_key),
          cover_size_bytes = CASE
            WHEN excluded.cover_file_key IS NOT NULL THEN excluded.cover_size_bytes
            ELSE download_collections.cover_size_bytes
          END,
          cover_url = COALESCE(excluded.cover_url, download_collections.cover_url),
          preferred_quality = excluded.preferred_quality,
          auto_sync = excluded.auto_sync,
          total_count = excluded.total_count,
          updated_at = excluded.updated_at
        ''',
        [
          col.collectionId,
          col.kind.wireValue,
          col.sourceListId,
          col.sourcePlatform,
          col.name,
          col.author,
          col.description,
          col.coverFileKey,
          resolvedCoverSize,
          col.coverUrl,
          col.preferredQuality,
          col.autoSync ? 1 : 0,
          col.totalCount,
          col.createdAt,
          col.updatedAt,
        ],
      );

      for (final trackRec in tracks) {
        final canonicalKey = db.upsertTrack(
          trackRec.track,
          nowMs: trackRec.addedAt,
        );
        _sql.execute(
          '''
          INSERT INTO download_collection_tracks (
            collection_id, track_key, position, status, added_at
          ) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(collection_id, track_key) DO UPDATE SET
            position = excluded.position,
            status = excluded.status
          ''',
          [
            col.collectionId,
            canonicalKey,
            trackRec.position,
            trackRec.status.value,
            trackRec.addedAt,
          ],
        );
      }

      if (oldCoverKey != null &&
          oldCoverKey.isNotEmpty &&
          col.coverFileKey != null &&
          oldCoverKey != col.coverFileKey &&
          !_isCoverKeyReferenced(oldCoverKey)) {
        orphanCoverKeys.add(oldCoverKey);
      }
    });

    _deleteFilesBestEffort(const {}, orphanCoverKeys);
  }

  DownloadCollectionRecord? getCollection(String collectionId) {
    final rows = _sql.select(
      '$_collectionAggregateSelect WHERE c.collection_id = ? LIMIT 1',
      [collectionId],
    );
    if (rows.isEmpty) return null;
    return DownloadCollectionRecord.fromDbRow(rows.first);
  }

  void updateCollectionMeta(
    String collectionId, {
    String? name,
    String? preferredQuality,
    bool? autoSync,
    int? totalCount,
    String? coverFileKey,
    int? coverSizeBytes,
    String? coverUrl,
  }) {
    final sets = <String>[];
    final args = <Object?>[];

    if (name != null) {
      sets.add('name = ?');
      args.add(name);
    }
    if (preferredQuality != null) {
      sets.add('preferred_quality = ?');
      args.add(preferredQuality);
    }
    if (autoSync != null) {
      sets.add('auto_sync = ?');
      args.add(autoSync ? 1 : 0);
    }
    if (totalCount != null) {
      sets.add('total_count = ?');
      args.add(totalCount);
    }
    if (coverFileKey != null) {
      final sz = coverSizeBytes ?? coverFileSizeBytes(coverFileKey);
      sets.add('cover_file_key = ?');
      args.add(coverFileKey);
      sets.add('cover_size_bytes = ?');
      args.add(sz);
    }
    if (coverUrl != null) {
      sets.add('cover_url = ?');
      args.add(coverUrl);
    }
    if (sets.isEmpty) return;

    final orphanCoverKeys = <String>{};
    _runInTransaction(() {
      final existingRows = _sql.select(
        'SELECT cover_file_key FROM download_collections WHERE collection_id = ? LIMIT 1',
        [collectionId],
      );
      if (existingRows.isEmpty) return;
      final oldCoverKey = existingRows.first['cover_file_key']?.toString();

      sets.add('updated_at = ?');
      args.add(DateTime.now().millisecondsSinceEpoch);
      args.add(collectionId);
      _sql.execute(
        'UPDATE download_collections SET ${sets.join(', ')} WHERE collection_id = ?',
        args,
      );

      if (oldCoverKey != null &&
          oldCoverKey.isNotEmpty &&
          coverFileKey != null &&
          oldCoverKey != coverFileKey &&
          !_isCoverKeyReferenced(oldCoverKey)) {
        orphanCoverKeys.add(oldCoverKey);
      }
    });

    _deleteFilesBestEffort(const {}, orphanCoverKeys);
  }

  List<DownloadCollectionTrackRecord> getCollectionTracks(String collectionId) {
    final rows = _sql.select(
      '''
      SELECT
        dct.collection_id,
        dct.track_key,
        dct.position,
        dct.status,
        dct.added_at,
        $_trackColumnsAliased,
        dt.track_key AS dt_track_key,
        dt.is_single AS dt_is_single,
        dt.requested_quality AS dt_requested_quality,
        dt.actual_quality AS dt_actual_quality,
        dt.audio_file_key AS dt_audio_file_key,
        dt.audio_ext AS dt_audio_ext,
        dt.audio_size_bytes AS dt_audio_size_bytes,
        dt.cover_file_key AS dt_cover_file_key,
        dt.cover_size_bytes AS dt_cover_size_bytes,
        dt.cover_url AS dt_cover_url,
        dt.has_lyric AS dt_has_lyric,
        dt.single_added_at AS dt_single_added_at,
        dt.downloaded_at AS dt_downloaded_at,
        dt.updated_at AS dt_updated_at
      FROM download_collection_tracks dct
      JOIN tracks t ON t.track_key = dct.track_key
      LEFT JOIN downloaded_tracks dt ON dt.track_key = dct.track_key
      WHERE dct.collection_id = ?
      ORDER BY dct.position ASC, dct.added_at ASC
      ''',
      [collectionId],
    );

    return rows.map((row) {
      final track = _trackFromAliasedRow(row);
      DownloadedTrackRecord? downloaded;
      if (row['dt_track_key'] != null) {
        downloaded = DownloadedTrackRecord.fromJoinedRow(
          <String, Object?>{
            'track_key': row['dt_track_key'],
            'is_single': row['dt_is_single'],
            'requested_quality': row['dt_requested_quality'],
            'actual_quality': row['dt_actual_quality'],
            'audio_file_key': row['dt_audio_file_key'],
            'audio_ext': row['dt_audio_ext'],
            'audio_size_bytes': row['dt_audio_size_bytes'],
            'cover_file_key': row['dt_cover_file_key'],
            'cover_size_bytes': row['dt_cover_size_bytes'],
            'cover_url': row['dt_cover_url'],
            'has_lyric': row['dt_has_lyric'],
            'single_added_at': row['dt_single_added_at'],
            'downloaded_at': row['dt_downloaded_at'],
            'updated_at': row['dt_updated_at'],
          },
          track: track,
        );
      }
      return DownloadCollectionTrackRecord(
        collectionId: row['collection_id'].toString(),
        trackKey: row['track_key'].toString(),
        position: (row['position'] as num?)?.toDouble() ?? 0.0,
        track: track,
        status: DownloadTaskStatus.fromValue(row['status']?.toString()),
        addedAt: (row['added_at'] as num?)?.toInt() ?? 0,
        downloadedTrack: downloaded,
      );
    }).toList();
  }

  void updateCollectionTrackStatus(
    String collectionId,
    String trackKey,
    DownloadTaskStatus status,
  ) {
    final canonical = db.resolveCanonicalTrackKey(trackKey);
    _sql.execute(
      '''
      UPDATE download_collection_tracks
      SET status = ?
      WHERE collection_id = ? AND track_key = ?
      ''',
      [status.value, collectionId, canonical],
    );
    if (_sql.updatedRows > 0) {
      _sql.execute(
        'UPDATE download_collections SET updated_at = ? WHERE collection_id = ?',
        [DateTime.now().millisecondsSinceEpoch, collectionId],
      );
    }
  }

  List<String> findAutoSyncCollectionIdsByUserListId(String userListId) {
    final rows = _sql.select(
      '''
      SELECT collection_id FROM download_collections
      WHERE kind = 'user' AND source_list_id = ? AND auto_sync = 1
      ''',
      [userListId],
    );
    return rows.map((r) => r['collection_id'].toString()).toList();
  }

  int removeCollection(String collectionId) {
    final orphanAudioKeys = <String>{};
    final orphanCoverKeys = <String>{};
    var gcCount = 0;

    _runInTransaction(() {
      final colRows = _sql.select(
        'SELECT cover_file_key FROM download_collections WHERE collection_id = ? LIMIT 1',
        [collectionId],
      );
      if (colRows.isEmpty) return;
      final colCoverKey = colRows.first['cover_file_key']?.toString();

      final affectedTracks = _sql
          .select(
            'SELECT track_key FROM download_collection_tracks WHERE collection_id = ?',
            [collectionId],
          )
          .map((r) => r['track_key'].toString())
          .toList();

      final affectedTaskIds = _sql
          .select(
            'SELECT task_id FROM download_task_targets WHERE collection_id = ?',
            [collectionId],
          )
          .map((r) => r['task_id'].toString())
          .toSet();

      // Deleting collection cascades `download_collection_tracks` and `download_task_targets`.
      _sql.execute(
        'DELETE FROM download_collections WHERE collection_id = ?',
        [collectionId],
      );
      for (final taskId in affectedTaskIds) {
        _sql.execute(
          '''
          DELETE FROM download_tasks
          WHERE task_id = ?
            AND target_single = 0
            AND NOT EXISTS (
              SELECT 1 FROM download_task_targets dtt
              WHERE dtt.task_id = download_tasks.task_id
            )
          ''',
          [taskId],
        );
      }

      for (final trackKey in affectedTracks) {
        if (_gcTrackIfOrphaned(trackKey, orphanAudioKeys, orphanCoverKeys)) {
          gcCount++;
        }
      }
      if (colCoverKey != null &&
          colCoverKey.isNotEmpty &&
          !_isCoverKeyReferenced(colCoverKey)) {
        orphanCoverKeys.add(colCoverKey);
      }
    });

    _deleteFilesBestEffort(orphanAudioKeys, orphanCoverKeys);
    return gcCount;
  }

  int detachTrackFromCollection(String collectionId, String trackKey) {
    final canonical = db.resolveCanonicalTrackKey(trackKey);
    final orphanAudioKeys = <String>{};
    final orphanCoverKeys = <String>{};
    var gcCount = 0;

    _runInTransaction(() {
      _sql.execute(
        'DELETE FROM download_collection_tracks WHERE collection_id = ? AND track_key = ?',
        [collectionId, canonical],
      );
      if (_sql.updatedRows > 0) {
        _sql.execute(
          '''
          UPDATE download_collections
          SET total_count = (
            SELECT COUNT(*) FROM download_collection_tracks WHERE collection_id = ?
          ),
          updated_at = ?
          WHERE collection_id = ?
          ''',
          [collectionId, DateTime.now().millisecondsSinceEpoch, collectionId],
        );
      }
      _stripCollectionFromTasks(collectionId, trackKey: canonical);
      if (_gcTrackIfOrphaned(canonical, orphanAudioKeys, orphanCoverKeys)) {
        gcCount++;
      }
    });

    _deleteFilesBestEffort(orphanAudioKeys, orphanCoverKeys);
    return gcCount;
  }

  // ---- Tasks (`download_tasks` + `download_task_targets`) ----

  List<String> _getTaskTargetCollections(String taskId) {
    final rows = _sql.select(
      'SELECT collection_id FROM download_task_targets WHERE task_id = ? ORDER BY rowid ASC',
      [taskId],
    );
    return rows.map((r) => r['collection_id'].toString()).toList();
  }

  void _insertTaskTargetsInTx(String taskId, Iterable<String> collectionIds) {
    for (final colId in collectionIds) {
      if (colId.isEmpty) continue;
      // Only attach targets whose collection row exists (FK guardrail).
      final exists = _sql.select(
        'SELECT 1 FROM download_collections WHERE collection_id = ? LIMIT 1',
        [colId],
      ).isNotEmpty;
      if (!exists) continue;
      _sql.execute(
        'INSERT OR IGNORE INTO download_task_targets (task_id, collection_id) VALUES (?, ?)',
        [taskId, colId],
      );
    }
  }

  DownloadTaskRecord _hydrateTaskRow(Map<String, Object?> row) {
    final taskId = row['task_id'].toString();
    return DownloadTaskRecord(
      taskId: taskId,
      trackKey: row['track_key'].toString(),
      track: _trackFromAliasedRow(row),
      requestedQuality: row['requested_quality'].toString(),
      targetSingle: ((row['target_single'] as num?)?.toInt() ?? 0) != 0,
      targetCollections: _getTaskTargetCollections(taskId),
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

  void upsertTask(DownloadTaskRecord task) {
    _runInTransaction(() {
      final canonicalKey = db.upsertTrack(task.track, nowMs: task.updatedAt);
      final existingRows = _sql.select(
        '''
        SELECT dt.*, $_trackColumnsAliased
        FROM download_tasks dt
        JOIN tracks t ON t.track_key = dt.track_key
        WHERE dt.track_key = ?
        LIMIT 1
        ''',
        [canonicalKey],
      );
      if (existingRows.isEmpty) {
        _sql.execute(
          '''
          INSERT INTO download_tasks (
            task_id, track_key, requested_quality, target_single, status,
            progress_bytes, total_bytes, error_message, retry_count,
            allow_cellular, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ''',
          [
            task.taskId,
            canonicalKey,
            task.requestedQuality,
            task.targetSingle ? 1 : 0,
            task.status.value,
            task.progressBytes,
            task.totalBytes,
            task.errorMessage,
            task.retryCount,
            task.allowCellular ? 1 : 0,
            task.createdAt,
            task.updatedAt,
          ],
        );
        _insertTaskTargetsInTx(task.taskId, task.targetCollections);
        return;
      }

      final existing = _hydrateTaskRow(existingRows.first);
      final mergedQuality = downloadQualityRank(task.requestedQuality) >
              downloadQualityRank(existing.requestedQuality)
          ? task.requestedQuality
          : existing.requestedQuality;
      final mergedSingle = existing.targetSingle || task.targetSingle;
      final mergedAllowCellular = existing.allowCellular || task.allowCellular;
      final resetFailed = existing.status == DownloadTaskStatus.failed;

      _sql.execute(
        '''
        UPDATE download_tasks SET
          requested_quality = ?,
          target_single = ?,
          status = ?,
          progress_bytes = ?,
          total_bytes = ?,
          error_message = ?,
          retry_count = ?,
          allow_cellular = ?,
          updated_at = ?
        WHERE task_id = ?
        ''',
        [
          mergedQuality,
          mergedSingle ? 1 : 0,
          resetFailed ? task.status.value : existing.status.value,
          resetFailed ? 0 : existing.progressBytes,
          resetFailed ? 0 : existing.totalBytes,
          resetFailed ? null : existing.errorMessage,
          resetFailed ? 0 : existing.retryCount,
          mergedAllowCellular ? 1 : 0,
          task.updatedAt,
          existing.taskId,
        ],
      );
      _insertTaskTargetsInTx(existing.taskId, task.targetCollections);
    });
  }

  void updateTaskProgress(
    String taskId, {
    required int progressBytes,
    int? totalBytes,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    if (totalBytes != null) {
      _sql.execute(
        '''
        UPDATE download_tasks
        SET progress_bytes = ?, total_bytes = ?, updated_at = ?
        WHERE task_id = ?
        ''',
        [progressBytes, totalBytes, now, taskId],
      );
    } else {
      _sql.execute(
        '''
        UPDATE download_tasks
        SET progress_bytes = ?, updated_at = ?
        WHERE task_id = ?
        ''',
        [progressBytes, now, taskId],
      );
    }
  }

  void updateTaskStatus(
    String taskId,
    DownloadTaskStatus status, {
    String? errorMessage,
    int? retryCount,
    bool? allowCellular,
    bool clearError = false,
  }) {
    final sets = <String>['status = ?', 'updated_at = ?'];
    final args = <Object?>[status.value, DateTime.now().millisecondsSinceEpoch];

    if (clearError) {
      sets.add('error_message = NULL');
    } else if (errorMessage != null) {
      sets.add('error_message = ?');
      args.add(errorMessage);
    }
    if (retryCount != null) {
      sets.add('retry_count = ?');
      args.add(retryCount);
    }
    if (allowCellular != null) {
      sets.add('allow_cellular = ?');
      args.add(allowCellular ? 1 : 0);
    }
    args.add(taskId);

    _sql.execute(
      'UPDATE download_tasks SET ${sets.join(', ')} WHERE task_id = ?',
      args,
    );
  }

  void deleteTask(String taskId) {
    _sql.execute('DELETE FROM download_tasks WHERE task_id = ?', [taskId]);
  }

  DownloadTaskRecord? findTaskByTrackKey(String trackKey) {
    final canonical = db.resolveCanonicalTrackKey(trackKey);
    final rows = _sql.select(
      '''
      SELECT dt.*, $_trackColumnsAliased
      FROM download_tasks dt
      JOIN tracks t ON t.track_key = dt.track_key
      WHERE dt.track_key = ?
      LIMIT 1
      ''',
      [canonical],
    );
    if (rows.isEmpty) return null;
    return _hydrateTaskRow(rows.first);
  }

  List<DownloadTaskRecord> listTasks() {
    final rows = _sql.select(
      '''
      SELECT dt.*, $_trackColumnsAliased
      FROM download_tasks dt
      JOIN tracks t ON t.track_key = dt.track_key
      ORDER BY dt.created_at ASC, dt.rowid ASC
      ''',
    );
    return rows.map(_hydrateTaskRow).toList();
  }

  int resetInterruptedTasks({bool wifiOnly = false, bool hasWifi = true}) {
    final now = DateTime.now().millisecondsSinceEpoch;
    return _runInTransaction(() {
      if (wifiOnly && !hasWifi) {
        _sql.execute(
          '''
          UPDATE download_tasks
          SET status = CASE WHEN allow_cellular = 1 THEN 'queued' ELSE 'waiting_wifi' END,
              updated_at = ?
          WHERE status IN ('resolving', 'downloading')
          ''',
          [now],
        );
      } else {
        _sql.execute(
          '''
          UPDATE download_tasks
          SET status = 'queued', updated_at = ?
          WHERE status IN ('resolving', 'downloading')
          ''',
          [now],
        );
      }
      return _sql.updatedRows;
    });
  }

  // ---- Pure-SQL Storage Accounting (Zero Synchronous Disk Stat!) ----

  int totalDownloadedTrackCount() {
    final rows = _sql.select('SELECT COUNT(*) AS cnt FROM downloaded_tracks');
    if (rows.isEmpty) return 0;
    return (rows.first['cnt'] as num?)?.toInt() ?? 0;
  }

  /// Computes total deduplicated audio + cover bytes purely in SQL using stored
  /// `audio_size_bytes` and `cover_size_bytes` (zero synchronous `File.existsSync`/`lengthSync`).
  int totalDownloadBytes() {
    final audioRows = _sql.select(
      '''
      SELECT COALESCE(SUM(sz), 0) AS total_bytes FROM (
        SELECT MAX(audio_size_bytes) AS sz
        FROM downloaded_tracks
        GROUP BY audio_file_key
      )
      ''',
    );
    final audioBytes = (audioRows.first['total_bytes'] as num?)?.toInt() ?? 0;

    final coverRows = _sql.select(
      '''
      SELECT COALESCE(SUM(sz), 0) AS total_bytes FROM (
        SELECT cover_file_key, MAX(cover_size_bytes) AS sz
        FROM (
          SELECT cover_file_key, cover_size_bytes
            FROM downloaded_tracks
            WHERE cover_file_key IS NOT NULL AND cover_file_key != ''
          UNION ALL
          SELECT cover_file_key, cover_size_bytes
            FROM download_collections
            WHERE cover_file_key IS NOT NULL AND cover_file_key != ''
        )
        GROUP BY cover_file_key
      )
      ''',
    );
    final coverBytes = (coverRows.first['total_bytes'] as num?)?.toInt() ?? 0;
    return audioBytes + coverBytes;
  }
}
