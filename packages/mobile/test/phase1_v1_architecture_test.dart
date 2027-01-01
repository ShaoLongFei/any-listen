import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:audio_service/audio_service.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/app/app_providers.dart';
import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/contracts/track_normalizer.dart';
import 'package:koda_mobile/core/download/download_models.dart';
import 'package:koda_mobile/core/download/download_service.dart';
import 'package:koda_mobile/core/download/download_store.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/net/network_probe.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/playback_queue_controller.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/roam/roam_engine.dart';
import 'package:koda_mobile/core/roam/roam_models.dart';
import 'package:koda_mobile/core/roam/roam_profile_store.dart';
import 'package:koda_mobile/core/roam/wy_graph_client.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/features/widgets/track_tile.dart';
import 'package:koda_mobile/theme/journal_theme.dart';
import 'package:path/path.dart' as p;
import 'package:sqlite3/sqlite3.dart' as raw_sqlite;

final Uint8List _kTinyPng = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
);

MusicTrack _mkTrack(
  int index, {
  String source = 'wy',
  String? picUrl,
  int? durationMs = 215000,
  PlatformTrackExtra? extra,
}) {
  return MusicTrack(
    id: '$source:$index',
    name: 'Track $index',
    singer: 'Artist $index',
    source: source,
    musicId: '$index',
    albumName: 'Album $index',
    durationMs: durationMs,
    picUrl: picUrl,
    platformExtra: extra,
  );
}

