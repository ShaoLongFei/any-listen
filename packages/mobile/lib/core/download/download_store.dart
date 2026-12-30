import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart';

import '../storage/mobile_database.dart';
import 'download_models.dart';

/// Transactional persistence layer and reference-counted file GC for offline downloads.
class DownloadStore {
  DownloadStore({
    required this.db,
    required this.downloadsRootDir,
  });

  final MobileDatabase db;
  final Directory downloadsRootDir;

  Database get _sql => db.rawDb;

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

  // ---- Settings & Lyrics Boundary ----

  bool getWifiOnlyEnabled({String settingKey = 'download_wifi_only'}) {
    return db.getSetting(settingKey) == 'true';
  }

  void setWifiOnlyEnabled(
    bool enabled, {
    String settingKey = 'download_wifi_only',
  }) {
    db.setSetting(settingKey, enabled ? 'true' : 'false');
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
  }) {
    db.saveDownloadedLyric(
      trackId,
      name: name,
      singer: singer,
      interval: interval,
      lyric: lyric,
      tlyric: tlyric,
      rlyric: rlyric,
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

  String _lyricKeyForTrack(String trackKey, String trackJson) {
    try {
      final decoded = jsonDecode(trackJson);
      if (decoded is Map) {
        final id = decoded['id']?.toString().trim() ?? '';
        if (id.isNotEmpty) return id;
      }
    } catch (_) {}
    return trackKey;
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

  void _deleteFilesBestEffort(Iterable<String> audioKeys, Iterable<String> coverKeys) {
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
      'SELECT track_json, is_single, audio_file_key, cover_file_key FROM downloaded_tracks WHERE track_key = ? LIMIT 1',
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
    final trackJson = row['track_json']?.toString() ?? '{}';
    final lyricId = _lyricKeyForTrack(trackKey, trackJson);

    _sql.execute('DELETE FROM downloaded_tracks WHERE track_key = ?', [trackKey]);
    db.deleteDownloadedLyric(lyricId);

    if (audioKey != null && audioKey.isNotEmpty && !_isAudioKeyReferenced(audioKey)) {
      orphanAudioKeys.add(audioKey);
    }
    if (coverKey != null && coverKey.isNotEmpty && !_isCoverKeyReferenced(coverKey)) {
      orphanCoverKeys.add(coverKey);
    }
    return true;
  }

  void _stripCollectionFromTasks(String collectionId, {String? trackKey}) {
    final rows = trackKey == null
        ? _sql.select('SELECT task_id, target_single, target_collections FROM download_tasks')
        : _sql.select(
            'SELECT task_id, target_single, target_collections FROM download_tasks WHERE track_key = ?',
            [trackKey],
          );
    final now = DateTime.now().millisecondsSinceEpoch;
    for (final row in rows) {
      final rawTargets = row['target_collections']?.toString() ?? '[]';
      List<String> targets;
      try {
        final decoded = jsonDecode(rawTargets);
        targets = decoded is List ? decoded.map((e) => e.toString()).toList() : <String>[];
      } catch (_) {
        targets = <String>[];
      }
      if (!targets.contains(collectionId)) continue;
      targets.removeWhere((id) => id == collectionId);
      final targetSingle = ((row['target_single'] as num?)?.toInt() ?? 0) != 0;
      final taskId = row['task_id'].toString();
      if (!targetSingle && targets.isEmpty) {
        _sql.execute('DELETE FROM download_tasks WHERE task_id = ?', [taskId]);
      } else {
        _sql.execute(
          'UPDATE download_tasks SET target_collections = ?, updated_at = ? WHERE task_id = ?',
          [jsonEncode(targets), now, taskId],
        );
      }
    }
  }

  // ---- Overview & Tracks ----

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

  DownloadOverviewSnapshot getOverview() {
    final singleRows = _sql.select(
      '''
      SELECT * FROM downloaded_tracks
      WHERE is_single = 1
      ORDER BY single_added_at DESC, downloaded_at DESC
      ''',
    );
    final collectionRows = _sql.select(
      '$_collectionAggregateSelect ORDER BY c.updated_at DESC',
    );
    return DownloadOverviewSnapshot(
      singles: singleRows.map(DownloadedTrackRecord.fromDbRow).toList(),
      collections: collectionRows.map(DownloadCollectionRecord.fromDbRow).toList(),
      tasks: listTasks(),
      totalBytes: totalDownloadBytes(),
    );
  }

  DownloadedTrackRecord? getDownloadedTrack(String trackKey) {
    final rows = _sql.select(
      'SELECT * FROM downloaded_tracks WHERE track_key = ? LIMIT 1',
      [trackKey],
    );
    if (rows.isEmpty) return null;
    return DownloadedTrackRecord.fromDbRow(rows.first);
  }

  List<DownloadedTrackRecord> listAllDownloadedTracks() {
    final rows = _sql.select(
      'SELECT * FROM downloaded_tracks ORDER BY updated_at DESC, downloaded_at DESC',
    );
    return rows.map(DownloadedTrackRecord.fromDbRow).toList();
  }

  void updateTrackCover(
    String trackKey, {
    String? coverFileKey,
    String? coverUrl,
    String? trackJson,
  }) {
    final sets = <String>[];
    final args = <Object?>[];
    if (coverFileKey != null && coverFileKey.isNotEmpty) {
      sets.add('cover_file_key = ?');
      args.add(coverFileKey);
    }
    if (coverUrl != null && coverUrl.isNotEmpty) {
      sets.add('cover_url = ?');
      args.add(coverUrl);
    }
    if (trackJson != null && trackJson.isNotEmpty) {
      sets.add('track_json = ?');
      args.add(trackJson);
    }
    if (sets.isEmpty) return;

    final orphanCovers = <String>{};
    _runInTransaction(() {
      final rows = _sql.select(
        'SELECT cover_file_key FROM downloaded_tracks WHERE track_key = ? LIMIT 1',
        [trackKey],
      );
      if (rows.isEmpty) return;
      final oldCoverKey = rows.first['cover_file_key']?.toString();

      sets.add('updated_at = ?');
      args.add(DateTime.now().millisecondsSinceEpoch);
      args.add(trackKey);
      _sql.execute(
        'UPDATE downloaded_tracks SET ${sets.join(', ')} WHERE track_key = ?',
        args,
      );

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

    _runInTransaction(() {
      final existingRows = _sql.select(
        'SELECT audio_file_key, cover_file_key FROM downloaded_tracks WHERE track_key = ? LIMIT 1',
        [record.trackKey],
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
          track_key, music_id, source, name, singer, album_name, interval, track_json,
          is_single, requested_quality, actual_quality, audio_file_key, audio_ext,
          audio_size_bytes, cover_file_key, cover_url, has_lyric, single_added_at,
          downloaded_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(track_key) DO UPDATE SET
          music_id = excluded.music_id,
          source = excluded.source,
          name = excluded.name,
          singer = excluded.singer,
          album_name = excluded.album_name,
          interval = excluded.interval,
          track_json = excluded.track_json,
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
          cover_url = COALESCE(excluded.cover_url, downloaded_tracks.cover_url),
          has_lyric = CASE
            WHEN downloaded_tracks.has_lyric = 1 OR excluded.has_lyric = 1 THEN 1
            ELSE 0
          END,
          single_added_at = COALESCE(downloaded_tracks.single_added_at, excluded.single_added_at),
          updated_at = excluded.updated_at
        ''',
        [
          record.trackKey,
          record.musicId,
          record.source,
          record.name,
          record.singer,
          record.albumName,
          record.interval,
          record.trackJson,
          record.isSingle ? 1 : 0,
          record.requestedQuality,
          record.actualQuality,
          record.audioFileKey,
          record.audioExt,
          record.audioSizeBytes,
          record.coverFileKey,
          record.coverUrl,
          record.hasLyric ? 1 : 0,
          record.isSingle ? (record.singleAddedAt ?? record.downloadedAt) : null,
          record.downloadedAt,
          record.updatedAt,
        ],
      );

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
    final uniqueKeys = trackKeys.where((k) => k.isNotEmpty).toSet();
    if (uniqueKeys.isEmpty) return 0;

    final orphanAudioKeys = <String>{};
    final orphanCoverKeys = <String>{};
    final now = DateTime.now().millisecondsSinceEpoch;
    var removedCount = 0;

    _runInTransaction(() {
      for (final trackKey in uniqueKeys) {
        final taskRows = _sql.select(
          'SELECT task_id, target_collections FROM download_tasks WHERE track_key = ? AND target_single = 1',
          [trackKey],
        );
        for (final taskRow in taskRows) {
          final taskId = taskRow['task_id'].toString();
          final rawTargets = taskRow['target_collections']?.toString() ?? '[]';
          List<String> targets;
          try {
            final decoded = jsonDecode(rawTargets);
            targets = decoded is List ? decoded.map((e) => e.toString()).toList() : <String>[];
          } catch (_) {
            targets = <String>[];
          }
          if (targets.isEmpty) {
            _sql.execute('DELETE FROM download_tasks WHERE task_id = ?', [taskId]);
          } else {
            _sql.execute(
              'UPDATE download_tasks SET target_single = 0, updated_at = ? WHERE task_id = ?',
              [now, taskId],
            );
          }
        }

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
          description, cover_file_key, cover_url, preferred_quality, auto_sync,
          total_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(collection_id) DO UPDATE SET
          kind = excluded.kind,
          source_list_id = excluded.source_list_id,
          source_platform = excluded.source_platform,
          name = excluded.name,
          author = excluded.author,
          description = excluded.description,
          cover_file_key = COALESCE(excluded.cover_file_key, download_collections.cover_file_key),
          cover_url = COALESCE(excluded.cover_url, download_collections.cover_url),
          preferred_quality = excluded.preferred_quality,
          auto_sync = excluded.auto_sync,
          total_count = excluded.total_count,
          updated_at = excluded.updated_at
        ''',
        [
          col.collectionId,
          col.kind,
          col.sourceListId,
          col.sourcePlatform,
          col.name,
          col.author,
          col.description,
          col.coverFileKey,
          col.coverUrl,
          col.preferredQuality,
          col.autoSync ? 1 : 0,
          col.totalCount,
          col.createdAt,
          col.updatedAt,
        ],
      );

      for (final track in tracks) {
        _sql.execute(
          '''
          INSERT INTO download_collection_tracks (
            collection_id, track_key, position, track_json, status, added_at
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(collection_id, track_key) DO UPDATE SET
            position = excluded.position,
            track_json = excluded.track_json,
            status = excluded.status
          ''',
          [
            col.collectionId,
            track.trackKey,
            track.position,
            track.trackJson,
            track.status.value,
            track.addedAt,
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

    _deleteFilesBestEffort(const [], orphanCoverKeys);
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
      sets.add('cover_file_key = ?');
      args.add(coverFileKey);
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

    _deleteFilesBestEffort(const [], orphanCoverKeys);
  }

  List<DownloadCollectionTrackRecord> getCollectionTracks(String collectionId) {
    final rows = _sql.select(
      '''
      SELECT
        dct.collection_id,
        dct.track_key,
        dct.position,
        dct.track_json,
        dct.status,
        dct.added_at,
        dt.track_key AS dt_track_key,
        dt.music_id AS dt_music_id,
        dt.source AS dt_source,
        dt.name AS dt_name,
        dt.singer AS dt_singer,
        dt.album_name AS dt_album_name,
        dt.interval AS dt_interval,
        dt.track_json AS dt_track_json,
        dt.is_single AS dt_is_single,
        dt.requested_quality AS dt_requested_quality,
        dt.actual_quality AS dt_actual_quality,
        dt.audio_file_key AS dt_audio_file_key,
        dt.audio_ext AS dt_audio_ext,
        dt.audio_size_bytes AS dt_audio_size_bytes,
        dt.cover_file_key AS dt_cover_file_key,
        dt.cover_url AS dt_cover_url,
        dt.has_lyric AS dt_has_lyric,
        dt.single_added_at AS dt_single_added_at,
        dt.downloaded_at AS dt_downloaded_at,
        dt.updated_at AS dt_updated_at
      FROM download_collection_tracks dct
      LEFT JOIN downloaded_tracks dt ON dt.track_key = dct.track_key
      WHERE dct.collection_id = ?
      ORDER BY dct.position ASC, dct.added_at ASC
      ''',
      [collectionId],
    );

    return rows.map((row) {
      DownloadedTrackRecord? downloaded;
      if (row['dt_track_key'] != null) {
        downloaded = DownloadedTrackRecord.fromDbRow({
          'track_key': row['dt_track_key'],
          'music_id': row['dt_music_id'],
          'source': row['dt_source'],
          'name': row['dt_name'],
          'singer': row['dt_singer'],
          'album_name': row['dt_album_name'],
          'interval': row['dt_interval'],
          'track_json': row['dt_track_json'],
          'is_single': row['dt_is_single'],
          'requested_quality': row['dt_requested_quality'],
          'actual_quality': row['dt_actual_quality'],
          'audio_file_key': row['dt_audio_file_key'],
          'audio_ext': row['dt_audio_ext'],
          'audio_size_bytes': row['dt_audio_size_bytes'],
          'cover_file_key': row['dt_cover_file_key'],
          'cover_url': row['dt_cover_url'],
          'has_lyric': row['dt_has_lyric'],
          'single_added_at': row['dt_single_added_at'],
          'downloaded_at': row['dt_downloaded_at'],
          'updated_at': row['dt_updated_at'],
        });
      }
      return DownloadCollectionTrackRecord.fromDbRow(
        row,
        downloadedTrack: downloaded,
      );
    }).toList();
  }

  void updateCollectionTrackStatus(
    String collectionId,
    String trackKey,
    DownloadTaskStatus status,
  ) {
    _sql.execute(
      '''
      UPDATE download_collection_tracks
      SET status = ?
      WHERE collection_id = ? AND track_key = ?
      ''',
      [status.value, collectionId, trackKey],
    );
    if (_sql.updatedRows > 0) {
      _sql.execute(
        'UPDATE download_collections SET updated_at = ? WHERE collection_id = ?',
        [DateTime.now().millisecondsSinceEpoch, collectionId],
      );
    }
  }

  void updateCollectionTrackJson(
    String collectionId,
    String trackKey,
    String trackJson,
  ) {
    if (trackJson.isEmpty) return;
    _sql.execute(
      '''
      UPDATE download_collection_tracks
      SET track_json = ?
      WHERE collection_id = ? AND track_key = ?
      ''',
      [trackJson, collectionId, trackKey],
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

      _stripCollectionFromTasks(collectionId);
      _sql.execute(
        'DELETE FROM download_collection_tracks WHERE collection_id = ?',
        [collectionId],
      );
      _sql.execute(
        'DELETE FROM download_collections WHERE collection_id = ?',
        [collectionId],
      );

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
    final orphanAudioKeys = <String>{};
    final orphanCoverKeys = <String>{};
    var gcCount = 0;

    _runInTransaction(() {
      _sql.execute(
        'DELETE FROM download_collection_tracks WHERE collection_id = ? AND track_key = ?',
        [collectionId, trackKey],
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
      _stripCollectionFromTasks(collectionId, trackKey: trackKey);
      if (_gcTrackIfOrphaned(trackKey, orphanAudioKeys, orphanCoverKeys)) {
        gcCount++;
      }
    });

    _deleteFilesBestEffort(orphanAudioKeys, orphanCoverKeys);
    return gcCount;
  }

  // ---- Tasks ----

  void upsertTask(DownloadTaskRecord task) {
    _runInTransaction(() {
      final existingRows = _sql.select(
        'SELECT * FROM download_tasks WHERE track_key = ? LIMIT 1',
        [task.trackKey],
      );
      if (existingRows.isEmpty) {
        _sql.execute(
          '''
          INSERT INTO download_tasks (
            task_id, track_key, music_id, source, name, singer, track_json,
            requested_quality, target_single, target_collections, status,
            progress_bytes, total_bytes, error_message, retry_count,
            allow_cellular, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ''',
          [
            task.taskId,
            task.trackKey,
            task.musicId,
            task.source,
            task.name,
            task.singer,
            task.trackJson,
            task.requestedQuality,
            task.targetSingle ? 1 : 0,
            jsonEncode(task.targetCollections.toSet().toList()),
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
        return;
      }

      final existing = DownloadTaskRecord.fromDbRow(existingRows.first);
      final mergedQuality = downloadQualityRank(task.requestedQuality) >
              downloadQualityRank(existing.requestedQuality)
          ? task.requestedQuality
          : existing.requestedQuality;
      final mergedSingle = existing.targetSingle || task.targetSingle;
      final mergedCollections = <String>[
        ...existing.targetCollections,
        for (final id in task.targetCollections)
          if (!existing.targetCollections.contains(id)) id,
      ];
      final mergedAllowCellular = existing.allowCellular || task.allowCellular;
      final resetFailed = existing.status == DownloadTaskStatus.failed;

      _sql.execute(
        '''
        UPDATE download_tasks SET
          music_id = ?,
          source = ?,
          name = ?,
          singer = ?,
          track_json = ?,
          requested_quality = ?,
          target_single = ?,
          target_collections = ?,
          status = ?,
          progress_bytes = ?,
          total_bytes = ?,
          error_message = ?,
          retry_count = ?,
          allow_cellular = ?,
          updated_at = ?
        WHERE track_key = ?
        ''',
        [
          task.musicId,
          task.source,
          task.name,
          task.singer,
          task.trackJson,
          mergedQuality,
          mergedSingle ? 1 : 0,
          jsonEncode(mergedCollections),
          resetFailed ? task.status.value : existing.status.value,
          resetFailed ? 0 : existing.progressBytes,
          resetFailed ? 0 : existing.totalBytes,
          resetFailed ? null : existing.errorMessage,
          resetFailed ? 0 : existing.retryCount,
          mergedAllowCellular ? 1 : 0,
          task.updatedAt,
          task.trackKey,
        ],
      );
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
    final rows = _sql.select(
      'SELECT * FROM download_tasks WHERE track_key = ? LIMIT 1',
      [trackKey],
    );
    if (rows.isEmpty) return null;
    return DownloadTaskRecord.fromDbRow(rows.first);
  }

  List<DownloadTaskRecord> listTasks() {
    final rows = _sql.select(
      'SELECT * FROM download_tasks ORDER BY created_at ASC, rowid ASC',
    );
    return rows.map(DownloadTaskRecord.fromDbRow).toList();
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

  // ---- Storage Accounting ----

  int totalDownloadedTrackCount() {
    final rows = _sql.select('SELECT COUNT(*) AS cnt FROM downloaded_tracks');
    if (rows.isEmpty) return 0;
    return (rows.first['cnt'] as num?)?.toInt() ?? 0;
  }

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
    var total = (audioRows.first['total_bytes'] as num?)?.toInt() ?? 0;

    final coverRows = _sql.select(
      '''
      SELECT cover_file_key FROM downloaded_tracks WHERE cover_file_key IS NOT NULL
      UNION
      SELECT cover_file_key FROM download_collections WHERE cover_file_key IS NOT NULL
      ''',
    );
    for (final row in coverRows) {
      final key = row['cover_file_key']?.toString();
      if (key == null || key.isEmpty) continue;
      try {
        final file = coverFileFor(key);
        if (file.existsSync()) {
          total += file.lengthSync();
        }
      } catch (_) {}
    }
    return total;
  }
}
