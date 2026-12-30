import 'dart:convert';
import 'dart:io';

import 'package:any_listen_mobile/core/download/download_models.dart';
import 'package:any_listen_mobile/core/download/download_store.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart';

MusicTrack _track({
  required String id,
  required String source,
  required String musicId,
  required String name,
  String singer = 'Singer',
  String? picUrl,
}) {
  return MusicTrack(
    id: id,
    name: name,
    singer: singer,
    source: source,
    musicId: musicId,
    interval: '03:30',
    albumName: 'Album',
    picUrl: picUrl,
  );
}

DownloadedTrackRecord _downloaded({
  required MusicTrack track,
  required bool isSingle,
  required String audioFileKey,
  String audioExt = 'flac',
  int audioSizeBytes = 100,
  String requestedQuality = 'flac',
  String actualQuality = 'flac',
  String? coverFileKey,
  String? coverUrl,
  bool hasLyric = false,
  int? singleAddedAt,
  int downloadedAt = 1000,
  int updatedAt = 1000,
}) {
  return DownloadedTrackRecord(
    trackKey: buildTrackKey(track),
    musicId: track.musicId,
    source: track.source,
    name: track.name,
    singer: track.singer,
    albumName: track.albumName,
    interval: track.interval,
    trackJson: jsonEncode(track.toJson()),
    isSingle: isSingle,
    requestedQuality: requestedQuality,
    actualQuality: actualQuality,
    audioFileKey: audioFileKey,
    audioExt: audioExt,
    audioSizeBytes: audioSizeBytes,
    coverFileKey: coverFileKey,
    coverUrl: coverUrl,
    hasLyric: hasLyric,
    singleAddedAt: isSingle ? (singleAddedAt ?? downloadedAt) : null,
    downloadedAt: downloadedAt,
    updatedAt: updatedAt,
  );
}

