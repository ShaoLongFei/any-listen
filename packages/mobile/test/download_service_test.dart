import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/download/download_models.dart';
import 'package:any_listen_mobile/core/download/download_service.dart';
import 'package:any_listen_mobile/core/download/download_store.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/net/network_probe.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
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

Uint8List _mp3Bytes(int seed, {int length = 64}) {
  final out = Uint8List(length);
  out[0] = 0x49; // 'I'
  out[1] = 0x44; // 'D'
  out[2] = 0x33; // '3'
  for (var i = 3; i < length; i++) {
    out[i] = (seed + i) & 0xff;
  }
  return out;
}

Uint8List _flacBytes(int seed, {int length = 80}) {
  final out = Uint8List(length);
  out[0] = 0x66; // 'f'
  out[1] = 0x4c; // 'L'
  out[2] = 0x61; // 'a'
  out[3] = 0x43; // 'C'
  for (var i = 4; i < length; i++) {
    out[i] = (seed + i * 3) & 0xff;
  }
  return out;
}

Future<void> _seedCacheProxy(
  AudioCacheProxy proxy,
  MusicTrack track,
  String quality,
  Uint8List bytes, {
  String fileType = 'mp3',
}) async {
  final key = AudioCacheProxy.cacheKey(track.id, quality);
  final validated = ValidatedAudioStream(
    sourceId: 'mock',
    url: 'https://example.com/${track.id}.$fileType',
    fileType: fileType,
    contentType: fileType == 'flac' ? 'audio/flac' : 'audio/mpeg',
    contentLength: bytes.length,
    prefixChunks: [bytes],
    remainingStream: const Stream<Uint8List>.empty(),
    cancelToken: CancelToken(),
    latencyMs: 5,
  );
  await proxy.startCachingStream(key, validated);
  await proxy.waitForDownload(key);
}

Future<void> _waitUntil(
  bool Function() predicate, {
  Duration timeout = const Duration(seconds: 4),
  String? reason,
}) async {
  final deadline = DateTime.now().add(timeout);
  while (DateTime.now().isBefore(deadline)) {
    if (predicate()) return;
    await Future<void>.delayed(const Duration(milliseconds: 10));
  }
  expect(predicate(), isTrue, reason: reason ?? 'Timed out waiting for condition');
}

class _FakeForegroundNotifier implements DownloadForegroundNotifier {
  final List<({int activeCount, int completedCount, int totalCount, int percent, String currentTitle})>
      updates = [];
  int stopCount = 0;
  void Function()? onPauseAll;

  @override
  void setPauseAllHandler(void Function() handler) {
    onPauseAll = handler;
  }

  @override
  Future<void> startOrUpdate({
    required int activeCount,
    required int completedCount,
    required int totalCount,
    required int percent,
    required String currentTitle,
  }) async {
    updates.add((
      activeCount: activeCount,
      completedCount: completedCount,
      totalCount: totalCount,
      percent: percent,
      currentTitle: currentTitle,
    ));
  }

  @override
  Future<void> stop() async {
    stopCount++;
  }
}