void main() {
  group('Strong-typed Domain Models (AudioQuality, PlatformTrackExtra, MusicTrack)', () {
    test('AudioQuality exposes all 8 tiers, fallback chains, and wire parsing', () {
      expect(AudioQuality.values.length, 8);
      expect(AudioQuality.k128.rank, lessThan(AudioQuality.k320.rank));
      expect(AudioQuality.k320.rank, lessThan(AudioQuality.flac.rank));
      expect(AudioQuality.flac.rank, lessThan(AudioQuality.flac24bit.rank));
      expect(AudioQuality.flac24bit.rank, lessThan(AudioQuality.dolby.rank));
      expect(AudioQuality.dolby.rank, lessThan(AudioQuality.master.rank));

      expect(AudioQuality.fromWire(' FLAC '), AudioQuality.flac);
      expect(AudioQuality.fromWire('320K'), AudioQuality.k320);
      expect(AudioQuality.fromWire('unknown_tier'), isNull);
      expect(AudioQuality.fromWireOrDefault('unknown_tier'), AudioQuality.k128);

      expect(
        AudioQuality.downloadableTiers.map((q) => q.wireValue).toList(),
        const ['128k', '320k', 'flac', 'flac24bit'],
      );
      expect(
        AudioQuality.master.fallbackOrder.map((q) => q.wireValue).toList(),
        const ['master', 'flac24bit', 'flac', '320k', '128k'],
      );
    });

    test('PlatformTrackExtra sealed variants round-trip JSON and build canonical TrackIds', () {
      const variants = <PlatformTrackExtra>[
        WyTrackExtra(songId: '186016', albumId: '18886', artistIds: ['6452', '6453']),
        TxTrackExtra(
          songMid: '0039MnYb0qxYhV',
          songId: '97773',
          mediaMid: '0039MnYb0qxYhV',
          albumMid: '000MkMni19ClKG',
        ),
        KgTrackExtra(audioId: '12345', fileHash: 'AABBCCDD11223344', albumId: '991'),
        KwTrackExtra(songId: '228908', albumId: '777'),
        MgTrackExtra(songId: '60054701923', copyrightId: '60054701923', lrcUrl: 'https://mg/lrc'),
        UnknownTrackExtra(platform: 'custom', nativeId: 'abc123', raw: {'foo': 'bar'}),
      ];

      for (final extra in variants) {
        final decoded = PlatformTrackExtra.fromJson(extra.toJson());
        expect(decoded, equals(extra), reason: 'round-trip ${extra.runtimeType}');
        expect(decoded.hashCode, equals(extra.hashCode));
        final trackId = buildTrackId(extra);
        expect(isCanonicalTrackId(trackId), isTrue, reason: 'canonical $trackId');
      }

      // Verify toLxMusicInfo preserves platform-specific keys for LX JS sources.
      final txTrack = MusicTrack(
        id: 'tx:0039MnYb0qxYhV',
        name: '晴天',
        singer: '周杰伦',
        source: 'tx',
        musicId: '0039MnYb0qxYhV',
        durationMs: 269000,
        qualities: const {
          AudioQuality.k320: TrackQualityMeta(sizeStr: '10.2MB'),
          AudioQuality.flac: TrackQualityMeta(sizeStr: '31.5MB'),
        },
        platformExtra: const TxTrackExtra(
          songMid: '0039MnYb0qxYhV',
          songId: '97773',
          mediaMid: '0039MnYb0qxYhV',
          albumMid: '000MkMni19ClKG',
        ),
      );
      final lx = txTrack.toLxMusicInfo();
      expect(lx['songmid'], '0039MnYb0qxYhV');
      expect(lx['strMediaMid'], '0039MnYb0qxYhV');
      expect(lx['interval'], '04:29');
      expect((lx['types'] as Map).keys, containsAll(['320k', 'flac']));
    });

    test('MusicTrack supports value equality, full copyWith, durationMs <-> interval, and isPreview', () {
      final a = MusicTrack(
        id: 'wy_186016',
        name: '晴天',
        singer: '周杰伦',
        source: 'wy',
        musicId: '186016',
        durationMs: 269000,
        albumName: '叶惠美',
        isPreview: true,
        year: 2003,
        trackNo: 3,
        discNo: 1,
        qualities: const {AudioQuality.flac: TrackQualityMeta(sizeStr: '30MB')},
      );
      final b = MusicTrack(
        id: 'wy:186016',
        name: '晴天',
        singer: '周杰伦',
        source: 'wy',
        musicId: '186016',
        interval: '04:29',
        albumName: '叶惠美',
        isPreview: true,
        year: 2003,
        trackNo: 3,
        discNo: 1,
        qualities: const {AudioQuality.flac: TrackQualityMeta(sizeStr: '30MB')},
      );

      expect(a.id, 'wy:186016');
      expect(a.interval, '04:29');
      expect(b.durationMs, 269000);
      expect(a, equals(b));
      expect(a.hashCode, equals(b.hashCode));

      final updated = a.copyWith(
        picUrl: 'https://img.example.com/qingtian.jpg',
        isPreview: false,
        durationMs: 270000,
      );
      expect(updated.picUrl, 'https://img.example.com/qingtian.jpg');
      expect(updated.isPreview, isFalse);
      expect(updated.interval, '04:30');
      expect(updated, isNot(equals(a)));
    });

    test('TrackNormalizer unifies title/artist normalization and fingerprints', () {
      expect(TrackNormalizer.normalizeTitle('晴天 (Live)'), '晴天');
      expect(TrackNormalizer.normalizeTitle('晴天 - Live版'), '晴天');
      expect(TrackNormalizer.splitArtists('周杰伦 / 费玉清 feat. 方文山'), ['周杰伦', '费玉清', '方文山']);
      expect(TrackNormalizer.primaryArtist('周杰伦、费玉清'), '周杰伦');
      expect(TrackNormalizer.trackFingerprint('晴天（Live）', '周杰伦'), '晴天|周杰伦');
    });
  });

  group('Greenfield Dual SQLite v1 Architecture', () {
    late Directory tmpDir;
    late MobileDatabase db;
    late DownloadStore store;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('al_v1_arch_');
      db = MobileDatabase.open(
        p.join(tmpDir.path, 'any_listen_app.sqlite'),
        cachePath: p.join(tmpDir.path, 'any_listen_cache.sqlite'),
      );
      store = DownloadStore(
        db: db,
        downloadsRootDir: Directory(p.join(tmpDir.path, 'downloads')),
      );
    });

    tearDown(() {
      db.close();
      if (tmpDir.existsSync()) {
        tmpDir.deleteSync(recursive: true);
      }
    });

    test('creates separate app.sqlite and cache.sqlite with PRAGMA user_version = 1 and FK enforcement', () {
      expect(File(p.join(tmpDir.path, 'any_listen_app.sqlite')).existsSync(), isTrue);
      expect(File(p.join(tmpDir.path, 'any_listen_cache.sqlite')).existsSync(), isTrue);
      expect(db.appDb.select('PRAGMA user_version').first.values.first, 1);
      expect(db.cacheDb.select('PRAGMA user_version').first.values.first, 1);
      expect(db.appDb.select('PRAGMA foreign_keys').first.values.first, 1);

      // No dead legacy max_cache_mb setting in app_kv.
      expect(db.getSetting('max_cache_mb'), isNull);

      // Unified bool encoding '1'/'0'.
      db.setBoolSetting('custom_flag', true);
      expect(db.getSetting('custom_flag'), '1');
      expect(db.getBoolSetting('custom_flag'), isTrue);
      db.setBoolSetting('custom_flag', false);
      expect(db.getSetting('custom_flag'), '0');
      expect(db.getBoolSetting('custom_flag'), isFalse);
    });

    test('central tracks table has no cascade delete and gcOrphanTracks collects only unreferenced tracks', () {
      final tPlaylist = _mkTrack(1);
      final tOrphan = _mkTrack(2);
      final tHistory = _mkTrack(3);
      final tLyric = _mkTrack(4);

      final pl = db.createPlaylist('Test PL');
      db.addTrackToPlaylist(pl.id, tPlaylist);
      db.addTrackToPlaylist(pl.id, tOrphan);
      db.addTrackToPlaylist('last_played', tHistory);
      db.saveDownloadedLyric(
        tLyric.id,
        name: tLyric.name,
        singer: tLyric.singer,
        lyric: '[00:00.00]Kept',
      );

      // Removing tOrphan from playlist does NOT cascade-delete tracks row.
      db.removeTrackFromPlaylist(pl.id, tOrphan.id);
      expect(db.getTrack(tOrphan.trackKey), isNotNull);

      // gcOrphanTracks removes ONLY tOrphan while preserving referenced tracks.
      final collected = db.gcOrphanTracks();
      expect(collected, 1);
      expect(db.getTrack(tOrphan.trackKey), isNull);
      expect(db.getTrack(tPlaylist.trackKey), isNotNull);
      expect(db.getTrack(tHistory.trackKey), isNotNull);
      expect(db.getTrack(tLyric.trackKey), isNotNull);

      // Deleting the playlist cascades playlist_tracks, making tPlaylist eligible for GC.
      db.deletePlaylist(pl.id);
      expect(
        db.appDb.select('SELECT 1 FROM playlist_tracks WHERE playlist_id = ?', [pl.id]),
        isEmpty,
      );
      expect(db.getTrack(tPlaylist.trackKey), isNotNull);
      expect(db.gcOrphanTracks(), 1);
      expect(db.getTrack(tPlaylist.trackKey), isNull);
    });

    test('sparse REAL ordering rebalances automatically when gap drops below 1e-6', () {
      final t1 = _mkTrack(101);
      final t2 = _mkTrack(102);
      final pl = db.createPlaylist('Sparse Order');
      db.addTrackToPlaylist(pl.id, t1);
      db.addTrackToPlaylist(pl.id, t2);

      // Force positions very close (< 1e-6) and insert a third track between them.
      db.appDb.execute(
        'UPDATE playlist_tracks SET position = 1.0 WHERE playlist_id = ? AND track_key = ?',
        [pl.id, t1.trackKey],
      );
      db.appDb.execute(
        'UPDATE playlist_tracks SET position = 1.0000005 WHERE playlist_id = ? AND track_key = ?',
        [pl.id, t2.trackKey],
      );

      final tMid = _mkTrack(103);
      db.insertOrMovePlaylistTrackBetween(
        pl.id,
        tMid,
        prevPosition: 1.0,
        nextPosition: 1.0000005,
      );

      final ordered = db.getPlaylistTracks(pl.id);
      expect(ordered.map((t) => t.trackKey).toList(), [t1.trackKey, tMid.trackKey, t2.trackKey]);

      final positions = db.appDb
          .select(
            'SELECT position FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC',
            [pl.id],
          )
          .map((r) => (r['position'] as num).toDouble())
          .toList();
      expect(positions[1] - positions[0], greaterThan(100.0));
      expect(positions[2] - positions[1], greaterThan(100.0));
    });

    test('user_lyrics and cached_lyrics persist all 4 lyric columns including awlyric', () {
      final t = _mkTrack(201);
      db.saveCachedLyric(
        t,
        LyricData(
          lyric: '[00:00.00]Line',
          tlyric: '[00:00.00]译文',
          rlyric: '[00:00.00]roman',
          awlyric: '[0,400](0,200)Li(200,200)ne',
          lines: LyricData.parseLrc('[00:00.00]Line'),
        ),
      );
      final cached = db.getCachedLyric(t.id);
      expect(cached?.awlyric, '[0,400](0,200)Li(200,200)ne');
      expect(cached?.tlyric, '[00:00.00]译文');

      db.saveDownloadedLyric(
        t.id,
        name: t.name,
        singer: t.singer,
        lyric: '[00:00.00]UserLine',
        tlyric: '[00:00.00]用户译文',
        rlyric: '[00:00.00]user_roman',
        awlyric: '[0,500](0,500)UserLine',
      );
      final userLyric = db.getDownloadedLyric(t.id);
      expect(userLyric?.awlyric, '[0,500](0,500)UserLine');
    });

    test('structured roam_events, roam_weights, and roam_recent replace roam_profile_v1 blob', () {
      final profileStore = RoamProfileStore(db: db);
      final t = _mkTrack(301);
      final fp = TrackNormalizer.trackFingerprint(t.name, t.singer);
      profileStore.recordFeedback(
        track: t,
        fingerprint: fp,
        artist: t.singer,
        event: RoamFeedbackType.complete,
        tags: const ['华语', '流行'],
        nowMs: 1_700_000_000_000,
      );
      profileStore.recordFeedback(
        track: t,
        fingerprint: fp,
        artist: t.singer,
        event: RoamFeedbackType.like,
        tags: const ['华语'],
        nowMs: 1_700_000_010_000,
      );

      // Verify structured tables hold the data and no roam_profile_v1 blob exists.
      expect(
        db.appDb.select('SELECT COUNT(*) AS c FROM roam_events').first['c'],
        2,
      );
      expect(
        db.appDb.select('SELECT COUNT(*) AS c FROM roam_weights').first['c'],
        greaterThanOrEqualTo(3),
      );
      expect(
        db.appDb.select('SELECT COUNT(*) AS c FROM roam_recent').first['c'],
        1,
      );
      expect(
        db.appDb.select("SELECT 1 FROM app_kv WHERE key = 'roam_profile_v1'"),
        isEmpty,
      );

      // Reload a fresh store instance from SQLite and verify state fidelity.
      final reloaded = RoamProfileStore(db: db).loadProfile();
      expect(reloaded.events.length, 2);
      expect(reloaded.recentPlayed[fp], 1_700_000_010_000);
      expect(reloaded.artistAffinity[t.singer]?.score ?? 0, greaterThan(0));
      expect(reloaded.tagWeights['华语']?.score ?? 0, greaterThan(0));
    });

    test('dislike_rules enforces unique constraint without duplicate rows', () {
      db.addDislike('晴天::周杰伦', name: '晴天', singer: '周杰伦');
      db.addDislike('晴天::周杰伦', name: '晴天', singer: '周杰伦');
      final rows = db.appDb.select('SELECT COUNT(*) AS c FROM dislike_rules');
      expect(rows.first['c'], 1);
    });

    test('app_logs batches pruning every 50 writes and retains maxRetainedLogs', () {
      for (var i = 0; i < 460; i++) {
        db.appendLog('info', 'msg $i', tag: 'test');
      }
      final count = (db.cacheDb.select('SELECT COUNT(*) AS c FROM app_logs').first['c'] as num).toInt();
      expect(count, lessThanOrEqualTo(MobileDatabase.maxRetainedLogs + MobileDatabase.logPruneBatchThreshold));
      expect(count, lessThan(460));
    });

    test('AudioCacheProxy persists audio_cache_entries in cache.sqlite and survives restart with LRU last_access_at', () async {
      final cacheDir = p.join(tmpDir.path, 'audio_cache');
      final proxy1 = AudioCacheProxy(cacheDirPath: cacheDir, db: db);
      final keyA = AudioCacheProxy.cacheKey('wy:401', '320k');
      final keyB = AudioCacheProxy.cacheKey('wy:402', '320k');
      final bytes = Uint8List(512)..setRange(0, 3, 'ID3'.codeUnits);

      for (final key in [keyA, keyB]) {
        await proxy1.startCachingStream(
          key,
          ValidatedAudioStream(
            sourceId: 'mock',
            url: 'https://example.com/$key.mp3',
            fileType: 'mp3',
            contentType: 'audio/mpeg',
            contentLength: bytes.length,
            prefixChunks: [bytes],
            remainingStream: const Stream<Uint8List>.empty(),
            cancelToken: CancelToken(),
            latencyMs: 5,
          ),
        );
        await proxy1.waitForDownload(key);
      }

      // Backdate keyA's last_access_at in cache.sqlite, then read keyA to bump LRU.
      db.cacheDb.execute(
        'UPDATE audio_cache_entries SET last_access_at = 1000 WHERE cache_key = ?',
        [keyA],
      );
      final hitFile = proxy1.getCompleteFile(keyA);
      expect(hitFile, isNotNull);
      await proxy1.dispose();

      // Verify index.json is NOT created and updated last_access_at persisted in SQLite.
      expect(File(p.join(cacheDir, 'index.json')).existsSync(), isFalse);
      final rowA = db.cacheDb.select(
        'SELECT last_access_at FROM audio_cache_entries WHERE cache_key = ?',
        [keyA],
      ).single;
      expect((rowA['last_access_at'] as num).toInt(), greaterThan(1000));

      // Reopen a fresh proxy pointing at the same cacheDir + db -> index restored.
      final proxy2 = AudioCacheProxy(cacheDirPath: cacheDir, db: db);
      addTearDown(proxy2.dispose);
      expect(proxy2.cachedTrackCount, 2);
      expect(proxy2.totalCacheBytes(), 1024);
      expect(proxy2.getCompleteFile(keyA)?.existsSync(), isTrue);
    });

    test('DownloadStore.totalDownloadBytes uses pure SQL audio_size_bytes + cover_size_bytes without disk stat', () {
      final t1 = _mkTrack(501);
      final t2 = _mkTrack(502);
      // Intentionally do NOT write physical files to disk to prove zero sync File.lengthSync calls.
      store.upsertDownloadedTrack(
        DownloadedTrackRecord(
          trackKey: buildTrackKey(t1),
          track: t1,
          isSingle: true,
          requestedQuality: '320k',
          actualQuality: '320k',
          audioFileKey: 'a1.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 1000,
          coverFileKey: 'shared_cover.png',
          coverSizeBytes: 250,
          downloadedAt: 1000,
          updatedAt: 1000,
        ),
      );
      store.upsertDownloadedTrack(
        DownloadedTrackRecord(
          trackKey: buildTrackKey(t2),
          track: t2,
          isSingle: true,
          requestedQuality: '320k',
          actualQuality: '320k',
          audioFileKey: 'a2.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 2000,
          coverFileKey: 'shared_cover.png',
          coverSizeBytes: 250,
          downloadedAt: 1001,
          updatedAt: 1001,
        ),
      );
      // Deduplicated shared_cover.png counted once: 1000 + 2000 + 250 = 3250.
      expect(store.totalDownloadBytes(), 3250);
    });

    test('cache.sqlite self-heals on corrupt bytes and wrong user_version without harming app.sqlite', () {
      final appPath = p.join(tmpDir.path, 'heal_app.sqlite');
      final cachePath = p.join(tmpDir.path, 'heal_cache.sqlite');

      // 1. Seed durable playlist data in app.sqlite.
      final db1 = MobileDatabase.open(appPath, cachePath: cachePath);
      final pl = db1.createPlaylist('Keep Me');
      final track = _mkTrack(801);
      db1.addTrackToPlaylist(pl.id, track);
      db1.saveCatalogSnapshot('snap_1', '{"v":1}');
      db1.close();

      // 2. Corrupt cache.sqlite with invalid garbage bytes.
      File(cachePath).writeAsStringSync('NOT A VALID SQLITE FILE CORRUPT DATA!!!', flush: true);

      final db2 = MobileDatabase.open(appPath, cachePath: cachePath);
      expect(db2.cacheUserVersion, MobileDatabase.schemaVersion);
      expect(db2.appUserVersion, MobileDatabase.schemaVersion);
      expect(db2.getPlaylistTracks(pl.id).map((t) => t.trackKey).toList(), [track.trackKey]);
      expect(db2.getCatalogSnapshot('snap_1'), isNull);
      db2.close();

      // 3. Inject future/wrong user_version = 99 and a bogus table into cache.sqlite.
      final rawCache = raw_sqlite.sqlite3.open(cachePath);
      rawCache.execute('CREATE TABLE legacy_bogus (id INTEGER PRIMARY KEY);');
      rawCache.execute('PRAGMA user_version = 99;');
      rawCache.close();

      final db3 = MobileDatabase.open(appPath, cachePath: cachePath);
      addTearDown(db3.close);
      expect(db3.cacheUserVersion, MobileDatabase.schemaVersion);
      expect(
        db3.cacheDb.select("SELECT 1 FROM sqlite_master WHERE name = 'legacy_bogus'"),
        isEmpty,
      );
      expect(db3.getPlaylistTracks(pl.id).map((t) => t.trackKey).toList(), [track.trackKey]);
    });

    test('app.sqlite backs up to .bak and rebuilds cleanly on corrupt bytes or incompatible user_version', () {
      final appPath = p.join(tmpDir.path, 'corrupt_app.sqlite');
      final cachePath = p.join(tmpDir.path, 'corrupt_cache.sqlite');

      // 1. Corrupt app.sqlite bytes -> backs up to .bak and opens clean v1.
      const garbage = 'CORRUPT_APP_DB_HEADER_BYTES';
      File(appPath).writeAsStringSync(garbage, flush: true);
      final db1 = MobileDatabase.open(appPath, cachePath: cachePath);
      expect(db1.appUserVersion, MobileDatabase.schemaVersion);
      expect(File('$appPath.bak').existsSync(), isTrue);
      expect(File('$appPath.bak').readAsStringSync(), garbage);
      db1.close();

      // 2. Incompatible user_version = 99 on app.sqlite -> backs up and rebuilds v1.
      final rawApp = raw_sqlite.sqlite3.open(appPath);
      rawApp.execute('CREATE TABLE old_v99_table (x INTEGER);');
      rawApp.execute('PRAGMA user_version = 99;');
      rawApp.close();

      final db2 = MobileDatabase.open(appPath, cachePath: cachePath);
      addTearDown(db2.close);
      expect(db2.appUserVersion, MobileDatabase.schemaVersion);
      expect(
        db2.appDb.select("SELECT 1 FROM sqlite_master WHERE name = 'old_v99_table'"),
        isEmpty,
      );
      expect(File('$appPath.bak').existsSync(), isTrue);
    });

    test('sparse REAL rebalance preserves exact middle target slot in playlists (not hardcoded index 1)', () {
      final tracks = [for (var i = 0; i < 5; i++) _mkTrack(900 + i)];
      final pl = db.createPlaylist('Middle Rebalance');
      for (final t in tracks) {
        db.addTrackToPlaylist(pl.id, t);
      }
      // Force dense gap (< 1e-6) between index 2 and index 3 (NOT index 0 and 1).
      db.appDb.execute(
        'UPDATE playlist_tracks SET position = 3072.0 WHERE playlist_id = ? AND track_key = ?',
        [pl.id, tracks[2].trackKey],
      );
      db.appDb.execute(
        'UPDATE playlist_tracks SET position = 3072.0000004 WHERE playlist_id = ? AND track_key = ?',
        [pl.id, tracks[3].trackKey],
      );

      final tMid = _mkTrack(999);
      db.insertOrMovePlaylistTrackBetween(
        pl.id,
        tMid,
        prevPosition: 3072.0,
        nextPosition: 3072.0000004,
      );

      final ordered = db.getPlaylistTracks(pl.id);
      expect(
        ordered.map((t) => t.trackKey).toList(),
        [
          tracks[0].trackKey,
          tracks[1].trackKey,
          tracks[2].trackKey,
          tMid.trackKey,
          tracks[3].trackKey,
          tracks[4].trackKey,
        ],
      );
    });
  });

  group('Immutable PlaybackQueueController & OS Windowed Media Sync', () {
    late Directory tmpDir;
    late MobileDatabase db;
    late DownloadStore store;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('al_v1_queue_');
      db = MobileDatabase.open(':memory:');
      store = DownloadStore(
        db: db,
        downloadsRootDir: Directory(p.join(tmpDir.path, 'downloads')),
      );
    });

    tearDown(() {
      db.close();
      if (tmpDir.existsSync()) {
        tmpDir.deleteSync(recursive: true);
      }
    });

    test('queue returns cached identical immutable snapshot until mutated, supports O(1) index, and persists queueContextId & shuffleOrder', () {
      final ctrl = PlaybackQueueController(db: db);
      final t1 = _mkTrack(1);
      final t2 = _mkTrack(2);
      final t3 = _mkTrack(3);
      final t4 = _mkTrack(4);

      ctrl.playTracks(
        [t1, t2, t3],
        startIndex: 1,
        queueContextId: 'playlist:love',
      );
      final snap1 = ctrl.queue;
      final snap2 = ctrl.queue;
      expect(identical(snap1, snap2), isTrue);
      expect(() => snap1.add(t4), throwsUnsupportedError);
      expect(ctrl.indexOfTrackId(t2.id), 1);
      expect(ctrl.indexOfTrackId('wy_3'), 2);

      // Incremental mutations replace the cached reference.
      ctrl.addToQueueNext(t4);
      final snap3 = ctrl.queue;
      expect(identical(snap1, snap3), isFalse);
      expect(snap3.map((t) => t.id).toList(), [t1.id, t2.id, t4.id, t3.id]);

      ctrl.cycleLoopMode(); // listLoop -> singleLoop
      ctrl.cycleLoopMode(); // singleLoop -> shuffle
      expect(ctrl.loopMode, PlaybackLoopMode.shuffle);
      final savedShuffle = ctrl.shuffleOrder;
      expect(savedShuffle.length, 4);

      // Reconstruct controller from DB and restore persisted queue, context, loopMode, shuffleOrder.
      final restored = PlaybackQueueController(db: db);
      restored.restoreFromDb();
      expect(restored.queue.map((t) => t.id).toList(), [t1.id, t2.id, t4.id, t3.id]);
      expect(restored.currentIndex, 1);
      expect(restored.queueContextId, 'playlist:love');
      expect(restored.loopMode, PlaybackLoopMode.shuffle);
      expect(restored.shuffleOrder, savedShuffle);
    });

    test('55 consecutive addToQueueNext calls trigger multiple sparse-order rebalances and match restoreFromDb 100%', () {
      final ctrl = PlaybackQueueController(db: db);
      final initial = [_mkTrack(1), _mkTrack(2), _mkTrack(3), _mkTrack(4)];
      ctrl.playTracks(initial, startIndex: 1, queueContextId: 'playlist:rebalance');

      // 55 consecutive insertions right after index 1 (current = wy:2) halve 1024.0
      // well past 1e-6 (30+ halvings) and trigger multiple SQLite rebalances.
      for (var i = 0; i < 55; i++) {
        ctrl.addToQueueNext(_mkTrack(1000 + i));
      }

      final memIds = ctrl.queue.map((t) => t.id).toList();
      expect(memIds.length, 59);
      expect(memIds[0], 'wy:1');
      expect(memIds[1], 'wy:2');
      // Last inserted track (1054) must be immediately after current (wy:2),
      // followed in reverse order down to 1000, then wy:3, wy:4.
      expect(memIds[2], 'wy:1054');
      expect(memIds[56], 'wy:1000');
      expect(memIds[57], 'wy:3');
      expect(memIds[58], 'wy:4');

      final restored = PlaybackQueueController(db: db);
      restored.restoreFromDb();
      expect(restored.queue.map((t) => t.id).toList(), memIds);
      expect(restored.currentIndex, 1);
      expect(restored.queueContextId, 'playlist:rebalance');
    });

    test('AnyListenAudioHandler syncs windowed OS queue (max 50) and uses local Uri.file for downloaded track artUri', () async {
      final cacheProxy = AudioCacheProxy(
        cacheDirPath: p.join(tmpDir.path, 'cache'),
        db: db,
      );
      addTearDown(cacheProxy.dispose);
      final catalog = CatalogEngine(bundleCode: '');
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      final resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: cacheProxy,
        downloadStore: store,
      );
      addTearDown(resolver.dispose);

      // Seed local cover for track 60.
      final t60 = _mkTrack(60, picUrl: 'https://remote.example.com/60.jpg');
      store.ensureDirectories();
      final localCover = store.coverFileFor('wy_60.png')..writeAsBytesSync(_kTinyPng);
      store.audioFileFor('wy_60.mp3').writeAsBytesSync(Uint8List(64));
      store.upsertDownloadedTrack(
        DownloadedTrackRecord(
          trackKey: buildTrackKey(t60),
          track: t60,
          isSingle: true,
          requestedQuality: '320k',
          actualQuality: '320k',
          audioFileKey: 'wy_60.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 64,
          coverFileKey: 'wy_60.png',
          coverSizeBytes: _kTinyPng.length,
          downloadedAt: 1000,
          updatedAt: 1000,
        ),
      );

      final handler = AnyListenAudioHandler(db: db, resolver: resolver);
      expect(
        handler.resolveMediaArtUriForTrack(t60),
        Uri.file(localCover.path),
      );

      final tracks = [
        for (var i = 0; i < 120; i++)
          i == 60 ? t60 : _mkTrack(i, picUrl: 'https://remote.example.com/$i.jpg'),
      ];

      final osQueueItems = <List<MediaItem>>[];
      final sub = handler.queue.listen(osQueueItems.add);
      addTearDown(sub.cancel);
      addTearDown(handler.disposeHandler);

      // Let constructor's async DB restore settle before seeding the 120-track queue.
      await Future<void>.delayed(const Duration(milliseconds: 25));
      handler.seedQueueForTest(tracks, currentIndex: 60);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      expect(osQueueItems.isNotEmpty, isTrue);
      final latestWindow = osQueueItems.last;
      expect(latestWindow.length, AnyListenAudioHandler.osQueueWindowSize);
      final item60 = latestWindow.firstWhere((m) => m.id == t60.id);
      expect(item60.artUri, Uri.file(localCover.path));
    });
  });

  group('Reactive In-Memory Read-Models (TrackTile without sync DB in build)', () {
    testWidgets('TrackTile reacts to lovedTrackKeysProvider and downloadedTrackIndexProvider', (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('al_v1_reactive_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));

      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = DownloadStore(
        db: db,
        downloadsRootDir: Directory(p.join(tmpDir.path, 'downloads')),
      );
      final cacheProxy = AudioCacheProxy(
        cacheDirPath: p.join(tmpDir.path, 'cache'),
        db: db,
      );
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      final dlService = DownloadService(
        store: store,
        db: db,
        cacheProxy: cacheProxy,
        networkProbe: probe,
        resolveAudioStream: (_, _, _) async => null,
      );
      await dlService.init();
      addTearDown(dlService.dispose);

      final catalog = CatalogEngine(bundleCode: '');
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        downloadStore: store,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);

      final services = MobileAppServices(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        resolver: resolver,
        audioHandler: AnyListenAudioHandler(db: db, resolver: resolver),
        roamEngine: RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog)),
        downloadStore: store,
        downloadService: dlService,
        networkProbe: probe,
      );

      final track = _mkTrack(701);

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: MaterialApp(
            theme: JournalTheme.light(),
            home: Scaffold(
              body: TrackTile(track: track, onTap: () {}),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.byIcon(Icons.favorite_border_rounded), findsOneWidget);
      expect(find.byIcon(Icons.download_done_rounded), findsNothing);

      // Tap love button -> LovedTrackKeysNotifier updates in-memory set and SQLite reactively.
      await tester.tap(find.byIcon(Icons.favorite_border_rounded));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.favorite_rounded), findsOneWidget);
      expect(db.isTrackInPlaylist('love', track.trackKey), isTrue);

      // Add downloaded track + refresh reactive index -> download badge appears.
      store.ensureDirectories();
      store.audioFileFor('t701.mp3').writeAsBytesSync(Uint8List(64));
      store.upsertDownloadedTrack(
        DownloadedTrackRecord(
          trackKey: buildTrackKey(track),
          track: track,
          isSingle: true,
          requestedQuality: '320k',
          actualQuality: '320k',
          audioFileKey: 't701.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 64,
          downloadedAt: 1000,
          updatedAt: 1000,
        ),
      );
      dlService.refreshDownloadedIndex();
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.download_done_rounded), findsOneWidget);
    });

    test('searchHistoryProvider caches, deduplicates, caps at 12, and clears reactively', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final tmpDir = Directory.systemTemp.createTempSync('al_v1_search_hist_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final store = DownloadStore(
        db: db,
        downloadsRootDir: Directory(p.join(tmpDir.path, 'downloads')),
      );
      final cacheProxy = AudioCacheProxy(
        cacheDirPath: p.join(tmpDir.path, 'cache'),
        db: db,
      );
      addTearDown(cacheProxy.dispose);
      final probe = NetworkProbeService(useNativeChannel: false);
      addTearDown(probe.dispose);
      final catalog = CatalogEngine(bundleCode: '');
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        downloadStore: store,
        networkProbe: probe,
      );
      addTearDown(resolver.dispose);
      final services = MobileAppServices(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        resolver: resolver,
        audioHandler: AnyListenAudioHandler(db: db, resolver: resolver),
        roamEngine: RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog)),
        downloadStore: store,
        networkProbe: probe,
      );
      addTearDown(services.downloadService.dispose);

      db.addSearchHistory('晴天');
      final container = ProviderContainer(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
      );
      addTearDown(container.dispose);

      expect(container.read(searchHistoryProvider), ['晴天']);
      container.read(searchHistoryProvider.notifier).add('夜曲');
      container.read(searchHistoryProvider.notifier).add('晴天');
      expect(container.read(searchHistoryProvider), ['晴天', '夜曲']);
      expect(db.getSearchHistory(limit: 12), ['晴天', '夜曲']);

      for (var i = 0; i < 15; i++) {
        container.read(searchHistoryProvider.notifier).add('kw_$i');
      }
      expect(container.read(searchHistoryProvider).length, 12);
      expect(container.read(searchHistoryProvider).first, 'kw_14');

      container.read(searchHistoryProvider.notifier).clear();
      expect(container.read(searchHistoryProvider), isEmpty);
      expect(db.getSearchHistory(limit: 12), isEmpty);
    });
  });
}
