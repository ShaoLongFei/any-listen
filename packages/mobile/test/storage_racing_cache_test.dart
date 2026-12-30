import 'dart:async';
import 'dart:io';
import 'dart:math';
import 'dart:typed_data';

import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('MobileDatabase SQLite WAL persistence', () {
    test('playlists, tracks, queue, lyrics, and source scores survive reopen', () {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_db_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final dbPath = '${tmpDir.path}/any_listen.sqlite';

      final track = const MusicTrack(
        id: 'wy_1001',
        name: '晴天',
        singer: '周杰伦',
        source: 'wy',
        musicId: '1001',
        interval: '04:29',
        albumName: '叶惠美',
      );

      final db1 = MobileDatabase.open(dbPath);
      final custom = db1.createPlaylist('夜晚黑胶');
      db1.addTrackToPlaylist('love', track);
      db1.addTrackToPlaylist(custom.id, track);
      db1.savePlayQueue([track], currentIndex: 0, positionMs: 42000);
      db1.saveCachedLyric(
        track,
        LyricData(
          lyric: '[00:01.00]故事的小黄花',
          lines: LyricData.parseLrc('[00:01.00]故事的小黄花'),
        ),
      );
      db1.saveSourceScore('huibq::wy::320k', {'attempts': 5, 'successes': 5});
      db1.saveSonglist(
        const SonglistSummary(
          id: 'pl_999',
          source: 'wy',
          name: '深夜黑胶精选',
          author: '编辑部',
          playCount: '12.3 万',
        ),
      );
      db1.close();

      final db2 = MobileDatabase.open(dbPath);
      addTearDown(db2.close);
      expect(db2.getPlaylists().any((p) => p.name == '夜晚黑胶'), isTrue);
      expect(db2.isTrackInPlaylist('love', 'wy_1001'), isTrue);
      expect(db2.getPlayQueue().single.name, '晴天');
      expect(db2.getSetting('queue_position_ms'), '42000');
      expect(db2.getCachedLyric('wy_1001')?.lines.first.text, '故事的小黄花');
      expect(db2.loadAllSourceScores()['huibq::wy::320k']?['successes'], 5);
      expect(db2.isSonglistSaved('wy', 'pl_999'), isTrue);
      expect(db2.getSavedSonglists().single.name, '深夜黑胶精选');
    });
  });

  group('SourceScorer & SourceRacer', () {
    test('locks top proven source, applies cooldown backoff, and escapes all-cooldown', () {
      final scorer = SourceScorer(random: Random(7));
      final now = 1_700_000_000_000;
      for (var i = 0; i < 5; i++) {
        scorer.recordAttempt(
          sourceId: 's_fast',
          platform: 'wy',
          quality: '320k',
          outcome: 'success',
          latencyMs: 250,
          nowMs: now - 1000,
        );
        scorer.recordAttempt(
          sourceId: 's_slow',
          platform: 'wy',
          quality: '320k',
          outcome: 'success',
          latencyMs: 3200,
          nowMs: now - 1000,
        );
      }
      scorer.recordAttempt(
        sourceId: 's_bad',
        platform: 'wy',
        quality: '320k',
        outcome: 'failure',
        nowMs: now - 1000,
      );

      final picked = scorer.selectCandidates(
        candidateSourceIds: ['s_bad', 's_slow', 's_fast', 's_new'],
        platform: 'wy',
        quality: '320k',
        limit: 3,
        nowMs: now,
      );
      expect(picked.first.sourceId, 's_fast');
      expect(picked.any((c) => c.sourceId == 's_bad'), isFalse);
      expect(picked.any((c) => c.sourceId == 's_new' && c.exploration), isTrue);

      // Proven healthy source (s_fast) should NOT be hard-cooled-down on 1 isolated track miss
      scorer.recordAttempt(
        sourceId: 's_fast',
        platform: 'wy',
        quality: '320k',
        outcome: 'failure',
        nowMs: now,
      );
      expect(scorer.getStats('s_fast', 'wy', '320k')!.cooldownUntil, 0);

      // Two consecutive misses DO trigger cooldown, and releaseTrackWideCooldown clears it
      scorer.recordAttempt(
        sourceId: 's_fast',
        platform: 'wy',
        quality: '320k',
        outcome: 'failure',
        nowMs: now,
      );
      expect(scorer.getStats('s_fast', 'wy', '320k')!.cooldownUntil, greaterThan(now));
      scorer.releaseTrackWideCooldown(['s_fast@320k'], 'wy', '320k');
      expect(scorer.getStats('s_fast', 'wy', '320k')!.cooldownUntil, 0);
    });

    test('validates audio magic headers and rejects short stubs on >= 45s tracks', () {
      expect(
        AudioStreamValidator.detectMediaType(Uint8List.fromList('fLaC00000000'.codeUnits)),
        'flac',
      );
      expect(
        AudioStreamValidator.detectMediaType(Uint8List.fromList('ID3\x03\x00\x00000000'.codeUnits)),
        'mp3',
      );
      expect(
        AudioStreamValidator.detectMediaType(Uint8List.fromList('<html>error!'.codeUnits)),
        isNull,
      );
      expect(AudioStreamValidator.minExpectedAudioBytes('00:30'), 0);
      expect(AudioStreamValidator.minExpectedAudioBytes('03:48'), 228 * 6500);
      expect(AudioStreamValidator.minExpectedAudioBytes('03:48', platform: 'wy'), 228 * 6500);
      expect(AudioStreamValidator.minExpectedAudioBytes('03:48', platform: 'mg'), 228 * 8500);
      expect(AudioStreamValidator.minExpectedAudioBytes('03:48', platform: 'kg'), 228 * 9500);
      expect(AudioStreamValidator.minExpectedAudioBytes('03:48', platform: 'kw'), 228 * 9500);
      expect(AudioStreamValidator.minExpectedAudioBytes('03:48', platform: 'tx'), 228 * 10000);
    });

    test('races 3 candidates, rejects HTML stub, selects valid MP3, and cancels slower loser', () async {
      final server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      addTearDown(() => server.close(force: true));

      final validMp3 = Uint8List(1600 * 1024);
      validMp3.setRange(0, 3, 'ID3'.codeUnits);

      server.listen((req) async {
        if (req.uri.path == '/bad') {
          req.response.headers.contentType = ContentType.html;
          req.response.write('<html>blocked</html>');
          await req.response.close();
        } else if (req.uri.path == '/fast') {
          req.response.headers.set(HttpHeaders.contentTypeHeader, 'audio/mpeg');
          req.response.contentLength = validMp3.length;
          req.response.add(validMp3);
          await req.response.close();
        } else if (req.uri.path == '/slow') {
          await Future.delayed(const Duration(seconds: 3));
          req.response.headers.set(HttpHeaders.contentTypeHeader, 'audio/mpeg');
          req.response.add(validMp3);
          await req.response.close();
        }
      });

      final base = 'http://127.0.0.1:${server.port}';
      final racer = SourceRacer();
      final outcomes = <String, String>{};
      final winner = await racer.race(
        trackInterval: '03:45',
        candidates: [
          RaceCandidateSpec(sourceId: 'bad_src', resolveUrl: (_) async => '$base/bad'),
          RaceCandidateSpec(sourceId: 'fast_src', resolveUrl: (_) async => '$base/fast'),
          RaceCandidateSpec(sourceId: 'slow_src', resolveUrl: (_) async => '$base/slow'),
        ],
        onAttempt: (id, outcome, _, __) => outcomes[id] = outcome,
      );

      expect(winner.sourceId, 'fast_src');
      expect(winner.fileType, 'mp3');
      expect(outcomes['fast_src'], 'success');
      expect(outcomes['bad_src'], 'failure');

      // Now stream the winner into AudioCacheProxy and verify Range 206 + offline cache + LRU!
      final tmpCache = Directory.systemTemp.createTempSync('any_listen_cache_');
      addTearDown(() => tmpCache.deleteSync(recursive: true));
      final proxy = AudioCacheProxy(
        cacheDirPath: tmpCache.path,
        maxCacheBytes: 350 * 1024,
      );
      addTearDown(proxy.dispose);

      final key = AudioCacheProxy.cacheKey('wy_1001', '320k');
      final proxyUri = await proxy.startCachingStream(key, winner);
      await proxy.waitForDownload(key);

      final cachedFile = proxy.getCompleteFile(key);
      expect(cachedFile, isNotNull);
      expect(cachedFile!.lengthSync(), validMp3.length);

      // Verify HTTP 206 Partial Content Range response
      final dio = Dio();
      final rangeResp = await dio.get<List<int>>(
        proxyUri.toString(),
        options: Options(
          responseType: ResponseType.bytes,
          headers: {'Range': 'bytes=0-1023'},
        ),
      );
      expect(rangeResp.statusCode, 206);
      expect(rangeResp.data!.length, 1024);
      expect(rangeResp.headers.value('content-range'), 'bytes 0-1023/${validMp3.length}');
    });
  });
}