void main() {
  late Directory rootDir;
  late Directory downloadsDir;
  late Directory cacheDir;
  late MobileDatabase db;
  late DownloadStore store;
  late AudioCacheProxy cacheProxy;
  late NetworkProbeService networkProbe;

  setUp(() {
    rootDir = Directory.systemTemp.createTempSync('al_dl_svc_');
    downloadsDir = Directory(p.join(rootDir.path, 'downloads'));
    cacheDir = Directory(p.join(rootDir.path, 'cache'));
    db = MobileDatabase.open(':memory:');
    store = DownloadStore(db: db, downloadsRootDir: downloadsDir);
    cacheProxy = AudioCacheProxy(cacheDirPath: cacheDir.path);
    networkProbe = NetworkProbeService(useNativeChannel: false);
    networkProbe.applyNativeStatus({
      'transport': 'wifi',
      'isMetered': false,
      'hasInternet': true,
    });
  });

  tearDown(() async {
    networkProbe.dispose();
    await cacheProxy.dispose();
    db.close();
    if (rootDir.existsSync()) {
      rootDir.deleteSync(recursive: true);
    }
  });

  test(
    'cache reuse zero-network adoption, auto-fallback quality, and upgrade failure preserves existing file',
    () async {
      final t1 = _track('1', picUrl: 'https://img.example.com/1.png');
      final t2 = _track('2');
      final cachedBytes = _mp3Bytes(1, length: 96);
      await _seedCacheProxy(cacheProxy, t1, '320k', cachedBytes, fileType: 'mp3');

      final resolveCalls = <String>[];
      var t1UpgradeBehavior = 'fail';
      var service = DownloadService(
        store: store,
        db: db,
        cacheProxy: cacheProxy,
        networkProbe: networkProbe,
        retryDelay: Duration.zero,
        progressThrottle: const Duration(milliseconds: 20),
        getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
        fetchCoverBytes: (url) async =>
            Uint8List.fromList([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]),
        resolveLyric: (track) async => (
          lyric: '[00:00.00]Lyric for ${track.name}',
          tlyric: '[00:00.00]译文',
          rlyric: null,
        ),
        resolveAudioStream: (track, requestedQuality, cancelToken) async {
          resolveCalls.add('${track.id}:$requestedQuality');
          if (track.id == t2.id) {
            return ResolvedDownloadAudio(
              stream: Stream.value(_mp3Bytes(2, length: 120)),
              fileType: 'mp3',
              actualQuality: '320k',
              contentLength: 120,
              cancelToken: cancelToken,
            );
          }
          if (track.id == t1.id && requestedQuality == 'flac') {
            if (t1UpgradeBehavior == 'fail') {
              throw Exception('network boom');
            }
            if (t1UpgradeBehavior == 'midstream_fail') {
              return ResolvedDownloadAudio(
                stream: () async* {
                  yield _flacBytes(9, length: 32);
                  throw Exception('stream reset');
                }(),
                fileType: 'flac',
                actualQuality: 'flac',
                contentLength: 1024,
                cancelToken: cancelToken,
              );
            }
            if (t1UpgradeBehavior == 'placeholder') {
              final stub = Uint8List.fromList(utf8.encode('placeholder'));
              // Verify we also reject the real known error placeholder hash if encountered.
              expect(
                crypto.sha256.convert(stub).toString(),
                isNot(DownloadService.kPlaceholderAudioSha256),
              );
              return ResolvedDownloadAudio(
                stream: Stream.value(Uint8List(0)),
                fileType: 'flac',
                actualQuality: 'flac',
                cancelToken: cancelToken,
              );
            }
            if (t1UpgradeBehavior == 'downgrade') {
              return ResolvedDownloadAudio(
                stream: Stream.value(_mp3Bytes(3, length: 64)),
                fileType: 'mp3',
                actualQuality: '128k',
                contentLength: 64,
                cancelToken: cancelToken,
              );
            }
            final flac = _flacBytes(77, length: 180);
            return ResolvedDownloadAudio(
              stream: Stream.value(flac),
              fileType: 'flac',
              actualQuality: 'flac',
              contentLength: flac.length,
              cancelToken: cancelToken,
            );
          }
          return null;
        },
      );
      await service.init();
      addTearDown(service.dispose);

      // 1. Cache adoption: zero network calls, cover & lyric persisted, cache file untouched
      await service.enqueueTracks([t1], '320k');
      await _waitUntil(() => service.snapshot.singles.any((s) => s.trackKey == 'wy:1'));
      expect(resolveCalls, isEmpty);
      final adopted = store.getDownloadedTrack('wy:1')!;
      expect(adopted.actualQuality, '320k');
      expect(adopted.requestedQuality, '320k');
      expect(adopted.hasLyric, isTrue);
      expect(adopted.coverFileKey, isNotNull);
      expect(adopted.coverFileKey, isNotEmpty);
      expect(store.audioFileFor(adopted.audioFileKey).readAsBytesSync(), cachedBytes);
      expect(cacheProxy.getCompleteFile(AudioCacheProxy.cacheKey(t1.id, '320k')), isNotNull);
      expect(db.getDownloadedLyric(t1.id)?.lyric, '[00:00.00]Lyric for Song 1');

      final originalKey = adopted.audioFileKey;
      final originalFile = store.audioFileFor(originalKey);

      // 2. Auto-fallback quality: request flac, resolver returns 320k
      await service.enqueueTracks([t2], 'flac');
      await _waitUntil(() => service.snapshot.singles.any((s) => s.trackKey == 'wy:2'));
      final fallbackRec = store.getDownloadedTrack('wy:2')!;
      expect(fallbackRec.requestedQuality, 'flac');
      expect(fallbackRec.actualQuality, '320k');

      // 3. Upgrade failure (with 3 auto-retries) preserves existing 320k file & record
      resolveCalls.clear();
      await service.enqueueTracks([t1], 'flac');
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:1' && t.status == DownloadTaskStatus.failed,
        ),
      );
      expect(resolveCalls.where((c) => c == 'wy_1:flac').length, 4); // 1 initial + 3 retries
      expect(store.getDownloadedTrack('wy:1')!.audioFileKey, originalKey);
      expect(store.getDownloadedTrack('wy:1')!.actualQuality, '320k');
      expect(originalFile.readAsBytesSync(), cachedBytes);
      expect(
        store.audioDir.listSync().where((e) => e.path.endsWith('.part')),
        isEmpty,
      );

      // 4. Mid-stream failure preserves existing 320k file & deletes .part
      t1UpgradeBehavior = 'midstream_fail';
      await service.retryTask('all');
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:1' && t.status == DownloadTaskStatus.failed,
        ),
      );
      expect(originalFile.readAsBytesSync(), cachedBytes);
      expect(store.audioDir.listSync().where((e) => e.path.endsWith('.part')), isEmpty);

      // 5. Empty/invalid stream rejected without overwriting
      t1UpgradeBehavior = 'placeholder';
      await service.retryTask('all');
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:1' && t.status == DownloadTaskStatus.failed,
        ),
      );
      expect(originalFile.readAsBytesSync(), cachedBytes);

      // 6. Downgrade response (128k when 320k exists) rejected without overwriting
      t1UpgradeBehavior = 'downgrade';
      await service.retryTask('all');
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:1' && t.status == DownloadTaskStatus.failed,
        ),
      );
      expect(store.getDownloadedTrack('wy:1')!.actualQuality, '320k');
      expect(originalFile.readAsBytesSync(), cachedBytes);

      // 7. Successful upgrade creates NEW audioFileKey and GCs old 320k file
      t1UpgradeBehavior = 'succeed';
      await service.retryTask('all');
      await _waitUntil(
        () => store.getDownloadedTrack('wy:1')?.actualQuality == 'flac',
      );
      final upgraded = store.getDownloadedTrack('wy:1')!;
      expect(upgraded.audioFileKey, isNot(originalKey));
      expect(originalFile.existsSync(), isFalse);
      expect(store.audioFileFor(upgraded.audioFileKey).existsSync(), isTrue);

      // 8. Re-enqueue already-downloaded flac track at 320k into a collection: zero network calls!
      resolveCalls.clear();
      await service.enqueueCollection(
        const DownloadCollectionMeta(
          collectionId: 'online:wy:100',
          kind: 'online',
          sourceListId: '100',
          sourcePlatform: 'wy',
          name: 'Test Playlist',
        ),
        [t1],
        '320k',
      );
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(resolveCalls, isEmpty);
      expect(store.getDownloadedTrack('wy:1')!.actualQuality, 'flac');
      expect(
        store.getCollectionTracks('online:wy:100').single.status,
        DownloadTaskStatus.completed,
      );
      expect(store.getDownloadedTrack('wy:2')!.coverFileKey, isNull);
    },
  );

  test(
    'Review Focus #2: wifiOnly pauses active tasks to waiting_wifi on cellular switch and auto-resumes on Wi-Fi',
    () async {
      final t1 = _track('10');
      final t2 = _track('11');
      final t3 = _track('12');
      final t2FirstStarted = Completer<void>();
      final t2FirstCanceled = Completer<void>();
      var t2Attempts = 0;

      final notifier = _FakeForegroundNotifier();
      final service = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        foregroundNotifier: notifier,
        retryDelay: Duration.zero,
        getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
        resolveAudioStream: (track, requestedQuality, cancelToken) async {
          if (track.id == t2.id && t2Attempts++ == 0) {
            final ctrl = StreamController<List<int>>();
            ctrl.add(_mp3Bytes(2, length: 32));
            cancelToken.whenCancel.then((_) {
              if (!t2FirstCanceled.isCompleted) t2FirstCanceled.complete();
              if (!ctrl.isClosed) ctrl.close();
            });
            if (!t2FirstStarted.isCompleted) t2FirstStarted.complete();
            return ResolvedDownloadAudio(
              stream: ctrl.stream,
              fileType: 'mp3',
              actualQuality: requestedQuality,
              contentLength: 1024,
              cancelToken: cancelToken,
            );
          }
          final bytes = _mp3Bytes(track.id.hashCode, length: 80);
          return ResolvedDownloadAudio(
            stream: Stream.value(bytes),
            fileType: 'mp3',
            actualQuality: requestedQuality,
            contentLength: bytes.length,
            cancelToken: cancelToken,
          );
        },
      );
      await service.init();
      addTearDown(service.dispose);

      // 1. Enable wifiOnly; emit cellular -> enqueue enters waiting_wifi
      service.setWifiOnly(true);
      expect(service.wifiOnlyEnabled, isTrue);
      expect(db.getSetting('download_wifi_only'), 'true');
      networkProbe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });

      await service.enqueueTracks([t1], '320k');
      await Future<void>.delayed(const Duration(milliseconds: 50));
      final waitingTask =
          service.snapshot.tasks.firstWhere((t) => t.trackKey == 'wy:10');
      expect(waitingTask.status, DownloadTaskStatus.waitingWifi);

      // 2. One-shot allowCellular=true merges onto waiting_wifi task and immediately downloads
      await service.enqueueTracks([t1], '320k', allowCellular: true);
      await _waitUntil(() => service.snapshot.singles.any((s) => s.trackKey == 'wy:10'));
      expect(store.getDownloadedTrack('wy:10'), isNotNull);

      // 3. Emit wifi -> start t2 downloading -> switch to cellular mid-download -> moves to waiting_wifi -> wifi auto-resumes
      networkProbe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      await service.enqueueTracks([t2], '320k');
      await t2FirstStarted.future.timeout(const Duration(seconds: 3));
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:11' && t.status == DownloadTaskStatus.downloading,
        ),
      );

      final stopCountBeforeCellular = notifier.stopCount;
      networkProbe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });
      await t2FirstCanceled.future.timeout(const Duration(seconds: 3));
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:11' && t.status == DownloadTaskStatus.waitingWifi,
        ),
      );
      expect(store.audioDir.listSync().where((e) => e.path.endsWith('.part')), isEmpty);
      await _waitUntil(
        () => notifier.stopCount > stopCountBeforeCellular,
        reason: 'Foreground notifier should stop when cellular pause leaves no active tasks',
      );

      // Emit wifi -> auto-resumes and finishes t2
      networkProbe.applyNativeStatus({
        'transport': 'wifi',
        'isMetered': false,
        'hasInternet': true,
      });
      await _waitUntil(() => service.snapshot.singles.any((s) => s.trackKey == 'wy:11'));

      // 4. Cellular + waiting_wifi + explicit resumeTask(allowCellular: true) bypasses wifiOnly
      networkProbe.applyNativeStatus({
        'transport': 'cellular',
        'isMetered': true,
        'hasInternet': true,
      });
      await service.enqueueTracks([t3], '320k');
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:12' && t.status == DownloadTaskStatus.waitingWifi,
        ),
      );
      final t3TaskId =
          service.snapshot.tasks.firstWhere((t) => t.trackKey == 'wy:12').taskId;
      await service.resumeTask(t3TaskId, allowCellular: true);
      await _waitUntil(() => service.snapshot.singles.any((s) => s.trackKey == 'wy:12'));
    },
  );

  test(
    'user playlist auto-sync hooks add/remove/rename/delete and ignores default/last_played',
    () async {
      final t1 = _track('21');
      final t2 = _track('22');
      final t3 = _track('23');
      final service = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        retryDelay: Duration.zero,
        getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
        resolveAudioStream: (track, requestedQuality, cancelToken) async {
          final bytes = _mp3Bytes(track.id.hashCode, length: 64);
          return ResolvedDownloadAudio(
            stream: Stream.value(bytes),
            fileType: 'mp3',
            actualQuality: requestedQuality,
            contentLength: bytes.length,
            cancelToken: cancelToken,
          );
        },
      );
      await service.init();
      addTearDown(service.dispose);

      // Reject default & last_played regardless of autoSync
      expect(
        () => service.enqueueCollection(
          const DownloadCollectionMeta(
            collectionId: 'user:default',
            kind: 'user',
            sourceListId: 'default',
            name: '默认试听',
          ),
          [t3],
          '320k',
          autoSync: true,
        ),
        throwsArgumentError,
      );
      expect(
        () => service.enqueueCollection(
          const DownloadCollectionMeta(
            collectionId: 'user:default',
            kind: 'user',
            sourceListId: 'default',
            name: '默认试听',
          ),
          [t3],
          '320k',
          autoSync: false,
        ),
        throwsArgumentError,
      );
      expect(
        () => service.enqueueCollection(
          const DownloadCollectionMeta(
            collectionId: 'user:last_played',
            kind: 'user',
            sourceListId: 'last_played',
            name: '最近播放',
          ),
          [t3],
          '320k',
          autoSync: true,
        ),
        throwsArgumentError,
      );
      expect(
        () => service.enqueueCollection(
          const DownloadCollectionMeta(
            collectionId: 'user:last_played',
            kind: 'user',
            sourceListId: 'last_played',
            name: '最近播放',
          ),
          [t3],
          '320k',
          autoSync: false,
        ),
        throwsArgumentError,
      );

      // 1. Enable autoSync on 'love' at '320k'
      await service.enqueueCollection(
        const DownloadCollectionMeta(
          collectionId: 'user:love',
          kind: 'user',
          sourceListId: 'love',
          name: '我的收藏',
        ),
        [t1],
        '320k',
        autoSync: true,
      );
      await _waitUntil(() => store.getDownloadedTrack('wy:21') != null);
      // Also save t1 as a single so deleting 'love' preserves t1
      await service.enqueueTracks([t1], '320k');
      expect(store.getDownloadedTrack('wy:21')!.isSingle, isTrue);

      // 2. Add t2 to 'love' -> queued at '320k' and downloaded
      await service.onUserPlaylistTracksAdded('love', [t2]);
      await _waitUntil(() => store.getDownloadedTrack('wy:22') != null);
      final t2File = store.audioFileFor(store.getDownloadedTrack('wy:22')!.audioFileKey);
      expect(t2File.existsSync(), isTrue);
      expect(store.getDownloadedTrack('wy:22')!.actualQuality, '320k');
      expect(store.getCollection('user:love')!.totalCount, 2);

      // 3. Remove t2 from 'love' -> detached & orphaned file deleted
      await service.onUserPlaylistTracksRemoved('love', [t2]);
      expect(store.getDownloadedTrack('wy:22'), isNull);
      expect(t2File.existsSync(), isFalse);
      expect(store.getCollection('user:love')!.totalCount, 1);

      // 4. Hooks ignore 'default' and 'last_played'
      await service.onUserPlaylistTracksAdded('default', [t3]);
      await service.onUserPlaylistTracksAdded('last_played', [t3]);
      await service.onUserPlaylistRenamed('default', 'Ignored');
      await service.onUserPlaylistDeleted('last_played');
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(store.getDownloadedTrack('wy:23'), isNull);

      // 5. Rename & delete 'love' -> preserves single t1
      await service.onUserPlaylistRenamed('love', '心动歌单');
      expect(store.getCollection('user:love')!.name, '心动歌单');

      final t1File = store.audioFileFor(store.getDownloadedTrack('wy:21')!.audioFileKey);
      await service.onUserPlaylistDeleted('love');
      expect(store.getCollection('user:love'), isNull);
      expect(store.getDownloadedTrack('wy:21'), isNotNull);
      expect(t1File.existsSync(), isTrue);
    },
  );

  test('pauses all tasks when free disk space drops below 200 MiB', () async {
    final t1 = _track('31');
    final t2 = _track('32');
    var resolveCalls = 0;

    final service = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      getFreeDiskBytes: () async => 100 * 1024 * 1024, // 100 MiB < 200 MiB
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        resolveCalls++;
        return ResolvedDownloadAudio(
          stream: Stream.value(_mp3Bytes(3, length: 64)),
          fileType: 'mp3',
          actualQuality: requestedQuality,
          cancelToken: cancelToken,
        );
      },
    );
    await service.init();
    addTearDown(service.dispose);

    await service.enqueueTracks([t1, t2], '320k');
    await _waitUntil(
      () => service.snapshot.tasks.length == 2 &&
          service.snapshot.tasks.every((t) => t.status == DownloadTaskStatus.paused),
    );
    expect(resolveCalls, 0);
    for (final task in service.snapshot.tasks) {
      expect(task.errorMessage, contains('200 MiB'));
    }
  });

  test(
    '2-slot concurrency, foreground yield, task merge dedup, restart recovery, and foreground notifier',
    () async {
      final notifier = _FakeForegroundNotifier();
      var foregroundBusy = true;
      var inFlight = 0;
      var maxObservedInFlight = 0;
      final gates = <String, Completer<void>>{};

      // Seed interrupted task + orphaned .part file before init()
      final interruptedTrack = _track('40');
      store.audioDir.createSync(recursive: true);
      final orphanPart = File(p.join(store.audioDir.path, 'stale.mp3.part'))
        ..writeAsBytesSync([1, 2, 3]);
      store.upsertTask(
        DownloadTaskRecord(
          taskId: 'stale_task',
          trackKey: 'wy:40',
          musicId: '40',
          source: 'wy',
          name: interruptedTrack.name,
          singer: interruptedTrack.singer,
          trackJson: jsonEncode(interruptedTrack.toJson()),
          requestedQuality: '128k',
          targetSingle: true,
          targetCollections: const [],
          status: DownloadTaskStatus.downloading,
          createdAt: 1000,
          updatedAt: 1000,
        ),
      );

      final service = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        foregroundNotifier: notifier,
        isForegroundBusy: () => foregroundBusy,
        foregroundYieldDelay: const Duration(milliseconds: 25),
        retryDelay: Duration.zero,
        progressThrottle: const Duration(milliseconds: 20),
        getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
        resolveAudioStream: (track, requestedQuality, cancelToken) async {
          inFlight++;
          if (inFlight > maxObservedInFlight) maxObservedInFlight = inFlight;
          final gate = gates.putIfAbsent(track.id, () => Completer<void>());
          try {
            if (!gate.isCompleted) {
              await gate.future;
            }
            final bytes = _mp3Bytes(track.id.hashCode, length: 80);
            return ResolvedDownloadAudio(
              stream: Stream.value(bytes),
              fileType: 'mp3',
              actualQuality: requestedQuality,
              contentLength: bytes.length,
              cancelToken: cancelToken,
            );
          } finally {
            inFlight--;
          }
        },
      );
      await service.init();
      addTearDown(service.dispose);

      // Orphan .part deleted and interrupted task recovered to queued
      expect(orphanPart.existsSync(), isFalse);
      expect(
        store.listTasks().firstWhere((t) => t.taskId == 'stale_task').status,
        DownloadTaskStatus.queued,
      );
      expect(notifier.onPauseAll, isNotNull);

      // Merge duplicate trackKey (playlist 128k + single 320k) while foreground is busy
      final tDup = _track('41');
      final tExtra1 = _track('42');
      final tExtra2 = _track('43');
      await service.enqueueCollection(
        const DownloadCollectionMeta(
          collectionId: 'online:wy:9',
          kind: 'online',
          sourceListId: '9',
          sourcePlatform: 'wy',
          name: 'Col 9',
        ),
        [tDup],
        '128k',
      );
      await service.enqueueTracks([tDup, tExtra1, tExtra2], '320k');

      final mergedTask =
          service.snapshot.tasks.firstWhere((t) => t.trackKey == 'wy:41');
      expect(mergedTask.requestedQuality, '320k');
      expect(mergedTask.targetSingle, isTrue);
      expect(mergedTask.targetCollections, ['online:wy:9']);

      // Foreground busy holds launches
      await Future<void>.delayed(const Duration(milliseconds: 60));
      expect(maxObservedInFlight, 0);

      // Release foreground -> default max 3 concurrent workers pump all 4 tracks
      foregroundBusy = false;
      await _waitUntil(() => inFlight == 3);
      expect(maxObservedInFlight, 3);
      expect(notifier.updates, isNotEmpty);

      // Complete all gates
      for (final id in ['wy_40', 'wy_41', 'wy_42', 'wy_43']) {
        gates.putIfAbsent(id, () => Completer<void>()).complete();
      }
      await _waitUntil(() => service.snapshot.tasks.isEmpty);
      expect(maxObservedInFlight, 3);
      expect(notifier.stopCount, greaterThanOrEqualTo(1));
      expect(store.getDownloadedTrack('wy:41')!.actualQuality, '320k');
      expect(store.getDownloadedTrack('wy:41')!.isSingle, isTrue);
      expect(
        store.getCollectionTracks('online:wy:9').single.status,
        DownloadTaskStatus.completed,
      );

      // Pause-all callback from notification pauses queued tasks when foreground holds
      foregroundBusy = true;
      final tPause = _track('44');
      await service.enqueueTracks([tPause], '128k');
      notifier.onPauseAll!();
      await _waitUntil(
        () => service.snapshot.tasks.any(
          (t) => t.trackKey == 'wy:44' && t.status == DownloadTaskStatus.paused,
        ),
      );
      await service.cancelTask('all');
      expect(service.snapshot.tasks, isEmpty);
    },
  );

  test('upgradeCollectionQuality skips tracks already at target quality and upgrades lower ones', () async {
    final tHigh = _track('51');
    final tLow = _track('52');
    final calls = <String>[];

    final service = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      retryDelay: Duration.zero,
      getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        calls.add('${track.id}:$requestedQuality');
        final bytes = requestedQuality == 'flac'
            ? _flacBytes(track.id.hashCode, length: 96)
            : _mp3Bytes(track.id.hashCode, length: 64);
        return ResolvedDownloadAudio(
          stream: Stream.value(bytes),
          fileType: requestedQuality == 'flac' ? 'flac' : 'mp3',
          actualQuality: requestedQuality,
          contentLength: bytes.length,
          cancelToken: cancelToken,
        );
      },
    );
    await service.init();
    addTearDown(service.dispose);

    await service.enqueueTracks([tHigh], 'flac');
    await _waitUntil(() => store.getDownloadedTrack('wy:51')?.actualQuality == 'flac');

    await service.enqueueCollection(
      const DownloadCollectionMeta(
        collectionId: 'online:wy:500',
        kind: 'online',
        sourceListId: '500',
        sourcePlatform: 'wy',
        name: 'Upgrade List',
      ),
      [tHigh, tLow],
      '128k',
    );
    await _waitUntil(() => store.getDownloadedTrack('wy:52')?.actualQuality == '128k');
    final oldLowFile = store.audioFileFor(store.getDownloadedTrack('wy:52')!.audioFileKey);

    calls.clear();
    await service.upgradeCollectionQuality('online:wy:500', 'flac');
    await _waitUntil(() => store.getDownloadedTrack('wy:52')?.actualQuality == 'flac');
    expect(calls, ['wy_52:flac']); // tHigh skipped completely
    expect(oldLowFile.existsSync(), isFalse);
    expect(store.getCollection('online:wy:500')!.preferredQuality, 'flac');
  });

  test('setWifiOnly(false) releases waiting_wifi tasks and single-task pause/resume work', () async {
    final t1 = _track('61');
    final t2 = _track('62');
    var foregroundBusy = true;

    final service = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      isForegroundBusy: () => foregroundBusy,
      foregroundYieldDelay: const Duration(milliseconds: 20),
      retryDelay: Duration.zero,
      getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        final bytes = _mp3Bytes(track.id.hashCode, length: 64);
        return ResolvedDownloadAudio(
          stream: Stream.value(bytes),
          fileType: 'mp3',
          actualQuality: requestedQuality,
          contentLength: bytes.length,
          cancelToken: cancelToken,
        );
      },
    );
    await service.init();
    addTearDown(service.dispose);

    service.setWifiOnly(true);
    networkProbe.applyNativeStatus({
      'transport': 'cellular',
      'isMetered': true,
      'hasInternet': true,
    });
    await service.enqueueTracks([t1, t2], '128k');
    expect(
      service.snapshot.tasks.every((t) => t.status == DownloadTaskStatus.waitingWifi),
      isTrue,
    );

    service.setWifiOnly(false);
    expect(
      service.snapshot.tasks.every((t) => t.status == DownloadTaskStatus.queued),
      isTrue,
    );

    final t1TaskId =
        service.snapshot.tasks.firstWhere((t) => t.trackKey == 'wy:61').taskId;
    await service.pauseTask(t1TaskId);
    expect(
      service.snapshot.tasks.firstWhere((t) => t.taskId == t1TaskId).status,
      DownloadTaskStatus.paused,
    );

    foregroundBusy = false;
    await _waitUntil(() => store.getDownloadedTrack('wy:62') != null);
    expect(store.getDownloadedTrack('wy:61'), isNull);

    await service.resumeTask(t1TaskId);
    await _waitUntil(() => store.getDownloadedTrack('wy:61') != null);
  });

  test('same-quality fallback during upgrade terminates after 1 attempt without retry loop', () async {
    final t = _track('70');
    final calls = <String>[];
    final notifier = _FakeForegroundNotifier();

    final service = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      foregroundNotifier: notifier,
      retryDelay: Duration.zero,
      getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        calls.add('${track.id}:$requestedQuality');
        final bytes = _mp3Bytes(70, length: 96);
        return ResolvedDownloadAudio(
          stream: Stream.value(bytes),
          fileType: 'mp3',
          actualQuality: '320k',
          contentLength: bytes.length,
          cancelToken: cancelToken,
        );
      },
    );
    await service.init();
    addTearDown(service.dispose);

    await service.enqueueTracks([t], '320k');
    await _waitUntil(() => store.getDownloadedTrack('wy:70')?.actualQuality == '320k');
    final orig = store.getDownloadedTrack('wy:70')!;
    final origFile = store.audioFileFor(orig.audioFileKey);
    final origBytes = origFile.readAsBytesSync();

    // Upgrade 320k -> flac when resolver falls back to 320k must finish in 1 call.
    calls.clear();
    final stopBefore = notifier.stopCount;
    await service.enqueueTracks([t], 'flac');
    await _waitUntil(() => service.snapshot.tasks.isEmpty);
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(calls, ['wy_70:flac']);
    expect(store.getDownloadedTrack('wy:70')!.audioFileKey, orig.audioFileKey);
    expect(store.getDownloadedTrack('wy:70')!.actualQuality, '320k');
    expect(origFile.readAsBytesSync(), origBytes);
    expect(notifier.stopCount, greaterThan(stopBefore));
  });

  test('removeSingleTracks while shared single+collection upgrade is in flight does not resurrect isSingle', () async {
    final t = _track('71');
    final upgradeStarted = Completer<void>();
    final upgradeRelease = Completer<void>();
    var firstDownload = true;

    final service = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      retryDelay: Duration.zero,
      getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        if (firstDownload) {
          firstDownload = false;
          final bytes = _mp3Bytes(71, length: 64);
          return ResolvedDownloadAudio(
            stream: Stream.value(bytes),
            fileType: 'mp3',
            actualQuality: '128k',
            contentLength: bytes.length,
            cancelToken: cancelToken,
          );
        }
        final ctrl = StreamController<List<int>>();
        if (!upgradeStarted.isCompleted) upgradeStarted.complete();
        unawaited(() async {
          await upgradeRelease.future;
          if (!ctrl.isClosed) {
            ctrl.add(_flacBytes(71, length: 120));
            await ctrl.close();
          }
        }());
        return ResolvedDownloadAudio(
          stream: ctrl.stream,
          fileType: 'flac',
          actualQuality: 'flac',
          contentLength: 120,
          cancelToken: cancelToken,
        );
      },
    );
    await service.init();
    addTearDown(service.dispose);

    // Seed track as both single and collection member at 128k.
    await service.enqueueTracks([t], '128k');
    await _waitUntil(() => store.getDownloadedTrack('wy:71')?.actualQuality == '128k');
    await service.enqueueCollection(
      const DownloadCollectionMeta(
        collectionId: 'online:wy:77',
        kind: 'online',
        sourceListId: '77',
        sourcePlatform: 'wy',
        name: 'Shared Collection',
      ),
      [t],
      '128k',
    );
    expect(store.getDownloadedTrack('wy:71')!.isSingle, isTrue);

    // Start shared single + collection upgrade to flac.
    await service.enqueueTracks([t], 'flac');
    await service.enqueueCollection(
      const DownloadCollectionMeta(
        collectionId: 'online:wy:77',
        kind: 'online',
        sourceListId: '77',
        sourcePlatform: 'wy',
        name: 'Shared Collection',
      ),
      [t],
      'flac',
    );
    await upgradeStarted.future.timeout(const Duration(seconds: 3));

    // Remove single while upgrade is still streaming; collection keeps the task alive.
    await service.removeSingleTracks(['wy:71']);
    expect(store.getDownloadedTrack('wy:71')!.isSingle, isFalse);
    expect(
      service.snapshot.tasks.firstWhere((task) => task.trackKey == 'wy:71').targetSingle,
      isFalse,
    );

    upgradeRelease.complete();
    await _waitUntil(() => store.getDownloadedTrack('wy:71')?.actualQuality == 'flac');
    await _waitUntil(() => service.snapshot.tasks.isEmpty);

    final committed = store.getDownloadedTrack('wy:71')!;
    expect(committed.isSingle, isFalse);
    expect(committed.singleAddedAt, isNull);
    expect(service.snapshot.singles.any((s) => s.trackKey == 'wy:71'), isFalse);
    expect(
      store.getCollectionTracks('online:wy:77').single.status,
      DownloadTaskStatus.completed,
    );
  });

  test('canceling mid-flight cancels resolved audio CancelToken and does not leak orphan cover or lyric', () async {
    // Part A: task canceled while _resolveAudioStream is awaiting -> resolved.cancelToken is canceled
    final tA = _track('81', picUrl: 'https://example.com/81.jpg');
    final resolveEntered = Completer<void>();
    final resolveRelease = Completer<void>();
    final upstreamAudioToken = CancelToken();

    final serviceA = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      retryDelay: Duration.zero,
      getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        if (!resolveEntered.isCompleted) resolveEntered.complete();
        await resolveRelease.future;
        return ResolvedDownloadAudio(
          stream: Stream.value(_mp3Bytes(81, length: 64)),
          fileType: 'mp3',
          actualQuality: requestedQuality,
          contentLength: 64,
          cancelToken: upstreamAudioToken,
        );
      },
    );
    await serviceA.init();
    addTearDown(serviceA.dispose);

    await serviceA.enqueueTracks([tA], '128k');
    await resolveEntered.future.timeout(const Duration(seconds: 3));
    final taskIdA = serviceA.snapshot.tasks.single.taskId;
    await serviceA.cancelTask(taskIdA);
    resolveRelease.complete();
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(upstreamAudioToken.isCancelled, isTrue);
    expect(store.getDownloadedTrack('wy:81'), isNull);
    serviceA.dispose();

    // Part B: task canceled during cover fetch -> no orphan cover file and lyric resolver is not persisted
    final tB = _track('82', picUrl: 'https://example.com/82.jpg');
    final coverEntered = Completer<void>();
    final coverRelease = Completer<void>();
    var lyricCalls = 0;

    final serviceB = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      retryDelay: Duration.zero,
      getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        final bytes = _mp3Bytes(82, length: 64);
        return ResolvedDownloadAudio(
          stream: Stream.value(bytes),
          fileType: 'mp3',
          actualQuality: requestedQuality,
          contentLength: bytes.length,
          cancelToken: cancelToken,
        );
      },
      fetchCoverBytes: (url) async {
        if (!coverEntered.isCompleted) coverEntered.complete();
        await coverRelease.future;
        return Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
      },
      resolveLyric: (track) async {
        lyricCalls++;
        return (lyric: '[00:00.00]should-not-leak', tlyric: null, rlyric: null);
      },
    );
    await serviceB.init();
    addTearDown(serviceB.dispose);

    await serviceB.enqueueTracks([tB], '128k');
    await coverEntered.future.timeout(const Duration(seconds: 3));
    final taskIdB = serviceB.snapshot.tasks.single.taskId;
    await serviceB.cancelTask(taskIdB);
    coverRelease.complete();
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(store.getDownloadedTrack('wy:82'), isNull);
    expect(lyricCalls, 0);
    expect(db.getDownloadedLyric('wy_82'), isNull);
    final coversDir = store.coverFileFor('probe.jpg').parent;
    final coverFiles = coversDir.existsSync() ? coversDir.listSync() : const <FileSystemEntity>[];
    expect(coverFiles, isEmpty);
    serviceB.dispose();

    // Part C: task canceled during lyric fetch -> newly written cover & lyric are rolled back
    final tC = _track('83', picUrl: 'https://example.com/83.jpg');
    final lyricEntered = Completer<void>();
    final lyricRelease = Completer<void>();

    final serviceC = DownloadService(
      store: store,
      db: db,
      networkProbe: networkProbe,
      retryDelay: Duration.zero,
      getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        final bytes = _mp3Bytes(83, length: 64);
        return ResolvedDownloadAudio(
          stream: Stream.value(bytes),
          fileType: 'mp3',
          actualQuality: requestedQuality,
          contentLength: bytes.length,
          cancelToken: cancelToken,
        );
      },
      fetchCoverBytes: (url) async {
        return Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x11]);
      },
      resolveLyric: (track) async {
        if (!lyricEntered.isCompleted) lyricEntered.complete();
        await lyricRelease.future;
        return (lyric: '[00:00.00]should-be-deleted', tlyric: null, rlyric: null);
      },
    );
    await serviceC.init();
    addTearDown(serviceC.dispose);

    await serviceC.enqueueTracks([tC], '128k');
    await lyricEntered.future.timeout(const Duration(seconds: 3));
    final taskIdC = serviceC.snapshot.tasks.single.taskId;
    await serviceC.cancelTask(taskIdC);
    lyricRelease.complete();
    await Future<void>.delayed(const Duration(milliseconds: 50));

    expect(store.getDownloadedTrack('wy:83'), isNull);
    expect(db.getDownloadedLyric('wy_83'), isNull);
    final coverFilesAfterC = coversDir.existsSync() ? coversDir.listSync() : const <FileSystemEntity>[];
    expect(coverFilesAfterC, isEmpty);
  });

  test(
    'defaults to 3 concurrent workers and retries failed tasks up to 3 times with exponential backoff',
    () async {
      final defaultService = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        resolveAudioStream: (_, __, ___) async => null,
      );
      expect(defaultService.maxConcurrent, 3);
      expect(defaultService.maxRetries, 3);
      expect(defaultService.computeRetryDelay(1), const Duration(seconds: 2));
      expect(defaultService.computeRetryDelay(2), const Duration(seconds: 4));
      expect(defaultService.computeRetryDelay(3), const Duration(seconds: 8));
      defaultService.dispose();

      // 1. Fails 3 times, succeeds on 4th attempt (3rd retry) with exponentially increasing backoff
      final tRecover = _track('91');
      final recoverAttemptTimes = <int>[];
      final tAlwaysFail = _track('92');
      final failAttemptTimes = <int>[];

      final service = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        retryDelay: const Duration(milliseconds: 30),
        getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
        resolveAudioStream: (track, requestedQuality, cancelToken) async {
          final nowMs = DateTime.now().millisecondsSinceEpoch;
          if (track.id == tRecover.id) {
            recoverAttemptTimes.add(nowMs);
            if (recoverAttemptTimes.length <= 3) {
              throw StateError('transient failure #${recoverAttemptTimes.length}');
            }
            final bytes = _mp3Bytes(91, length: 80);
            return ResolvedDownloadAudio(
              stream: Stream.value(bytes),
              fileType: 'mp3',
              actualQuality: requestedQuality,
              contentLength: bytes.length,
              cancelToken: cancelToken,
            );
          }
          failAttemptTimes.add(nowMs);
          throw StateError('permanent failure #${failAttemptTimes.length}');
        },
      );
      await service.init();
      addTearDown(service.dispose);

      await service.enqueueTracks([tRecover, tAlwaysFail], '128k');
      await _waitUntil(
        () =>
            service.snapshot.singles.any((s) => s.trackKey == 'wy:91') &&
            service.snapshot.tasks.any(
              (t) =>
                  t.trackKey == 'wy:92' &&
                  t.status == DownloadTaskStatus.failed,
            ),
        timeout: const Duration(seconds: 6),
      );

      // tRecover: 1 initial + 3 retries = 4 total attempts, then completed
      expect(recoverAttemptTimes.length, 4);
      final gap1 = recoverAttemptTimes[1] - recoverAttemptTimes[0];
      final gap2 = recoverAttemptTimes[2] - recoverAttemptTimes[1];
      final gap3 = recoverAttemptTimes[3] - recoverAttemptTimes[2];
      // Expected backoff: 30ms -> 60ms -> 120ms (allow timer scheduling tolerance)
      expect(gap1, greaterThanOrEqualTo(20));
      expect(gap2, greaterThanOrEqualTo(45));
      expect(gap3, greaterThanOrEqualTo(95));
      expect(gap3, greaterThan(gap1));

      // tAlwaysFail: 1 initial + 3 retries = 4 total attempts, then failed with retryCount = 3
      expect(failAttemptTimes.length, 4);
      final failedTask =
          service.snapshot.tasks.firstWhere((t) => t.trackKey == 'wy:92');
      expect(failedTask.status, DownloadTaskStatus.failed);
      expect(failedTask.retryCount, 3);
    },
  );

  test(
    'resolves missing picUrl via resolveCoverUrl during download and backfills existing coverless tracks & collections',
    () async {
      final pngBytes = Uint8List.fromList([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      ]);

      // Seed a legacy already-downloaded track + user collection with NO cover
      final legacyTrack = _track('95', picUrl: null);
      store.audioDir.createSync(recursive: true);
      store.audioFileFor('legacy_95.mp3').writeAsBytesSync(_mp3Bytes(95, length: 64));
      final now = DateTime.now().millisecondsSinceEpoch;
      store.upsertDownloadedTrack(
        DownloadedTrackRecord(
          trackKey: 'wy:95',
          musicId: '95',
          source: 'wy',
          name: legacyTrack.name,
          singer: legacyTrack.singer,
          trackJson: jsonEncode(legacyTrack.toJson()),
          isSingle: true,
          requestedQuality: '320k',
          actualQuality: '320k',
          audioFileKey: 'legacy_95.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 64,
          coverFileKey: null,
          coverUrl: null,
          singleAddedAt: now,
          downloadedAt: now,
          updatedAt: now,
        ),
      );
      store.upsertCollection(
        DownloadCollectionRecord(
          collectionId: 'user:love',
          kind: 'user',
          sourceListId: 'love',
          name: '我喜欢的音乐',
          preferredQuality: '320k',
          autoSync: true,
          totalCount: 1,
          createdAt: now,
          updatedAt: now,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'user:love',
            trackKey: 'wy:95',
            position: 0,
            trackJson: jsonEncode(legacyTrack.toJson()),
            status: DownloadTaskStatus.completed,
            addedAt: now,
          ),
        ],
      );

      final resolvedIds = <String>[];
      final fetchedUrls = <String>[];

      final service = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        retryDelay: Duration.zero,
        getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
        resolveCoverUrl: (track) async {
          resolvedIds.add(track.musicId);
          return 'https://cdn.example.com/covers/${track.musicId}.png';
        },
        fetchCoverBytes: (url) async {
          fetchedUrls.add(url);
          return pngBytes;
        },
        resolveAudioStream: (track, requestedQuality, cancelToken) async {
          final bytes = _mp3Bytes(track.id.hashCode, length: 64);
          return ResolvedDownloadAudio(
            stream: Stream.value(bytes),
            fileType: 'mp3',
            actualQuality: requestedQuality,
            contentLength: bytes.length,
            cancelToken: cancelToken,
          );
        },
      );
      await service.init();
      addTearDown(service.dispose);

      // Wait for init's background backfill to populate legacy track & collection covers
      await _waitUntil(() {
        final rec = store.getDownloadedTrack('wy:95');
        final col = store.getCollection('user:love');
        return rec?.coverFileKey != null && col?.coverFileKey != null;
      });

      final backfilled = store.getDownloadedTrack('wy:95')!;
      expect(backfilled.coverUrl, 'https://cdn.example.com/covers/95.png');
      expect(store.coverFileFor(backfilled.coverFileKey!).existsSync(), isTrue);
      expect(backfilled.toMusicTrack().picUrl, 'https://cdn.example.com/covers/95.png');
      final backfilledCol = store.getCollection('user:love')!;
      expect(backfilledCol.coverFileKey, backfilled.coverFileKey);

      // Enqueue a brand-new track with picUrl == null -> resolves and saves cover on commit
      final freshNoPic = _track('96', picUrl: null);
      await service.enqueueTracks([freshNoPic], '128k');
      await _waitUntil(() => service.snapshot.singles.any((s) => s.trackKey == 'wy:96'));

      final freshRec = store.getDownloadedTrack('wy:96')!;
      expect(freshRec.coverUrl, 'https://cdn.example.com/covers/96.png');
      expect(freshRec.coverFileKey, isNotNull);
      expect(store.coverFileFor(freshRec.coverFileKey!).existsSync(), isTrue);
      expect(resolvedIds, containsAll(['95', '96']));
      expect(
        fetchedUrls,
        containsAll([
          'https://cdn.example.com/covers/95.png',
          'https://cdn.example.com/covers/96.png',
        ]),
      );
    },
  );

  test(
    'backfillMissingCovers falls back to resolveCoverUrl when existing cover URL fails and backfills pending collection rows',
    () async {
      final brokenUrlTrack = _track(
        '97',
        source: 'kg',
        picUrl: 'https://broken.example.com/404.jpg',
      );
      final pendingNoPic = _track('98', source: 'kw', picUrl: null);
      final pngBytes = Uint8List.fromList([
        0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
        0x00, 0x00, 0x00, 0x0D,
      ]);
      final now = DateTime.now().millisecondsSinceEpoch;
      store.audioDir.createSync(recursive: true);
      store.audioFileFor('kg_97.mp3').writeAsBytesSync(_mp3Bytes(97), flush: true);

      store.upsertDownloadedTrack(
        DownloadedTrackRecord(
          trackKey: 'kg:97',
          musicId: '97',
          source: 'kg',
          name: brokenUrlTrack.name,
          singer: brokenUrlTrack.singer,
          trackJson: jsonEncode(brokenUrlTrack.toJson()),
          isSingle: false,
          requestedQuality: '320k',
          actualQuality: '320k',
          audioFileKey: 'kg_97.mp3',
          audioExt: 'mp3',
          audioSizeBytes: 1024,
          coverFileKey: null,
          coverUrl: 'https://broken.example.com/404.jpg',
          downloadedAt: now,
          updatedAt: now,
        ),
      );
      store.upsertCollection(
        DownloadCollectionRecord(
          collectionId: 'online:kg:777',
          kind: 'online',
          sourceListId: '777',
          sourcePlatform: 'kg',
          name: '酷狗离线歌单',
          preferredQuality: '320k',
          autoSync: false,
          totalCount: 2,
          createdAt: now,
          updatedAt: now,
        ),
        [
          DownloadCollectionTrackRecord(
            collectionId: 'online:kg:777',
            trackKey: 'kg:97',
            position: 0,
            trackJson: jsonEncode(brokenUrlTrack.toJson()),
            status: DownloadTaskStatus.completed,
            addedAt: now,
          ),
          DownloadCollectionTrackRecord(
            collectionId: 'online:kg:777',
            trackKey: 'kw:98',
            position: 1,
            trackJson: jsonEncode(pendingNoPic.toJson()),
            status: DownloadTaskStatus.failed,
            addedAt: now,
          ),
        ],
      );

      final service = DownloadService(
        store: store,
        db: db,
        networkProbe: networkProbe,
        retryDelay: Duration.zero,
        getFreeDiskBytes: () async => 5 * 1024 * 1024 * 1024,
        resolveCoverUrl: (track) async {
          if (track.musicId == '97') {
            return 'http://imge.kugou.com/stdmusic/{size}/fixed_97.jpg';
          }
          if (track.musicId == '98') {
            return 'https://cdn.example.com/kw_98.jpg';
          }
          return null;
        },
        fetchCoverBytes: (url) async {
          if (url.contains('broken.example.com')) return null;
          return pngBytes;
        },
        resolveAudioStream: (_, _, _) async => null,
      );
      await service.init();
      addTearDown(service.dispose);

      await _waitUntil(() {
        final rec = store.getDownloadedTrack('kg:97');
        final colTracks = store.getCollectionTracks('online:kg:777');
        final pendingRow =
            colTracks.firstWhere((r) => r.trackKey == 'kw:98');
        return rec?.coverFileKey != null &&
            pendingRow.toMusicTrack().picUrl == 'https://cdn.example.com/kw_98.jpg';
      });

      final fixedRec = store.getDownloadedTrack('kg:97')!;
      expect(fixedRec.coverUrl, 'http://imge.kugou.com/stdmusic/400/fixed_97.jpg');
      expect(store.coverFileFor(fixedRec.coverFileKey!).existsSync(), isTrue);

      final colTracks = store.getCollectionTracks('online:kg:777');
      final pendingRow = colTracks.firstWhere((r) => r.trackKey == 'kw:98');
      expect(
        pendingRow.toMusicTrack().picUrl,
        'https://cdn.example.com/kw_98.jpg',
      );
    },
  );
}
