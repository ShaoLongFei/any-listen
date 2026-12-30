import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:any_listen_mobile/core/download/download_enrichment_service.dart';
import 'package:any_listen_mobile/core/download/download_models.dart';
import 'package:any_listen_mobile/core/download/download_playlist_sync.dart';
import 'package:any_listen_mobile/core/download/download_scheduler.dart';
import 'package:any_listen_mobile/core/download/download_service.dart';
import 'package:any_listen_mobile/core/download/download_store.dart';
import 'package:any_listen_mobile/core/download/download_task_executor.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/net/network_probe.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:crypto/crypto.dart' as crypto;
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

MusicTrack _track(
  String suffix, {
  String source = 'wy',
  String? picUrl,
  String interval = '03:30',
}) {
  return MusicTrack(
    id: '${source}_$suffix',
    name: 'Song $suffix',
    singer: 'Artist $suffix',
    source: source,
    musicId: suffix,
    interval: interval,
    albumName: 'Album $suffix',
    picUrl: picUrl,
  );
}

Uint8List _pngBytes([int tail = 1]) => Uint8List.fromList([
      0x89,
      0x50,
      0x4e,
      0x47,
      0x0d,
      0x0a,
      0x1a,
      0x0a,
      tail,
    ]);

Uint8List _webpBytes([int tail = 2]) => Uint8List.fromList([
      0x52, // R
      0x49, // I
      0x46, // F
      0x46, // F
      0x10,
      0x00,
      0x00,
      0x00,
      0x57, // W
      0x45, // E
      0x42, // B
      0x50, // P
      tail,
    ]);

Uint8List _jpegBytes([int tail = 3]) =>
    Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, tail]);

DownloadedTrackRecord _downloadedRecord(
  MusicTrack track, {
  required String audioFileKey,
  String? coverFileKey,
  String? coverUrl,
  int now = 1000,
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
    isSingle: true,
    requestedQuality: '320k',
    actualQuality: '320k',
    audioFileKey: audioFileKey,
    audioExt: 'mp3',
    audioSizeBytes: 64,
    coverFileKey: coverFileKey,
    coverUrl: coverUrl,
    hasLyric: false,
    singleAddedAt: now,
    downloadedAt: now,
    updatedAt: now,
  );
}