void main() {
  late Directory tmpDir;
  late MobileDatabase db;
  late DownloadStore store;

  setUp(() {
    tmpDir = Directory.systemTemp.createTempSync('al_dl_store_');
    db = MobileDatabase.open(':memory:');
    store = DownloadStore(db: db, downloadsRootDir: tmpDir);
  });

  tearDown(() {
    db.close();
    if (tmpDir.existsSync()) {
      tmpDir.deleteSync(recursive: true);
    }
  });

  group('MobileDatabase v6 schema & migration', () {
    test('seeds v6 defaults and upgrades v5 database without overwriting user quality', () {
      expect(db.getSetting('db_version'), '6');
      expect(db.getSetting('preferred_quality'), '128k');
      expect(db.getSetting('download_wifi_only'), 'false');

      final dbPath = p.join(tmpDir.path, 'legacy_v5.sqlite');
      final legacy = sqlite3.open(dbPath);
      legacy.execute('''
        CREATE TABLE metadata (
          field_name TEXT NOT NULL UNIQUE ON CONFLICT REPLACE,
          field_value TEXT
        );
        INSERT INTO metadata (field_name, field_value) VALUES
          ('db_version', '5'),
          ('preferred_quality', '320k');
      ''');
      legacy.close();

      final upgraded = MobileDatabase.open(dbPath);
      addTearDown(upgraded.close);
      expect(upgraded.getSetting('db_version'), '6');
      expect(upgraded.getSetting('preferred_quality'), '320k');
      expect(upgraded.getSetting('download_wifi_only'), 'false');

      final tables = upgraded.rawDb
          .select("SELECT name FROM sqlite_master WHERE type = 'table'")
          .map((r) => r['name'].toString())
          .toSet();
      expect(
        tables,
        containsAll([
          'downloaded_tracks',
          'download_collections',
          'download_collection_tracks',
          'download_tasks',
        ]),
      );
    });

    test('downloaded lyric matches schema, can be deleted, and survives pruneExpiredCache', () {
      db.saveDownloadedLyric(
        'wy_1',
        name: 'A',
        singer: 'S',
        interval: '03:30',
        lyric: '[00:00.00]test',
        tlyric: '[00:00.00]译文',
        rlyric: '[00:00.00]roman',
      );
      db.rawDb.execute(
        '''
        INSERT INTO lyric (id, name, singer, interval, lyric, tlyric, rlyric, type, time)
        VALUES ('wy_1', 'A', 'S', '03:30', '[00:00.00]raw', NULL, NULL, 'raw', 0)
        ''',
      );
      db.rawDb.execute("UPDATE lyric SET time = 0 WHERE id = 'wy_1' AND type = 'downloaded'");

      db.pruneExpiredCache();

      final downloaded = db.getDownloadedLyric('wy_1');
      expect(downloaded, isNotNull);
      expect(downloaded!.lyric, '[00:00.00]test');
      expect(downloaded.tlyric, '[00:00.00]译文');
      expect(downloaded.rlyric, '[00:00.00]roman');

      final rawRows = db.rawDb.select(
        "SELECT 1 FROM lyric WHERE id = 'wy_1' AND type = 'raw'",
      );
      expect(rawRows, isEmpty);

      db.deleteDownloadedLyric('wy_1');
      expect(db.getDownloadedLyric('wy_1'), isNull);
    });
  });

  group('DownloadModels helpers', () {
    test('quality ranking, fallback chain, and buildTrackKey', () {
      expect(downloadQualityRank('128k'), lessThan(downloadQualityRank('320k')));
      expect(downloadQualityRank('320k'), lessThan(downloadQualityRank('flac')));
      expect(downloadQualityRank('flac'), lessThan(downloadQualityRank('flac24bit')));
      expect(downloadQualityRank('unknown'), -1);

      expect(
        downloadQualityFallbackChain('flac24bit'),
        ['flac24bit', 'flac', '320k', '128k'],
      );
      expect(downloadQualityFallbackChain('flac'), ['flac', '320k', '128k']);
      expect(downloadQualityFallbackChain('320k'), ['320k', '128k']);
      expect(downloadQualityFallbackChain('128k'), ['128k']);
      expect(downloadQualityFallbackChain('unknown'), ['128k']);

      expect(
        buildTrackKey(_track(id: 'wy_1', source: 'wy', musicId: '1', name: 'A')),
        'wy:1',
      );
      expect(
        buildTrackKey(_track(id: 'wy_fallback', source: 'wy', musicId: '', name: 'A')),
        'wy:wy_fallback',
      );
    });
  });

  group('DownloadStore paths, separation, and ref-count GC', () {
    test('audioFileFor and coverFileFor stay under root subdirectories and reject traversal', () {
      final audio = store.audioFileFor('aaaa.flac');
      final cover = store.coverFileFor('bbbb.jpg');
      expect(audio.path, p.join(tmpDir.path, 'audio', 'aaaa.flac'));
      expect(cover.path, p.join(tmpDir.path, 'covers', 'bbbb.jpg'));
      expect(() => store.audioFileFor('../evil.flac'), throwsArgumentError);
      expect(() => store.coverFileFor('nested/cover.jpg'), throwsArgumentError);
    });

    test('strict singles/playlists separation, ref-count file GC, and lyric exemption', () {
      final trackA = _track(id: 'wy_1', source: 'wy', musicId: '1', name: 'A');
      final trackB = _track(id: 'wy_2', source: 'wy', musicId: '2', name: 'B');

      final fileA = store.audioFileFor('aaaa.flac')
        ..createSync(recursive: true)
        ..writeAsBytesSync([1, 2, 3]);
      final fileB = store.audioFileFor('bbbb.mp3')
        ..createSync(recursive: true)
        ..writeAsBytesSync([4, 5, 6]);
      final coverA = store.coverFileFor('covera.jpg')
        ..createSync(recursive: true)
        ..writeAsBytesSync([10, 20]);
      final coverB = store.coverFileFor('coverb.jpg')
        ..createSync(recursive: true)
        ..writeAsBytesSync([30, 40, 50]);

      db.saveDownloadedLyric('wy_1', name: 'A', singer: 'S', lyric: '[00:00.00]lyricA');
      db.saveDownloadedLyric('wy_2', name: 'B', singer: 'S', lyric: '[00:00.00]lyricB');

      store.upsertDownloadedTrack(
        _downloaded(
          track: trackA,
          isSingle: true,
          audioFileKey: 'aaaa.flac',
          audioSizeBytes: 3,
          coverFileKey: 'covera.jpg',
          hasLyric: true,
          singleAddedAt: 2000,
        ),
      );
      // Re-upserting from a playlist must NOT clear isSingle=true
      store.upsertDownloadedTrack(
        _downloaded(
          track: trackA,
          isSingle: false,
          audioFileKey: 'aaaa.flac',
          audioSizeBytes: 3,
          hasLyric: false,
          downloadedAt: 2100,
        ),
      );
      store.upsertDownloadedTrack(
        _downloaded(
          track: trackB,
          isSingle: false,
          audioFileKey: 'bbbb.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 3,
          coverFileKey: 'coverb.jpg',
          hasLyric: true,
          downloadedAt: 2200,
        ),
      );

      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'user:love',
          kind: 'user',
          sourceListId: 'love',
          name: '我的收藏',
          preferredQuality: 'flac',
          autoSync: true,
          totalCount: 2,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'user:love',
            trackKey: 'wy:1',
            position: 0,
            trackJson: jsonEncode(trackA.toJson()),
            status: DownloadTaskStatus.completed,
            addedAt: 1000,
          ),
          DownloadCollectionTrackRecord(
            collectionId: 'user:love',
            trackKey: 'wy:2',
            position: 1,
            trackJson: jsonEncode(trackB.toJson()),
            status: DownloadTaskStatus.completed,
            addedAt: 1001,
          ),
        ],
      );

      expect(store.getOverview().singles.map((e) => e.trackKey), ['wy:1']);
      expect(store.getDownloadedTrack('wy:1')?.coverFileKey, 'covera.jpg');
      expect(store.getDownloadedTrack('wy:1')?.hasLyric, isTrue);
      // audio: 3 + 3 = 6; covers: 2 + 3 = 5
      expect(store.totalDownloadBytes(), 11);

      // Detaching wy:1 from playlist keeps fileA because isSingle=true
      store.detachTrackFromCollection('user:love', 'wy:1');
      expect(fileA.existsSync(), isTrue);
      expect(coverA.existsSync(), isTrue);
      expect(db.getDownloadedLyric('wy_1'), isNotNull);
      expect(store.getCollectionTracks('user:love').map((e) => e.trackKey), ['wy:2']);

      // Deleting playlist unlinks fileB, coverB, and wy_2 lyric, still keeps fileA
      store.removeCollection('user:love');
      expect(fileB.existsSync(), isFalse);
      expect(coverB.existsSync(), isFalse);
      expect(db.getDownloadedLyric('wy_2'), isNull);
      expect(fileA.existsSync(), isTrue);
      expect(coverA.existsSync(), isTrue);

      // Removing single unlinks fileA, coverA, and wy_1 lyric
      store.removeSingleTracks(['wy:1']);
      expect(fileA.existsSync(), isFalse);
      expect(coverA.existsSync(), isFalse);
      expect(db.getDownloadedLyric('wy_1'), isNull);
      expect(store.totalDownloadBytes(), 0);
    });

    test('quality upgrade deletes unreferenced old audio file and preserves shared cover', () {
      final track = _track(id: 'wy_10', source: 'wy', musicId: '10', name: 'Ten');
      final oldFile = store.audioFileFor('old.mp3')
        ..createSync(recursive: true)
        ..writeAsBytesSync([1, 2]);
      final newFile = store.audioFileFor('new.flac')
        ..createSync(recursive: true)
        ..writeAsBytesSync([1, 2, 3, 4, 5]);
      final sharedCover = store.coverFileFor('shared.jpg')
        ..createSync(recursive: true)
        ..writeAsBytesSync([7, 8, 9]);

      store.upsertDownloadedTrack(
        _downloaded(
          track: track,
          isSingle: true,
          audioFileKey: 'old.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 2,
          actualQuality: '320k',
          requestedQuality: '320k',
          coverFileKey: 'shared.jpg',
        ),
      );
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'online:wy:99',
          kind: 'online',
          sourceListId: '99',
          sourcePlatform: 'wy',
          name: 'Online List',
          coverFileKey: 'shared.jpg',
          preferredQuality: 'flac',
          autoSync: false,
          totalCount: 0,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        const [],
      );

      store.upsertDownloadedTrack(
        _downloaded(
          track: track,
          isSingle: true,
          audioFileKey: 'new.flac',
          audioExt: 'flac',
          audioSizeBytes: 5,
          actualQuality: 'flac',
          requestedQuality: 'flac',
          coverFileKey: 'shared.jpg',
          updatedAt: 2000,
        ),
      );
      expect(oldFile.existsSync(), isFalse);
      expect(newFile.existsSync(), isTrue);

      // Deleting track keeps sharedCover because online:wy:99 still uses it
      store.removeSingleTracks(['wy:10']);
      expect(newFile.existsSync(), isFalse);
      expect(sharedCover.existsSync(), isTrue);

      // Replacing collection cover deletes unreferenced old cover
      final newColCover = store.coverFileFor('newcol.jpg')
        ..createSync(recursive: true)
        ..writeAsBytesSync([1]);
      store.updateCollectionMeta('online:wy:99', coverFileKey: 'newcol.jpg');
      expect(sharedCover.existsSync(), isFalse);
      expect(newColCover.existsSync(), isTrue);
    });
  });

  group('DownloadStore collection metadata & auto-sync queries', () {
    test('getCollection, updateCollectionMeta, updateCollectionTrackStatus, findAutoSync', () {
      final track = _track(id: 'tx_7', source: 'tx', musicId: '7', name: 'Seven');
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'user:love',
          kind: 'user',
          sourceListId: 'love',
          name: 'My Love',
          preferredQuality: '320k',
          autoSync: true,
          totalCount: 1,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'user:love',
            trackKey: 'tx:7',
            position: 0,
            trackJson: jsonEncode(track.toJson()),
            status: DownloadTaskStatus.queued,
            addedAt: 1000,
          ),
        ],
      );
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'user:manual',
          kind: 'user',
          sourceListId: 'manual',
          name: 'Manual',
          preferredQuality: '128k',
          autoSync: false,
          totalCount: 0,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        const [],
      );
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'online:wy:love',
          kind: 'online',
          sourceListId: 'love',
          sourcePlatform: 'wy',
          name: 'Online Love',
          preferredQuality: 'flac',
          autoSync: false,
          totalCount: 0,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        const [],
      );

      expect(store.getCollection('missing'), isNull);
      expect(store.findAutoSyncCollectionIdsByUserListId('love'), ['user:love']);
      expect(store.findAutoSyncCollectionIdsByUserListId('manual'), isEmpty);

      store.updateCollectionMeta(
        'user:love',
        name: '我喜欢的音乐',
        preferredQuality: 'flac',
        totalCount: 2,
      );
      store.upsertDownloadedTrack(
        _downloaded(
          track: track,
          isSingle: false,
          audioFileKey: 'tx7.flac',
          audioSizeBytes: 512,
        ),
      );
      store.updateCollectionTrackStatus('user:love', 'tx:7', DownloadTaskStatus.completed);

      final col = store.getCollection('user:love')!;
      expect(col.name, '我喜欢的音乐');
      expect(col.preferredQuality, 'flac');
      expect(col.autoSync, isTrue);
      expect(col.totalCount, 2);
      expect(col.completedCount, 1);
      expect(col.failedCount, 0);
      expect(col.totalSizeBytes, 512);

      final tracks = store.getCollectionTracks('user:love');
      expect(tracks.single.status, DownloadTaskStatus.completed);
      expect(tracks.single.downloadedTrack?.audioFileKey, 'tx7.flac');
    });
  });

  group('DownloadStore tasks', () {
    test('merges duplicate trackKey tasks, updates progress/status, and resets interrupted tasks', () {
      final track = _track(id: 'wy_5', source: 'wy', musicId: '5', name: 'Five');
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 't1',
          trackKey: 'wy:5',
          musicId: '5',
          source: 'wy',
          name: 'Five',
          singer: 'Singer',
          trackJson: jsonEncode(track.toJson()),
          requestedQuality: '320k',
          targetSingle: false,
          targetCollections: const ['user:a'],
          status: DownloadTaskStatus.downloading,
          progressBytes: 50,
          totalBytes: 200,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );
      // Merge same trackKey with higher quality + single + another collection
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 't2',
          trackKey: 'wy:5',
          musicId: '5',
          source: 'wy',
          name: 'Five',
          singer: 'Singer',
          trackJson: jsonEncode(track.toJson()),
          requestedQuality: 'flac',
          targetSingle: true,
          targetCollections: const ['user:a', 'user:b'],
          status: DownloadTaskStatus.queued,
          progressBytes: 0,
          totalBytes: 0,
          allowCellular: true,
          createdAt: 1100,
          updatedAt: 1100,
        ),
      );

      final tasks = store.listTasks();
      expect(tasks, hasLength(1));
      expect(tasks.single.taskId, 't1');
      expect(tasks.single.requestedQuality, 'flac');
      expect(tasks.single.targetSingle, isTrue);
      expect(tasks.single.targetCollections, ['user:a', 'user:b']);
      expect(tasks.single.status, DownloadTaskStatus.downloading);
      expect(tasks.single.allowCellular, isTrue);

      store.updateTaskProgress('t1', progressBytes: 120, totalBytes: 240);
      expect(store.listTasks().single.progressBytes, 120);
      expect(store.listTasks().single.totalBytes, 240);

      // Add a paused task and a non-cellular resolving task
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'tp',
          trackKey: 'wy:6',
          musicId: '6',
          source: 'wy',
          name: 'Six',
          singer: 'Singer',
          trackJson: jsonEncode(_track(id: 'wy_6', source: 'wy', musicId: '6', name: 'Six').toJson()),
          requestedQuality: '128k',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.paused,
          createdAt: 1200,
          updatedAt: 1200,
        ),
      );
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'tr',
          trackKey: 'wy:7',
          musicId: '7',
          source: 'wy',
          name: 'Seven',
          singer: 'Singer',
          trackJson: jsonEncode(_track(id: 'wy_7', source: 'wy', musicId: '7', name: 'Seven').toJson()),
          requestedQuality: '128k',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.resolving,
          createdAt: 1300,
          updatedAt: 1300,
        ),
      );

      final reset = store.resetInterruptedTasks(wifiOnly: true, hasWifi: false);
      expect(reset, 2);
      final byId = {for (final t in store.listTasks()) t.taskId: t};
      expect(byId['t1']!.status, DownloadTaskStatus.queued); // allowCellular=true
      expect(byId['tr']!.status, DownloadTaskStatus.waitingWifi); // allowCellular=false
      expect(byId['tp']!.status, DownloadTaskStatus.paused);

      store.updateTaskStatus('t1', DownloadTaskStatus.failed, errorMessage: 'boom', retryCount: 1);
      expect(store.listTasks().firstWhere((t) => t.taskId == 't1').errorMessage, 'boom');

      store.deleteTask('tp');
      expect(store.listTasks().any((t) => t.taskId == 'tp'), isFalse);

      // Removing targets cleans up orphaned task entries
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'user:b',
          kind: 'user',
          sourceListId: 'b',
          name: 'B',
          preferredQuality: 'flac',
          autoSync: true,
          totalCount: 0,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        const [],
      );
      store.removeSingleTracks(['wy:7']);
      expect(store.listTasks().any((t) => t.taskId == 'tr'), isFalse);

      store.removeSingleTracks(['wy:5']);
      expect(store.listTasks().firstWhere((t) => t.taskId == 't1').targetSingle, isFalse);
      store.removeCollection('user:b');
      expect(
        store.listTasks().firstWhere((t) => t.taskId == 't1').targetCollections,
        ['user:a'],
      );
      store.detachTrackFromCollection('user:a', 'wy:5');
      expect(store.listTasks().any((t) => t.taskId == 't1'), isFalse);
    });
  });
}
