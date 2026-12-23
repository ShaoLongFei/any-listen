import 'dart:async';
import 'dart:io';

import 'package:audio_service/audio_service.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../core/cache/audio_cache_proxy.dart';
import '../core/catalog/catalog_engine.dart';
import '../core/models/music_models.dart';
import '../core/player/any_listen_audio_handler.dart';
import '../core/player/track_resolver.dart';
import '../core/roam/roam_engine.dart';
import '../core/roam/wy_graph_client.dart';
import '../core/sources/lx_source_sandbox.dart';
import '../core/sources/source_racer.dart';
import '../core/sources/source_scorer.dart';
import '../core/storage/mobile_database.dart';

/// Holds all initialized standalone mobile services (zero server dependency).
class MobileAppServices {
  MobileAppServices({
    required this.db,
    required this.catalog,
    required this.sourcePool,
    required this.scorer,
    required this.racer,
    required this.cacheProxy,
    required this.resolver,
    required this.audioHandler,
    required this.roamEngine,
    this.dbFilePath,
    this.tempDirPath,
  });

  static const int fixedMaxCacheBytes = 5 * 1024 * 1024 * 1024; // 5 GiB

  final MobileDatabase db;
  final CatalogEngine catalog;
  final LxSourcePool sourcePool;
  final SourceScorer scorer;
  final SourceRacer racer;
  final AudioCacheProxy cacheProxy;
  final TrackResolver resolver;
  final AnyListenAudioHandler audioHandler;
  final RoamEngine roamEngine;
  final String? dbFilePath;
  final String? tempDirPath;

  static Future<MobileAppServices> bootstrap() async {
    final appDir = await getApplicationSupportDirectory();
    final cacheDir = await getTemporaryDirectory();

    final dbPath = p.join(appDir.path, 'any_listen_mobile.sqlite');
    final db = MobileDatabase.open(dbPath);
    void logFn(String level, String msg) {
      db.appendLog(level, msg);
    }

    final cacheProxy = AudioCacheProxy(
      cacheDirPath: p.join(cacheDir.path, 'audio_cache'),
      maxCacheBytes: fixedMaxCacheBytes,
    );
    await cacheProxy.ensureRunning();

    final bundleCode = await rootBundle.loadString('assets/engine/providerBundle.js');
    final catalog = CatalogEngine(bundleCode: bundleCode, onLog: logFn);
    await catalog.init();

    final sourcePool = LxSourcePool(
      loadAsset: (rel) => rootBundle.loadString('assets/engine/$rel'),
      onLog: logFn,
    );
    // Warm up LX source sandboxes in the background so cold start stays instant
    unawaited(sourcePool.init());

    final scorer = SourceScorer(db: db);
    final racer = SourceRacer();
    final resolver = TrackResolver(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: scorer,
      racer: racer,
      cacheProxy: cacheProxy,
      onLog: logFn,
    );

    AnyListenAudioHandler audioHandler;
    if (Platform.isAndroid || Platform.isIOS) {
      audioHandler = await AudioService.init(
        builder: () => AnyListenAudioHandler(db: db, resolver: resolver),
        config: const AudioServiceConfig(
          androidNotificationChannelId: 'com.anylisten.android.playback',
          androidNotificationChannelName: 'Any Listen 播放控制',
          androidNotificationOngoing: true,
          androidStopForegroundOnPause: true,
        ),
      );
    } else {
      audioHandler = AnyListenAudioHandler(db: db, resolver: resolver);
    }

    final wyGraphClient = WyGraphClient(catalog: catalog);
    final roamEngine = RoamEngine(db: db, graphClient: wyGraphClient);

    logFn('info', '[app] Standalone mobile engine initialized (QuickJS + SQLite WAL + Native Audio)');

    return MobileAppServices(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: scorer,
      racer: racer,
      cacheProxy: cacheProxy,
      resolver: resolver,
      audioHandler: audioHandler,
      roamEngine: roamEngine,
      dbFilePath: dbPath,
      tempDirPath: cacheDir.path,
    );
  }
}

final mobileServicesProvider = Provider<MobileAppServices>((ref) {
  throw UnimplementedError('mobileServicesProvider must be overridden at ProviderScope root');
});

final playerSnapshotProvider = StreamProvider<PlayerSnapshot>((ref) async* {
  final handler = ref.watch(mobileServicesProvider).audioHandler;
  yield handler.snapshot;
  yield* handler.snapshotStream;
});

/// Simple counter to trigger reactive UI refreshes when playlists/settings mutate in SQLite.
class RevisionNotifier extends Notifier<int> {
  @override
  int build() => 0;

  void bump() => state = state + 1;
}

final libraryRevisionProvider = NotifierProvider<RevisionNotifier, int>(RevisionNotifier.new);
final settingsRevisionProvider = NotifierProvider<RevisionNotifier, int>(RevisionNotifier.new);

class SelectedPlatformNotifier extends Notifier<MusicPlatform> {
  @override
  MusicPlatform build() => MusicPlatform.wy;

  void select(MusicPlatform platform) => state = platform;
}

final selectedPlatformProvider =
    NotifierProvider<SelectedPlatformNotifier, MusicPlatform>(SelectedPlatformNotifier.new);