void main() {
  late Directory rootDir;
  late Directory downloadsDir;
  late MobileDatabase db;
  late DownloadStore store;
  late NetworkProbeService networkProbe;

  setUp(() {
    rootDir = Directory.systemTemp.createTempSync('al_dl_mod_');
    downloadsDir = Directory(p.join(rootDir.path, 'downloads'));
    db = MobileDatabase.open(':memory:');
    store = DownloadStore(db: db, downloadsRootDir: downloadsDir);
    networkProbe = NetworkProbeService(useNativeChannel: false);
    networkProbe.applyNativeStatus({
      'transport': 'wifi',
      'isMetered': false,
      'hasInternet': true,
    });
  });

  tearDown(() {
    networkProbe.dispose();
    db.close();
    if (rootDir.existsSync()) {
      rootDir.deleteSync(recursive: true);
    }
  });

  group('download_types', () {
    test('exposes cancellation and downgrade exception contracts', () {
      expect(
        DownloadCancelReason.values,
        containsAll([
          DownloadCancelReason.paused,
          DownloadCancelReason.waitingWifi,
          DownloadCancelReason.canceled,
          DownloadCancelReason.lowDisk,
          DownloadCancelReason.disposed,
        ]),
      );

      const canceled = TaskCanceledException(DownloadCancelReason.waitingWifi);
      expect(canceled.reason, DownloadCancelReason.waitingWifi);
      expect(canceled.toString(), contains('waitingWifi'));

      const downgrade = DowngradeRejectedException('cannot downgrade');
      expect(downgrade.message, 'cannot downgrade');
      expect(downgrade.toString(), 'cannot downgrade');
    });
  });

  group('DownloadStore boundary methods', () {
    test('getWifiOnlyEnabled and setWifiOnlyEnabled persist via setting key', () {
      expect(store.getWifiOnlyEnabled(), isFalse);
      store.setWifiOnlyEnabled(true);
      expect(store.getWifiOnlyEnabled(), isTrue);
      expect(db.getSetting('download_wifi_only'), 'true');
      store.setWifiOnlyEnabled(false);
      expect(store.getWifiOnlyEnabled(), isFalse);

      expect(store.getWifiOnlyEnabled(settingKey: 'custom_wifi'), isFalse);
      store.setWifiOnlyEnabled(true, settingKey: 'custom_wifi');
      expect(store.getWifiOnlyEnabled(settingKey: 'custom_wifi'), isTrue);
      expect(store.getWifiOnlyEnabled(), isFalse);
    });

    test('hasDownloadedLyric, saveDownloadedLyric, and deleteDownloadedLyric', () {
      expect(store.hasDownloadedLyric('wy_1'), isFalse);
      store.saveDownloadedLyric(
        'wy_1',
        name: 'Song 1',
        singer: 'Artist 1',
        interval: '03:30',
        lyric: '[00:00.00]Hello',
        tlyric: '[00:00.00]你好',
        rlyric: '[00:00.00]ni hao',
      );
      expect(store.hasDownloadedLyric('wy_1'), isTrue);
      final saved = db.getDownloadedLyric('wy_1');
      expect(saved?.lyric, '[00:00.00]Hello');
      expect(saved?.tlyric, '[00:00.00]你好');
      expect(saved?.rlyric, '[00:00.00]ni hao');

      store.deleteDownloadedLyric('wy_1');
      expect(store.hasDownloadedLyric('wy_1'), isFalse);
      expect(db.getDownloadedLyric('wy_1'), isNull);
    });

    test('ensureDirectories and cleanupPartFiles remove only .part files', () {
      expect(store.audioDir.existsSync(), isFalse);
      expect(store.coversDir.existsSync(), isFalse);

      store.ensureDirectories();
      expect(store.audioDir.existsSync(), isTrue);
      expect(store.coversDir.existsSync(), isTrue);

      final audioPart = File(p.join(store.audioDir.path, 'a.mp3.part'))
        ..writeAsBytesSync([1, 2, 3]);
      final audioFinal = File(p.join(store.audioDir.path, 'a.mp3'))
        ..writeAsBytesSync([4, 5, 6]);
      final coverPart = File(p.join(store.coversDir.path, 'c.png.part'))
        ..writeAsBytesSync([7, 8]);
      final coverFinal = File(p.join(store.coversDir.path, 'c.png'))
        ..writeAsBytesSync([9, 10]);

      store.cleanupPartFiles();

      expect(audioPart.existsSync(), isFalse);
      expect(coverPart.existsSync(), isFalse);
      expect(audioFinal.existsSync(), isTrue);
      expect(coverFinal.existsSync(), isTrue);
    });

    test('audioFileExists and coverFileExists reject missing, invalid, and 0-byte files', () {
      store.ensureDirectories();

      expect(store.audioFileExists(''), isFalse);
      expect(store.audioFileExists('missing.mp3'), isFalse);
      expect(store.audioFileExists('../escape.mp3'), isFalse);
      expect(store.coverFileExists(''), isFalse);
      expect(store.coverFileExists('missing.png'), isFalse);
      expect(store.coverFileExists('../escape.png'), isFalse);

      store.audioFileFor('empty.mp3').writeAsBytesSync(const []);
      store.audioFileFor('ok.mp3').writeAsBytesSync([1, 2, 3]);
      store.coverFileFor('empty.png').writeAsBytesSync(const []);
      store.coverFileFor('ok.png').writeAsBytesSync([1, 2, 3]);

      expect(store.audioFileExists('empty.mp3'), isFalse);
      expect(store.audioFileExists('ok.mp3'), isTrue);
      expect(store.coverFileExists('empty.png'), isFalse);
      expect(store.coverFileExists('ok.png'), isTrue);
    });

    test('deleteFileBestEffort handles null, missing, and existing files', () {
      store.ensureDirectories();
      store.deleteFileBestEffort(null);
      store.deleteFileBestEffort(File(p.join(store.audioDir.path, 'nope.mp3')));

      final existing = File(p.join(store.audioDir.path, 'temp.mp3'))
        ..writeAsBytesSync([1, 2]);
      store.deleteFileBestEffort(existing);
      expect(existing.existsSync(), isFalse);
    });

    test('deleteUnreferencedCoverBestEffort preserves referenced covers and removes orphans', () {
      store.ensureDirectories();
      final t1 = _track('1');
      final trackCover = store.coverFileFor('track_cover.png')
        ..writeAsBytesSync(_pngBytes(1));
      final colCover = store.coverFileFor('col_cover.png')
        ..writeAsBytesSync(_pngBytes(2));
      final orphanCover = store.coverFileFor('orphan_cover.png')
        ..writeAsBytesSync(_pngBytes(3));

      store.upsertDownloadedTrack(
        _downloadedRecord(
          t1,
          audioFileKey: 'a1.mp3',
          coverFileKey: 'track_cover.png',
        ),
      );
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'online:wy:1',
          kind: 'online',
          sourceListId: '1',
          sourcePlatform: 'wy',
          name: 'Col 1',
          coverFileKey: 'col_cover.png',
          preferredQuality: '320k',
          autoSync: false,
          totalCount: 0,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        const [],
      );

      store.deleteUnreferencedCoverBestEffort(null);
      store.deleteUnreferencedCoverBestEffort('');
      store.deleteUnreferencedCoverBestEffort('track_cover.png');
      store.deleteUnreferencedCoverBestEffort('col_cover.png');
      store.deleteUnreferencedCoverBestEffort('orphan_cover.png');

      expect(trackCover.existsSync(), isTrue);
      expect(colCover.existsSync(), isTrue);
      expect(orphanCover.existsSync(), isFalse);
    });

    test('findTaskByTrackKey returns matching task or null', () {
      expect(store.findTaskByTrackKey('wy:1'), isNull);
      final t1 = _track('1');
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'task_1',
          trackKey: buildTrackKey(t1),
          musicId: t1.musicId,
          source: t1.source,
          name: t1.name,
          singer: t1.singer,
          trackJson: jsonEncode(t1.toJson()),
          requestedQuality: '320k',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.queued,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );

      final found = store.findTaskByTrackKey('wy:1');
      expect(found, isNotNull);
      expect(found!.taskId, 'task_1');
      expect(store.findTaskByTrackKey('wy:999'), isNull);
    });
  });

  group('DownloadEnrichmentService', () {
    test('normalizeCoverUrl filters invalid tokens, expands {size}, and fixes protocol-relative URLs', () {
      expect(DownloadEnrichmentService.normalizeCoverUrl(null), isNull);
      expect(DownloadEnrichmentService.normalizeCoverUrl('   '), isNull);
      expect(DownloadEnrichmentService.normalizeCoverUrl('no_pic'), isNull);
      expect(DownloadEnrichmentService.normalizeCoverUrl('NO_PIC'), isNull);
      expect(
        DownloadEnrichmentService.normalizeCoverUrl(
          'https://cdn.example.com/undefined/cover.jpg',
        ),
        isNull,
      );
      expect(
        DownloadEnrichmentService.normalizeCoverUrl(
          'https://cdn.example.com/undefined',
        ),
        isNull,
      );
      expect(
        DownloadEnrichmentService.normalizeCoverUrl(
          'https://cdn.example.com/null/cover.jpg',
        ),
        isNull,
      );
      expect(
        DownloadEnrichmentService.normalizeCoverUrl('ftp://cdn.example.com/a.jpg'),
        isNull,
      );
      expect(
        DownloadEnrichmentService.normalizeCoverUrl(
          '//cdn.example.com/img/{size}/a.jpg',
        ),
        'https://cdn.example.com/img/400/a.jpg',
      );
      expect(
        DownloadEnrichmentService.normalizeCoverUrl(
          'http://cdn.example.com/img/a.jpg',
        ),
        'http://cdn.example.com/img/a.jpg',
      );
    });

    test('detectImageExt detects PNG, WebP, and falls back to jpg', () {
      expect(DownloadEnrichmentService.detectImageExt(_pngBytes()), 'png');
      expect(DownloadEnrichmentService.detectImageExt(_webpBytes()), 'webp');
      expect(DownloadEnrichmentService.detectImageExt(_jpegBytes()), 'jpg');
      expect(
        DownloadEnrichmentService.detectImageExt(Uint8List.fromList([0x01, 0x02])),
        'jpg',
      );
    });

    test('backfillMissingCovers executes all 3 phases and emits dirty snapshots', () async {
      store.ensureDirectories();
      final t1 = _track('1'); // downloaded track in non-prioritized col
      final t2 = _track('2'); // downloaded track in prioritized col
      final t3 = _track('3'); // pending track in col without picUrl
      final callOrder = <String>[];
      var dirtyCount = 0;

      store.upsertDownloadedTrack(
        _downloadedRecord(t1, audioFileKey: 'a1.mp3', now: 1000),
      );
      store.upsertDownloadedTrack(
        _downloadedRecord(t2, audioFileKey: 'a2.mp3', now: 1001),
      );

      // col_prio has downloaded t2 (should be resolved first) and no coverUrl (Phase 3 falls back to t2 local cover)
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'col_prio',
          kind: 'user',
          sourceListId: 'u1',
          name: 'Priority Col',
          preferredQuality: '320k',
          autoSync: false,
          totalCount: 2,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'col_prio',
            trackKey: buildTrackKey(t2),
            position: 0,
            trackJson: jsonEncode(t2.toJson()),
            status: DownloadTaskStatus.completed,
            addedAt: 1000,
          ),
          DownloadCollectionTrackRecord(
            collectionId: 'col_prio',
            trackKey: buildTrackKey(t3),
            position: 1,
            trackJson: jsonEncode(t3.toJson()),
            status: DownloadTaskStatus.queued,
            addedAt: 1001,
          ),
        ],
      );

      // col_other has coverUrl (Phase 3 fetches its coverUrl directly)
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'col_other',
          kind: 'online',
          sourceListId: 'o1',
          sourcePlatform: 'wy',
          name: 'Other Col',
          coverUrl: 'https://img.example.com/col_other.webp',
          preferredQuality: '320k',
          autoSync: false,
          totalCount: 1,
          createdAt: 900,
          updatedAt: 900,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'col_other',
            trackKey: buildTrackKey(t1),
            position: 0,
            trackJson: jsonEncode(t1.toJson()),
            status: DownloadTaskStatus.completed,
            addedAt: 900,
          ),
        ],
      );

      final enrichment = DownloadEnrichmentService(
        store: store,
        networkProbe: networkProbe,
        isDisposed: () => false,
        onSnapshotDirty: () => dirtyCount++,
        resolveCoverUrl: (track) async {
          callOrder.add(track.musicId);
          return 'https://img.example.com/track_${track.musicId}.png';
        },
        fetchCoverBytes: (url) async {
          if (url.endsWith('.webp')) return _webpBytes(9);
          if (url.endsWith('track_2.png')) return _pngBytes(2);
          if (url.endsWith('track_1.png')) return _pngBytes(1);
          return null;
        },
      );

      final updated = await enrichment.backfillMissingCovers(
        prioritizeCollectionId: 'col_prio',
      );

      // t2 + t1 (Phase 1) + t3 (Phase 2) + col_prio + col_other (Phase 3)
      expect(updated, 5);
      expect(dirtyCount, greaterThanOrEqualTo(3));

      // Phase 1 runs in batches of 3; t2 was placed ahead of t1; Phase 2 resolved t3.
      expect(callOrder, ['2', '1', '3']);

      final updatedT1 = store.getDownloadedTrack('wy:1')!;
      final updatedT2 = store.getDownloadedTrack('wy:2')!;
      expect(store.coverFileExists(updatedT1.coverFileKey ?? ''), isTrue);
      expect(store.coverFileExists(updatedT2.coverFileKey ?? ''), isTrue);
      expect(updatedT2.coverUrl, 'https://img.example.com/track_2.png');
      expect(updatedT2.toMusicTrack().picUrl, 'https://img.example.com/track_2.png');

      // Phase 2 updated pending trackJson picUrl
      final prioTracks = store.getCollectionTracks('col_prio');
      final updatedT3 = prioTracks.firstWhere((ct) => ct.trackKey == 'wy:3');
      expect(
        updatedT3.toMusicTrack().picUrl,
        'https://img.example.com/track_3.png',
      );

      // Phase 3 fell back to t2 local cover for col_prio and fetched col_other.webp
      final updatedPrioCol = store.getCollection('col_prio')!;
      expect(updatedPrioCol.coverFileKey, updatedT2.coverFileKey);
      expect(updatedPrioCol.coverUrl, updatedT2.coverUrl);

      final updatedOtherCol = store.getCollection('col_other')!;
      expect(updatedOtherCol.coverFileKey, endsWith('.webp'));
      expect(store.coverFileExists(updatedOtherCol.coverFileKey!), isTrue);
    });

    test('backfillMissingCovers coalesces re-entrant calls with queued priority and force', () async {
      store.ensureDirectories();
      final t1 = _track('1', picUrl: 'https://img.example.com/1.png');
      final t2 = _track('2', picUrl: 'https://img.example.com/2.png');
      store.upsertDownloadedTrack(
        _downloadedRecord(
          t1,
          audioFileKey: 'a1.mp3',
          coverUrl: 'https://img.example.com/1.png',
          now: 1000,
        ),
      );
      store.upsertDownloadedTrack(
        _downloadedRecord(
          t2,
          audioFileKey: 'a2.mp3',
          coverUrl: 'https://img.example.com/2.png',
          now: 1001,
        ),
      );
      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'col_retry',
          kind: 'user',
          sourceListId: 'u2',
          name: 'Retry Col',
          preferredQuality: '320k',
          autoSync: false,
          totalCount: 1,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'col_retry',
            trackKey: buildTrackKey(t2),
            position: 0,
            trackJson: jsonEncode(t2.toJson()),
            status: DownloadTaskStatus.completed,
            addedAt: 1000,
          ),
        ],
      );

      final firstGate = Completer<void>();
      var t1Attempts = 0;
      var t2Attempts = 0;
      late final DownloadEnrichmentService enrichment;
      enrichment = DownloadEnrichmentService(
        store: store,
        networkProbe: networkProbe,
        isDisposed: () => false,
        onSnapshotDirty: () {},
        fetchCoverBytes: (url) async {
          if (url.endsWith('1.png')) {
            t1Attempts++;
            await firstGate.future;
            return null;
          }
          if (url.endsWith('2.png')) {
            t2Attempts++;
            // Fail on the first pass so only the forced queued pass retries t2.
            return t2Attempts == 1 ? null : _pngBytes(22);
          }
          return null;
        },
      );

      final firstRun = enrichment.backfillMissingCovers();
      // Give the first pass a tick to enter its in-flight fetch.
      await Future<void>.delayed(const Duration(milliseconds: 20));

      // Re-entrant call must return 0 immediately and enqueue force + col_retry.
      final reentrantResult = await enrichment.backfillMissingCovers(
        prioritizeCollectionId: 'col_retry',
        force: true,
      );
      expect(reentrantResult, 0);

      firstGate.complete();
      final totalUpdated = await firstRun;

      // Only col_retry's track (t2) was cleared by scoped force; t1 was not retried.
      expect(t1Attempts, 1);
      // t2 attempt 1 (pass 1 Phase 1 failed), attempt 2 (pass 2 Phase 1 succeeded),
      // attempt 3 (pass 2 Phase 3 fetched col_retry's coverUrl populated in pass 1).
      expect(t2Attempts, 3);
      // pass 1 Phase 3 (col_retry.coverUrl) + pass 2 Phase 1 (t2.coverFileKey)
      // + pass 2 Phase 3 (col_retry.coverFileKey).
      expect(totalUpdated, 3);
      expect(store.getDownloadedTrack('wy:1')!.coverFileKey, isNull);
      expect(
        store.coverFileExists(store.getDownloadedTrack('wy:2')!.coverFileKey ?? ''),
        isTrue,
      );
      expect(
        store.coverFileExists(store.getCollection('col_retry')!.coverFileKey ?? ''),
        isTrue,
      );
    });

    test('resolveAndPersistCover falls back to resolveCoverUrl when direct fetch fails', () async {
      store.ensureDirectories();
      final t1 = _track('1', picUrl: 'https://img.example.com/expired.png');
      final enrichment = DownloadEnrichmentService(
        store: store,
        networkProbe: networkProbe,
        isDisposed: () => false,
        onSnapshotDirty: () {},
        resolveCoverUrl: (track) async => 'https://img.example.com/fresh.png',
        fetchCoverBytes: (url) async =>
            url.endsWith('fresh.png') ? _pngBytes(5) : null,
      );

      final first = await enrichment.resolveAndPersistCover(t1);
      expect(first.coverUrl, 'https://img.example.com/fresh.png');
      expect(first.fileKey, endsWith('.png'));
      expect(first.newlyCreated, isTrue);
      expect(store.coverFileExists(first.fileKey!), isTrue);

      final second = await enrichment.resolveAndPersistCover(t1);
      expect(second.fileKey, first.fileKey);
      expect(second.newlyCreated, isFalse);
    });

    test('fetchAndPersistCollectionCover persists cover and skips missing collection', () async {
      var dirtyCount = 0;
      final enrichment = DownloadEnrichmentService(
        store: store,
        networkProbe: networkProbe,
        isDisposed: () => false,
        onSnapshotDirty: () => dirtyCount++,
        fetchCoverBytes: (url) async => _pngBytes(8),
      );

      await enrichment.fetchAndPersistCollectionCover(
        'missing_col',
        'https://img.example.com/missing.png',
      );
      expect(dirtyCount, 0);

      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'col_1',
          kind: 'online',
          sourceListId: '1',
          sourcePlatform: 'wy',
          name: 'Col 1',
          preferredQuality: '320k',
          autoSync: false,
          totalCount: 0,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        const [],
      );
      await enrichment.fetchAndPersistCollectionCover(
        'col_1',
        'https://img.example.com/col1.png',
      );
      expect(dirtyCount, 1);
      expect(
        store.coverFileExists(store.getCollection('col_1')!.coverFileKey ?? ''),
        isTrue,
      );
    });

    test('fetchAndPersistLyricWithStatus uses DownloadStore and skips existing lyric', () async {
      final t1 = _track('1');
      var resolverCalls = 0;
      final enrichment = DownloadEnrichmentService(
        store: store,
        networkProbe: networkProbe,
        isDisposed: () => false,
        onSnapshotDirty: () {},
        resolveLyric: (track) async {
          resolverCalls++;
          return (
            lyric: '[00:00.00]Line 1',
            tlyric: '[00:00.00]译文',
            rlyric: null,
          );
        },
      );

      final first = await enrichment.fetchAndPersistLyricWithStatus(t1);
      expect(first.hasLyric, isTrue);
      expect(first.newlyCreated, isTrue);
      expect(resolverCalls, 1);
      expect(store.hasDownloadedLyric(t1.id), isTrue);

      final second = await enrichment.fetchAndPersistLyricWithStatus(t1);
      expect(second.hasLyric, isTrue);
      expect(second.newlyCreated, isFalse);
      expect(resolverCalls, 1);
    });

    test('fetchAndPersistLyricWithStatus ignores empty lyric and backfill respects offline/disposed', () async {
      final t1 = _track('1', picUrl: 'https://img.example.com/1.png');
      store.upsertDownloadedTrack(
        _downloadedRecord(t1, audioFileKey: 'a1.mp3'),
      );

      var disposed = false;
      final enrichment = DownloadEnrichmentService(
        store: store,
        networkProbe: networkProbe,
        isDisposed: () => disposed,
        onSnapshotDirty: () {},
        fetchCoverBytes: (url) async => _pngBytes(1),
        resolveLyric: (_) async => (lyric: '   ', tlyric: null, rlyric: null),
      );

      final lyricRes = await enrichment.fetchAndPersistLyricWithStatus(t1);
      expect(lyricRes.hasLyric, isFalse);
      expect(lyricRes.newlyCreated, isFalse);

      networkProbe.applyNativeStatus({
        'transport': 'offline',
        'isMetered': false,
        'hasInternet': false,
      });
      expect(await enrichment.backfillMissingCovers(), 0);

      networkProbe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      disposed = true;
      expect(await enrichment.backfillMissingCovers(), 0);
    });
  });

  group('DownloadScheduler', () {
    DownloadScheduler createScheduler({
      Future<int> Function()? getFreeDiskBytes,
      Future<void> Function(DownloadTaskRecord task, CancelToken token)?
          onExecuteTask,
      int maxConcurrent = 2,
      int maxRetries = 3,
      Duration retryDelay = const Duration(seconds: 2),
      int minFreeDiskBytes = 200 * 1024 * 1024,
    }) {
      return DownloadScheduler(
        store: store,
        networkProbe: networkProbe,
        getFreeDiskBytes: getFreeDiskBytes ?? () async => 10 * 1024 * 1024 * 1024,
        maxConcurrent: maxConcurrent,
        maxRetries: maxRetries,
        retryDelay: retryDelay,
        minFreeDiskBytes: minFreeDiskBytes,
        progressThrottle: const Duration(milliseconds: 20),
        foregroundYieldDelay: const Duration(milliseconds: 20),
        wifiOnlySettingKey: 'download_wifi_only',
        onExecuteTask: onExecuteTask ?? (_, _) async {},
      );
    }

    DownloadTaskRecord queuedTask(
      MusicTrack track, {
      String taskId = 't1',
      String quality = '320k',
      bool targetSingle = true,
      List<String> targetCollections = const [],
      DownloadTaskStatus status = DownloadTaskStatus.queued,
      bool allowCellular = false,
      int now = 1000,
    }) {
      return DownloadTaskRecord(
        taskId: taskId,
        trackKey: buildTrackKey(track),
        musicId: track.musicId,
        source: track.source,
        name: track.name,
        singer: track.singer,
        trackJson: jsonEncode(track.toJson()),
        requestedQuality: quality,
        targetSingle: targetSingle,
        targetCollections: targetCollections,
        status: status,
        allowCellular: allowCellular,
        createdAt: now,
        updatedAt: now,
      );
    }

    test('computeRetryDelay doubles from 2s, caps at 60s, and returns zero for non-positive attempts', () {
      final scheduler = createScheduler();
      addTearDown(scheduler.dispose);

      expect(scheduler.computeRetryDelay(0), Duration.zero);
      expect(scheduler.computeRetryDelay(-3), Duration.zero);
      expect(scheduler.computeRetryDelay(1), const Duration(seconds: 2));
      expect(scheduler.computeRetryDelay(2), const Duration(seconds: 4));
      expect(scheduler.computeRetryDelay(3), const Duration(seconds: 8));
      expect(scheduler.computeRetryDelay(4), const Duration(seconds: 16));
      expect(scheduler.computeRetryDelay(5), const Duration(seconds: 32));
      expect(scheduler.computeRetryDelay(6), const Duration(seconds: 60));
      expect(scheduler.computeRetryDelay(20), const Duration(seconds: 60));
    });

    test('low-disk guard pauses queued tasks without invoking executor', () async {
      var executeCalls = 0;
      final scheduler = createScheduler(
        getFreeDiskBytes: () async => 50 * 1024 * 1024,
        onExecuteTask: (_, _) async {
          executeCalls++;
        },
      );
      addTearDown(scheduler.dispose);

      final t1 = _track('1');
      store.upsertTask(queuedTask(t1, taskId: 'task_low_disk'));

      scheduler.init();
      await Future<void>.delayed(const Duration(milliseconds: 50));

      expect(executeCalls, 0);
      final after = store.findTaskByTrackKey(buildTrackKey(t1))!;
      expect(after.status, DownloadTaskStatus.paused);
      expect(after.errorMessage, contains('200 MiB'));
    });

    test('wifiOnly transitions queued <-> waitingWifi and persists setting via store', () async {
      final started = Completer<void>();
      final executedIds = <String>[];
      final scheduler = createScheduler(
        onExecuteTask: (task, token) async {
          executedIds.add(task.taskId);
          if (!started.isCompleted) started.complete();
        },
      );
      addTearDown(scheduler.dispose);
      scheduler.init();

      networkProbe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });

      final t1 = _track('1');
      store.upsertTask(queuedTask(t1, taskId: 'task_wifi_1'));

      scheduler.setWifiOnly(true);
      expect(scheduler.wifiOnlyEnabled, isTrue);
      expect(store.getWifiOnlyEnabled(), isTrue);
      expect(scheduler.shouldWaitForWifi(allowCellular: false), isTrue);
      expect(scheduler.shouldWaitForWifi(allowCellular: true), isFalse);
      expect(
        scheduler.initialTaskStatus(allowCellular: false),
        DownloadTaskStatus.waitingWifi,
      );
      expect(
        store.findTaskByTrackKey(buildTrackKey(t1))!.status,
        DownloadTaskStatus.waitingWifi,
      );
      expect(executedIds, isEmpty);

      // Returning to Wi-Fi resumes waitingWifi tasks back to queued and pumps them.
      networkProbe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      await started.future.timeout(const Duration(seconds: 2));
      expect(executedIds, ['task_wifi_1']);

      // Disabling wifiOnly allows queued tasks on cellular immediately.
      store.deleteTask('task_wifi_1');
      scheduler.setWifiOnly(false);
      expect(store.getWifiOnlyEnabled(), isFalse);
      networkProbe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });
      expect(
        scheduler.initialTaskStatus(allowCellular: false),
        DownloadTaskStatus.queued,
      );
    });

    test('pauseTask, resumeTask, retryTask, and cancelTask manage task lifecycle and cleanup', () async {
      final activeStarted = Completer<void>();
      final cleanupDone = Completer<void>();
      var cleanupFinishedBeforePauseReturned = false;
      var resumeExecuteCalls = 0;

      late final DownloadScheduler scheduler;
      scheduler = createScheduler(
        onExecuteTask: (task, token) async {
          if (task.taskId == 'task_active') {
            scheduler.registerPartCleanup(token, cleanupDone);
            if (!activeStarted.isCompleted) activeStarted.complete();
            await token.whenCancel;
            await Future<void>.delayed(const Duration(milliseconds: 25));
            scheduler.unregisterPartCleanup(token, cleanupDone);
            if (!cleanupDone.isCompleted) cleanupDone.complete();
            scheduler.finishTaskSlot(task.taskId, token);
            return;
          }
          if (task.taskId == 'task_failed') {
            resumeExecuteCalls++;
            scheduler.finishTaskSlot(task.taskId, token);
          }
        },
      );
      addTearDown(scheduler.dispose);
      scheduler.init();

      final t1 = _track('1');
      final t2 = _track('2');
      store.upsertTask(queuedTask(t1, taskId: 'task_active'));
      scheduler.pump();
      await activeStarted.future.timeout(const Duration(seconds: 2));

      final pauseFuture = scheduler.pauseTask('task_active').then((_) {
        cleanupFinishedBeforePauseReturned = cleanupDone.isCompleted;
      });
      await pauseFuture;
      expect(cleanupFinishedBeforePauseReturned, isTrue);
      expect(
        store.findTaskByTrackKey(buildTrackKey(t1))!.status,
        DownloadTaskStatus.paused,
      );

      // Resume paused task under cellular with allowCellular: true.
      networkProbe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });
      scheduler.setWifiOnly(true);
      await scheduler.resumeTask('task_active', allowCellular: true);
      final resumed = store.findTaskByTrackKey(buildTrackKey(t1))!;
      expect(resumed.allowCellular, isTrue);
      expect(
        resumed.status == DownloadTaskStatus.queued ||
            resumed.status == DownloadTaskStatus.resolving,
        isTrue,
      );

      // Retry failed task resets retryCount and dispatches once wifi is back.
      store.upsertTask(
        queuedTask(
          t2,
          taskId: 'task_failed',
          status: DownloadTaskStatus.failed,
        ),
      );
      store.updateTaskStatus(
        'task_failed',
        DownloadTaskStatus.failed,
        retryCount: 3,
        errorMessage: 'boom',
      );
      networkProbe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      await scheduler.retryTask('task_failed');
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(resumeExecuteCalls, 1);

      // Cancel removes task from store.
      await scheduler.cancelTask('task_active');
      expect(store.findTaskByTrackKey(buildTrackKey(t1)), isNull);
    });

    test('re-validates queued candidates after getFreeDiskBytes completes so paused and removed tasks are not launched', () async {
      final diskRequested = Completer<void>();
      final diskGate = Completer<int>();
      final executedTaskIds = <String>[];

      final scheduler = createScheduler(
        getFreeDiskBytes: () {
          if (!diskRequested.isCompleted) diskRequested.complete();
          return diskGate.future;
        },
        onExecuteTask: (task, _) async {
          executedTaskIds.add(task.taskId);
        },
      );
      addTearDown(scheduler.dispose);

      final t1 = _track('stale_pause');
      final t2 = _track('stale_remove');
      store.upsertTask(queuedTask(t1, taskId: 'task_stale_pause'));
      store.upsertTask(queuedTask(t2, taskId: 'task_stale_remove'));

      scheduler.init();
      await diskRequested.future.timeout(const Duration(seconds: 2));

      await scheduler.pauseTask('task_stale_pause');
      store.removeSingleTracks([buildTrackKey(t2)]);

      diskGate.complete(10 * 1024 * 1024 * 1024);
      await Future<void>.delayed(const Duration(milliseconds: 50));

      expect(executedTaskIds, isEmpty);
      expect(
        store.findTaskByTrackKey(buildTrackKey(t1))!.status,
        DownloadTaskStatus.paused,
      );
      expect(store.findTaskByTrackKey(buildTrackKey(t2)), isNull);
    });
  });

  group('DownloadTaskExecutor', () {
    final placeholderBytes = Uint8List.fromList(List<int>.filled(64, 0x42));
    final placeholderSha = crypto.sha256.convert(placeholderBytes).toString();
    final validBytes = Uint8List.fromList(List<int>.generate(128, (i) => i));

    Future<({DownloadScheduler scheduler, DownloadTaskExecutor executor})>
        createExecutor({
      required DownloadAudioResolver resolveAudioStream,
      int maxRetries = 0,
      DownloadLyricResolver? resolveLyric,
      DownloadCoverFetcher? fetchCoverBytes,
    }) async {
      late final DownloadTaskExecutor executor;
      final scheduler = DownloadScheduler(
        store: store,
        networkProbe: networkProbe,
        getFreeDiskBytes: () async => 10 * 1024 * 1024 * 1024,
        maxConcurrent: 1,
        maxRetries: maxRetries,
        retryDelay: Duration.zero,
        minFreeDiskBytes: 200 * 1024 * 1024,
        progressThrottle: const Duration(milliseconds: 20),
        foregroundYieldDelay: const Duration(milliseconds: 20),
        wifiOnlySettingKey: 'download_wifi_only',
        onExecuteTask: (task, token) => executor.executeTask(task, token),
      );
      final enrichment = DownloadEnrichmentService(
        store: store,
        networkProbe: networkProbe,
        resolveLyric: resolveLyric,
        fetchCoverBytes: fetchCoverBytes,
        isDisposed: () => scheduler.isDisposed,
        onSnapshotDirty: scheduler.emitNow,
      );
      executor = DownloadTaskExecutor(
        store: store,
        scheduler: scheduler,
        enrichment: enrichment,
        resolveAudioStream: resolveAudioStream,
        placeholderAudioSha256: placeholderSha,
        progressThrottle: const Duration(milliseconds: 20),
      );
      scheduler.init();
      return (scheduler: scheduler, executor: executor);
    }

    test('rejects placeholder SHA-256 audio and removes .part file', () async {
      final harness = await createExecutor(
        resolveAudioStream: (_, _, _) async => ResolvedDownloadAudio(
          stream: Stream<List<int>>.value(placeholderBytes),
          fileType: 'mp3',
          actualQuality: '320k',
          contentLength: placeholderBytes.length,
        ),
      );
      addTearDown(harness.scheduler.dispose);

      final t1 = _track('ph');
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'task_ph',
          trackKey: buildTrackKey(t1),
          musicId: t1.musicId,
          source: t1.source,
          name: t1.name,
          singer: t1.singer,
          trackJson: jsonEncode(t1.toJson()),
          requestedQuality: '320k',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.queued,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );

      harness.scheduler.pump();
      await Future<void>.delayed(const Duration(milliseconds: 80));

      expect(store.getDownloadedTrack(buildTrackKey(t1)), isNull);
      final task = store.findTaskByTrackKey(buildTrackKey(t1))!;
      expect(task.status, DownloadTaskStatus.failed);
      expect(task.errorMessage, contains('占位音频'));
      expect(
        store.audioDir.listSync().where((e) => e.path.endsWith('.part')),
        isEmpty,
      );
    });

    test('rejects truncated contentLength stream and removes .part file', () async {
      final harness = await createExecutor(
        resolveAudioStream: (_, _, _) async => ResolvedDownloadAudio(
          stream: Stream<List<int>>.value(validBytes.sublist(0, 40)),
          fileType: 'mp3',
          actualQuality: '320k',
          contentLength: 100,
        ),
      );
      addTearDown(harness.scheduler.dispose);

      final t1 = _track('trunc');
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'task_trunc',
          trackKey: buildTrackKey(t1),
          musicId: t1.musicId,
          source: t1.source,
          name: t1.name,
          singer: t1.singer,
          trackJson: jsonEncode(t1.toJson()),
          requestedQuality: '320k',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.queued,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );

      harness.scheduler.pump();
      await Future<void>.delayed(const Duration(milliseconds: 80));

      expect(store.getDownloadedTrack(buildTrackKey(t1)), isNull);
      final task = store.findTaskByTrackKey(buildTrackKey(t1))!;
      expect(task.status, DownloadTaskStatus.failed);
      expect(task.errorMessage, contains('不完整'));
      expect(
        store.audioDir.listSync().where((e) => e.path.endsWith('.part')),
        isEmpty,
      );
    });

    test('rejects downgrade below existing quality without clobbering existing file', () async {
      store.ensureDirectories();
      final t1 = _track('dg');
      final existingAudio = store.audioFileFor('existing_320k.mp3')
        ..writeAsBytesSync(validBytes);
      store.upsertDownloadedTrack(
        _downloadedRecord(t1, audioFileKey: 'existing_320k.mp3'),
      );

      final harness = await createExecutor(
        resolveAudioStream: (_, _, _) async => ResolvedDownloadAudio(
          stream: Stream<List<int>>.value(validBytes.sublist(0, 32)),
          fileType: 'mp3',
          actualQuality: '128k',
          contentLength: 32,
        ),
      );
      addTearDown(harness.scheduler.dispose);

      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'task_dg',
          trackKey: buildTrackKey(t1),
          musicId: t1.musicId,
          source: t1.source,
          name: t1.name,
          singer: t1.singer,
          trackJson: jsonEncode(t1.toJson()),
          requestedQuality: 'flac',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.queued,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );

      harness.scheduler.pump();
      await Future<void>.delayed(const Duration(milliseconds: 80));

      final record = store.getDownloadedTrack(buildTrackKey(t1))!;
      expect(record.audioFileKey, 'existing_320k.mp3');
      expect(record.actualQuality, '320k');
      expect(existingAudio.readAsBytesSync(), validBytes);

      final task = store.findTaskByTrackKey(buildTrackKey(t1))!;
      expect(task.status, DownloadTaskStatus.failed);
      expect(task.errorMessage, contains('320k'));
    });

    test('preserves needsHigherUpgrade re-queue when a higher quality request arrives mid-download', () async {
      final t1 = _track('upg');
      final lyricGate = Completer<void>();
      var resolveCalls = 0;

      final harness = await createExecutor(
        resolveAudioStream: (_, requestedQuality, _) async {
          resolveCalls++;
          if (resolveCalls == 1) {
            return ResolvedDownloadAudio(
              stream: Stream<List<int>>.value(validBytes),
              fileType: 'mp3',
              actualQuality: '320k',
              contentLength: validBytes.length,
            );
          }
          // Block the second (flac) pass so we can inspect the re-queued state cleanly.
          await Completer<void>().future;
          return null;
        },
        resolveLyric: (_) async {
          // Simulate a higher-quality request merging into the task before commit.
          store.upsertTask(
            DownloadTaskRecord(
              taskId: 'task_upg_new',
              trackKey: buildTrackKey(t1),
              musicId: t1.musicId,
              source: t1.source,
              name: t1.name,
              singer: t1.singer,
              trackJson: jsonEncode(t1.toJson()),
              requestedQuality: 'flac',
              targetSingle: true,
              targetCollections: const [],
              status: DownloadTaskStatus.queued,
              createdAt: 2000,
              updatedAt: 2000,
            ),
          );
          lyricGate.complete();
          return (lyric: '[00:00.00]Upgrade', tlyric: null, rlyric: null);
        },
      );
      addTearDown(harness.scheduler.dispose);

      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'task_upg',
          trackKey: buildTrackKey(t1),
          musicId: t1.musicId,
          source: t1.source,
          name: t1.name,
          singer: t1.singer,
          trackJson: jsonEncode(t1.toJson()),
          requestedQuality: '320k',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.queued,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );

      harness.scheduler.pump();
      await lyricGate.future.timeout(const Duration(seconds: 2));
      await Future<void>.delayed(const Duration(milliseconds: 80));

      final committed = store.getDownloadedTrack(buildTrackKey(t1))!;
      expect(committed.actualQuality, '320k');
      expect(store.audioFileExists(committed.audioFileKey), isTrue);

      final requeued = store.findTaskByTrackKey(buildTrackKey(t1))!;
      expect(requeued.taskId, 'task_upg');
      expect(requeued.requestedQuality, 'flac');
      expect(requeued.retryCount, 0);
      expect(requeued.status, DownloadTaskStatus.resolving);
      expect(resolveCalls, 2);
    });
  });

  group('DownloadPlaylistSync', () {
    test('ignores default and last_played playlists for all sync hooks', () async {
      var enqueueCalls = 0;
      var removeCalls = 0;
      final scheduler = DownloadScheduler(
        store: store,
        networkProbe: networkProbe,
        getFreeDiskBytes: () async => 10 * 1024 * 1024 * 1024,
        maxConcurrent: 1,
        maxRetries: 0,
        retryDelay: Duration.zero,
        minFreeDiskBytes: 200 * 1024 * 1024,
        progressThrottle: const Duration(milliseconds: 20),
        foregroundYieldDelay: const Duration(milliseconds: 20),
        wifiOnlySettingKey: 'download_wifi_only',
        onExecuteTask: (_, _) async {},
      );
      addTearDown(scheduler.dispose);
      scheduler.init();

      final sync = DownloadPlaylistSync(
        store: store,
        scheduler: scheduler,
        enqueueOrBindTrack: ({
          required track,
          required requestedQuality,
          required targetSingle,
          required targetCollectionId,
          required allowCellular,
          required now,
        }) {
          enqueueCalls++;
        },
        removeCollection: (_) async {
          removeCalls++;
          return 0;
        },
      );

      final t1 = _track('1');
      for (final ignored in ['default', 'last_played']) {
        store.upsertCollection(
          DownloadCollectionRecord(
            collectionId: 'user:$ignored',
            kind: 'user',
            sourceListId: ignored,
            name: 'Ignored',
            preferredQuality: '320k',
            autoSync: true,
            totalCount: 0,
            createdAt: 1000,
            updatedAt: 1000,
          ),
          const [],
        );
        await sync.onUserPlaylistTracksAdded(ignored, [t1]);
        await sync.onUserPlaylistTracksRemoved(ignored, [t1]);
        await sync.onUserPlaylistRenamed(ignored, 'Renamed');
        await sync.onUserPlaylistDeleted(ignored);
      }

      expect(enqueueCalls, 0);
      expect(removeCalls, 0);
      expect(store.getCollection('user:default')!.name, 'Ignored');
      expect(store.getCollection('user:last_played')!.name, 'Ignored');
    });

    test('syncs added, renamed, and deleted auto-sync playlists', () async {
      final enqueued = <String>[];
      final removedCols = <String>[];
      final scheduler = DownloadScheduler(
        store: store,
        networkProbe: networkProbe,
        getFreeDiskBytes: () async => 10 * 1024 * 1024 * 1024,
        maxConcurrent: 1,
        maxRetries: 0,
        retryDelay: Duration.zero,
        minFreeDiskBytes: 200 * 1024 * 1024,
        progressThrottle: const Duration(milliseconds: 20),
        foregroundYieldDelay: const Duration(milliseconds: 20),
        wifiOnlySettingKey: 'download_wifi_only',
        onExecuteTask: (_, _) async {},
      );
      addTearDown(scheduler.dispose);
      scheduler.init();

      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'user:fav',
          kind: 'user',
          sourceListId: 'fav',
          name: 'Favorites',
          preferredQuality: 'flac',
          autoSync: true,
          totalCount: 0,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        const [],
      );

      final sync = DownloadPlaylistSync(
        store: store,
        scheduler: scheduler,
        enqueueOrBindTrack: ({
          required track,
          required requestedQuality,
          required targetSingle,
          required targetCollectionId,
          required allowCellular,
          required now,
        }) {
          enqueued.add('$targetCollectionId:${buildTrackKey(track)}:$requestedQuality');
        },
        removeCollection: (colId) async {
          removedCols.add(colId);
          return store.removeCollection(colId);
        },
      );

      final t1 = _track('1');
      final t2 = _track('2');
      await sync.onUserPlaylistTracksAdded('fav', [t1, t2]);
      expect(store.getCollectionTracks('user:fav').length, 2);
      expect(store.getCollection('user:fav')!.totalCount, 2);
      expect(enqueued, ['user:fav:wy:1:flac', 'user:fav:wy:2:flac']);

      await sync.onUserPlaylistRenamed('fav', '  My Favs  ');
      expect(store.getCollection('user:fav')!.name, 'My Favs');

      await sync.onUserPlaylistDeleted('fav');
      expect(removedCols, ['user:fav']);
      expect(store.getCollection('user:fav'), isNull);
    });

    test('onUserPlaylistTracksRemoved detaches synchronously, awaits .part cleanup, and prevents queued sibling dispatch', () async {
      store.ensureDirectories();
      final t1 = _track('active');
      final t2 = _track('queued');
      final activePartFile = store.audioFileFor('active_test.mp3.part');
      final activeStarted = Completer<void>();
      final cleanupDone = Completer<void>();
      var siblingDispatched = false;
      var detachedBeforeCleanupFinished = false;
      var partExistsOnReturn = true;

      late final DownloadScheduler scheduler;
      scheduler = DownloadScheduler(
        store: store,
        networkProbe: networkProbe,
        getFreeDiskBytes: () async => 10 * 1024 * 1024 * 1024,
        maxConcurrent: 1,
        maxRetries: 0,
        retryDelay: Duration.zero,
        minFreeDiskBytes: 200 * 1024 * 1024,
        progressThrottle: const Duration(milliseconds: 20),
        foregroundYieldDelay: const Duration(milliseconds: 20),
        wifiOnlySettingKey: 'download_wifi_only',
        onExecuteTask: (task, token) async {
          if (task.taskId == 'task_active') {
            activePartFile.writeAsBytesSync([1, 2, 3, 4]);
            scheduler.registerPartCleanup(token, cleanupDone);
            if (!activeStarted.isCompleted) activeStarted.complete();
            await token.whenCancel;
            await Future<void>.delayed(const Duration(milliseconds: 30));
            detachedBeforeCleanupFinished =
                store.getCollectionTracks('user:sync_col').isEmpty;
            store.deleteFileBestEffort(activePartFile);
            scheduler.unregisterPartCleanup(token, cleanupDone);
            if (!cleanupDone.isCompleted) cleanupDone.complete();
            scheduler.finishTaskSlot(task.taskId, token);
            return;
          }
          if (task.taskId == 'task_queued') {
            siblingDispatched = true;
            scheduler.finishTaskSlot(task.taskId, token);
          }
        },
      );
      addTearDown(scheduler.dispose);

      store.upsertCollection(
        const DownloadCollectionRecord(
          collectionId: 'user:sync_col',
          kind: 'user',
          sourceListId: 'sync_col',
          name: 'Sync Col',
          preferredQuality: '320k',
          autoSync: true,
          totalCount: 2,
          createdAt: 1000,
          updatedAt: 1000,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'user:sync_col',
            trackKey: buildTrackKey(t1),
            position: 0,
            trackJson: jsonEncode(t1.toJson()),
            status: DownloadTaskStatus.queued,
            addedAt: 1000,
          ),
          DownloadCollectionTrackRecord(
            collectionId: 'user:sync_col',
            trackKey: buildTrackKey(t2),
            position: 1,
            trackJson: jsonEncode(t2.toJson()),
            status: DownloadTaskStatus.queued,
            addedAt: 1001,
          ),
        ],
      );
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'task_active',
          trackKey: buildTrackKey(t1),
          musicId: t1.musicId,
          source: t1.source,
          name: t1.name,
          singer: t1.singer,
          trackJson: jsonEncode(t1.toJson()),
          requestedQuality: '320k',
          targetSingle: false,
          targetCollections: const ['user:sync_col'],
          status: DownloadTaskStatus.queued,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'task_queued',
          trackKey: buildTrackKey(t2),
          musicId: t2.musicId,
          source: t2.source,
          name: t2.name,
          singer: t2.singer,
          trackJson: jsonEncode(t2.toJson()),
          requestedQuality: '320k',
          targetSingle: false,
          targetCollections: const ['user:sync_col'],
          status: DownloadTaskStatus.queued,
          createdAt: 1001,
          updatedAt: 1001,
        ),
      );

      scheduler.init();
      await activeStarted.future.timeout(const Duration(seconds: 2));

      final sync = DownloadPlaylistSync(
        store: store,
        scheduler: scheduler,
        enqueueOrBindTrack: ({
          required track,
          required requestedQuality,
          required targetSingle,
          required targetCollectionId,
          required allowCellular,
          required now,
        }) {},
        removeCollection: (colId) async => store.removeCollection(colId),
      );

      await sync.onUserPlaylistTracksRemoved('sync_col', [t1, t2]);
      partExistsOnReturn = activePartFile.existsSync();

      expect(detachedBeforeCleanupFinished, isTrue);
      expect(cleanupDone.isCompleted, isTrue);
      expect(partExistsOnReturn, isFalse);
      expect(siblingDispatched, isFalse);
      expect(store.getCollectionTracks('user:sync_col'), isEmpty);
      expect(store.listTasks(), isEmpty);
    });
  });

  group('DownloadService removal & dispose race regressions', () {
    List<FileSystemEntity> listPartFiles() {
      if (!store.audioDir.existsSync()) return const [];
      return store.audioDir
          .listSync()
          .where((entity) => entity.path.endsWith('.part'))
          .toList();
    }

    Future<void> waitForPartFileBytes() async {
      final deadline = DateTime.now().add(const Duration(seconds: 2));
      while (DateTime.now().isBefore(deadline)) {
        final parts = listPartFiles();
        if (parts.isNotEmpty) {
          final file = parts.first;
          if (file is File && file.existsSync() && file.lengthSync() > 0) {
            return;
          }
        }
        await Future<void>.delayed(const Duration(milliseconds: 10));
      }
      fail('Timed out waiting for active .part file with written bytes');
    }

    Future<({DownloadService service, StreamController<List<int>> controller, List<String> resolvedIds})>
        createStreamingService({
      int maxConcurrent = 1,
      Duration onCancelDelay = const Duration(milliseconds: 40),
    }) async {
      final resolvedIds = <String>[];
      final activeController = StreamController<List<int>>(
        onCancel: () async {
          if (onCancelDelay > Duration.zero) {
            await Future<void>.delayed(onCancelDelay);
          }
        },
      );
      final service = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        getFreeDiskBytes: () async => 10 * 1024 * 1024 * 1024,
        maxConcurrent: maxConcurrent,
        maxRetries: 0,
        retryDelay: Duration.zero,
        progressThrottle: const Duration(milliseconds: 10),
        foregroundYieldDelay: const Duration(milliseconds: 10),
        resolveAudioStream: (track, quality, token) async {
          resolvedIds.add(track.id);
          return ResolvedDownloadAudio(
            stream: activeController.stream,
            fileType: 'mp3',
            actualQuality: quality,
            contentLength: 4096,
          );
        },
      );
      await service.init();
      return (
        service: service,
        controller: activeController,
        resolvedIds: resolvedIds,
      );
    }

    test('Review Focus #4: removeSingleTracks awaits active .part cleanup and ignores late chunks', () async {
      final h = await createStreamingService();
      addTearDown(() async {
        await h.service.dispose();
        if (!h.controller.isClosed) await h.controller.close();
      });

      final t1 = _track('rm_single');
      final k1 = buildTrackKey(t1);
      await h.service.enqueueTracks([t1], '320k');
      h.controller.add(List<int>.filled(64, 0x11));
      await waitForPartFileBytes();

      await h.service.removeSingleTracks([k1]);
      expect(listPartFiles(), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);

      if (!h.controller.isClosed) {
        h.controller.add(List<int>.filled(64, 0x22));
        await h.controller.close();
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(listPartFiles(), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);
    });

    test('Review Focus #4: removeCollection awaits active .part cleanup and ignores late chunks', () async {
      final h = await createStreamingService();
      addTearDown(() async {
        await h.service.dispose();
        if (!h.controller.isClosed) await h.controller.close();
      });

      final t1 = _track('rm_col');
      final k1 = buildTrackKey(t1);
      await h.service.enqueueCollection(
        const DownloadCollectionMeta(
          collectionId: 'online:wy:rm_col',
          kind: 'online',
          sourceListId: 'rm_col',
          sourcePlatform: 'wy',
          name: 'Remove Col',
        ),
        [t1],
        '320k',
      );
      h.controller.add(List<int>.filled(64, 0x12));
      await waitForPartFileBytes();

      await h.service.removeCollection('online:wy:rm_col');
      expect(listPartFiles(), isEmpty);
      expect(store.getCollection('online:wy:rm_col'), isNull);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);

      if (!h.controller.isClosed) {
        h.controller.add(List<int>.filled(64, 0x23));
        await h.controller.close();
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(listPartFiles(), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);
    });

    test('Review Focus #4: detachTrackFromCollection awaits active .part cleanup and ignores late chunks', () async {
      final h = await createStreamingService();
      addTearDown(() async {
        await h.service.dispose();
        if (!h.controller.isClosed) await h.controller.close();
      });

      final t1 = _track('detach_col');
      final k1 = buildTrackKey(t1);
      await h.service.enqueueCollection(
        const DownloadCollectionMeta(
          collectionId: 'online:wy:detach_col',
          kind: 'online',
          sourceListId: 'detach_col',
          sourcePlatform: 'wy',
          name: 'Detach Col',
        ),
        [t1],
        '320k',
      );
      h.controller.add(List<int>.filled(64, 0x13));
      await waitForPartFileBytes();

      await h.service.detachTrackFromCollection('online:wy:detach_col', k1);
      expect(listPartFiles(), isEmpty);
      expect(store.getCollectionTracks('online:wy:detach_col'), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);

      if (!h.controller.isClosed) {
        h.controller.add(List<int>.filled(64, 0x24));
        await h.controller.close();
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(listPartFiles(), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);
    });

    test('Review Focus #4: onUserPlaylistTracksRemoved awaits active .part cleanup and ignores late chunks', () async {
      final h = await createStreamingService();
      addTearDown(() async {
        await h.service.dispose();
        if (!h.controller.isClosed) await h.controller.close();
      });

      final t1 = _track('pl_rm');
      final k1 = buildTrackKey(t1);
      await h.service.enqueueCollection(
        const DownloadCollectionMeta(
          collectionId: 'user:fav_race',
          kind: 'user',
          sourceListId: 'fav_race',
          name: 'Fav Race',
        ),
        [t1],
        '320k',
        autoSync: true,
      );
      h.controller.add(List<int>.filled(64, 0x14));
      await waitForPartFileBytes();

      await h.service.onUserPlaylistTracksRemoved('fav_race', [t1]);
      expect(listPartFiles(), isEmpty);
      expect(store.getCollectionTracks('user:fav_race'), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);

      if (!h.controller.isClosed) {
        h.controller.add(List<int>.filled(64, 0x25));
        await h.controller.close();
      }
      await Future<void>.delayed(const Duration(milliseconds: 30));
      expect(listPartFiles(), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
      expect(store.listTasks(), isEmpty);
    });

    test('Review Focus #5: mixed active + queued removeSingleTracks never dispatches queued sibling', () async {
      final h = await createStreamingService(maxConcurrent: 1);
      addTearDown(() async {
        await h.service.dispose();
        if (!h.controller.isClosed) await h.controller.close();
      });

      final t1 = _track('mix_s1');
      final t2 = _track('mix_s2');
      await h.service.enqueueTracks([t1, t2], '320k');
      h.controller.add(List<int>.filled(64, 0x31));
      await waitForPartFileBytes();

      await h.service.removeSingleTracks([buildTrackKey(t1), buildTrackKey(t2)]);
      expect(listPartFiles(), isEmpty);
      expect(store.listTasks(), isEmpty);
      expect(h.resolvedIds, [t1.id]);

      await Future<void>.delayed(const Duration(milliseconds: 40));
      expect(h.resolvedIds, [t1.id]);
      expect(listPartFiles(), isEmpty);
    });

    test('Review Focus #5: mixed active + queued removeCollection never dispatches queued sibling', () async {
      final h = await createStreamingService(maxConcurrent: 1);
      addTearDown(() async {
        await h.service.dispose();
        if (!h.controller.isClosed) await h.controller.close();
      });

      final t1 = _track('mix_c1');
      final t2 = _track('mix_c2');
      await h.service.enqueueCollection(
        const DownloadCollectionMeta(
          collectionId: 'online:wy:mix_col',
          kind: 'online',
          sourceListId: 'mix_col',
          sourcePlatform: 'wy',
          name: 'Mix Col',
        ),
        [t1, t2],
        '320k',
      );
      h.controller.add(List<int>.filled(64, 0x32));
      await waitForPartFileBytes();

      await h.service.removeCollection('online:wy:mix_col');
      expect(listPartFiles(), isEmpty);
      expect(store.getCollection('online:wy:mix_col'), isNull);
      expect(store.listTasks(), isEmpty);
      expect(h.resolvedIds, [t1.id]);

      await Future<void>.delayed(const Duration(milliseconds: 40));
      expect(h.resolvedIds, [t1.id]);
      expect(listPartFiles(), isEmpty);
    });

    test('Review Focus #5: concurrent dispose during removeSingleTracks cleanup preserves SQLite deletion', () async {
      final h = await createStreamingService(maxConcurrent: 1);
      addTearDown(() async {
        if (!h.controller.isClosed) await h.controller.close();
      });

      final t1 = _track('race_dispose');
      final k1 = buildTrackKey(t1);
      await h.service.enqueueTracks([t1], '320k');
      h.controller.add(List<int>.filled(64, 0x41));
      await waitForPartFileBytes();

      final removeFuture = h.service.removeSingleTracks([k1]);
      final disposeFuture = h.service.dispose();
      await Future.wait([removeFuture, disposeFuture]);

      expect(listPartFiles(), isEmpty);
      expect(store.listTasks(), isEmpty);
      expect(store.getDownloadedTrack(k1), isNull);
    });
  });
}
