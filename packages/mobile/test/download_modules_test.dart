import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:any_listen_mobile/core/download/download_enrichment_service.dart';
import 'package:any_listen_mobile/core/download/download_models.dart';
import 'package:any_listen_mobile/core/download/download_store.dart';
import 'package:any_listen_mobile/core/download/download_types.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/net/network_probe.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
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
}
