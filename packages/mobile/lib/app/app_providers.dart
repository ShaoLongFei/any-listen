import 'dart:async';
import 'dart:io';

import 'package:audio_service/audio_service.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../core/cache/audio_cache_proxy.dart';
import '../core/catalog/catalog_engine.dart';
import '../core/comments/comment_aggregator.dart';
import '../core/diagnostics/crash_diagnostics.dart';
import '../core/js_runtime/host_http.dart';
import '../core/models/music_models.dart';
import '../core/net/fast_http_client.dart';
import '../core/net/network_probe.dart';
import '../core/player/any_listen_audio_handler.dart';
import '../core/player/background_keepalive.dart';
import '../core/player/sound_effect_controller.dart';
import '../core/player/track_resolver.dart';
import '../core/roam/roam_engine.dart';
import '../core/roam/wy_graph_client.dart';
import '../core/sources/lx_source_sandbox.dart';
import '../core/sources/source_racer.dart';
import '../core/sources/source_scorer.dart';
import '../core/storage/mobile_database.dart';
import '../theme/app_skin.dart';
import '../theme/skin_registry.dart';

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
    CommentAggregator? commentAggregator,
    SoundEffectController? soundEffects,
    CrashDiagnosticsService? diagnostics,
    BackgroundKeepAliveService? keepAlive,
    NetworkProbeService? networkProbe,
    this.dbFilePath,
    this.tempDirPath,
  })  : commentAggregator = commentAggregator ?? CommentAggregator(catalog: catalog),
        soundEffects = soundEffects ?? audioHandler.soundEffects,
        diagnostics = diagnostics ?? CrashDiagnosticsService.instance,
        keepAlive = keepAlive ?? BackgroundKeepAliveService.instance,
        networkProbe = networkProbe ?? NetworkProbeService(useNativeChannel: false);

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
  final CommentAggregator commentAggregator;
  final SoundEffectController soundEffects;
  final CrashDiagnosticsService diagnostics;
  final BackgroundKeepAliveService keepAlive;
  final NetworkProbeService networkProbe;
  final String? dbFilePath;
  final String? tempDirPath;

  static Future<MobileAppServices> bootstrap() async {
    // Immediately warm up DNS cache (IPv4-first) + TCP/TLS Keep-Alive sockets at t=0ms
    // so network handshakes overlap with SQLite & QuickJS initialization!
    final httpPool = FastHttpPool()..prewarm();
    final sharedHostHttp = HostHttp(pool: httpPool);

    // Run independent platform directory & bundle asset reads in parallel for fast cold start
    final initIO = await Future.wait<dynamic>([
      getApplicationSupportDirectory(),
      getTemporaryDirectory(),
      rootBundle.loadString('assets/engine/providerBundle.js'),
    ]);
    final appDir = initIO[0] as Directory;
    final cacheDir = initIO[1] as Directory;
    final bundleCode = initIO[2] as String;

    final diagnostics = CrashDiagnosticsService.instance;
    diagnostics.attachFallbackDirectory(Directory(p.join(appDir.path, 'crash_reports')));
    diagnostics.recordBreadcrumb('app', 'bootstrap start');

    final dbPath = p.join(appDir.path, 'any_listen_mobile.sqlite');
    final db = MobileDatabase.open(dbPath);
    void logFn(String level, String msg) {
      db.appendLog(level, msg);
    }

    final networkProbe = NetworkProbeService(
      httpPool: httpPool,
      onLog: logFn,
    );

    final cacheProxy = AudioCacheProxy(
      cacheDirPath: p.join(cacheDir.path, 'audio_cache'),
      maxCacheBytes: fixedMaxCacheBytes,
      onDownloadMeasured: networkProbe.recordDownloadMetrics,
    );
    final catalog = CatalogEngine(
      bundleCode: bundleCode,
      http: sharedHostHttp,
      db: db,
      onLog: logFn,
    );

    final sourcePool = LxSourcePool(
      loadAsset: (rel) => rootBundle.loadString('assets/engine/$rel'),
      http: sharedHostHttp,
      onLog: logFn,
    );

    final scorer = SourceScorer(db: db);
    final racer = SourceRacer(pool: httpPool);
    final commentAggregator = CommentAggregator(catalog: catalog);
    final resolver = TrackResolver(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: scorer,
      racer: racer,
      cacheProxy: cacheProxy,
      commentAggregator: commentAggregator,
      networkProbe: networkProbe,
      onLog: logFn,
    );

    final soundEffects = SoundEffectController(db: db);

    // Boot cache proxy, catalog engine, and OS AudioService concurrently so the Home UI
    // mounts in minimum time without waiting for 17 QuickJS audio scripts first.
    final bootTasks = await Future.wait<dynamic>([
      cacheProxy.ensureRunning(),
      catalog.init().then((_) {
        // Begin parsing & caching default platform charts, songlists, sorts, and tags
        // immediately so Discover/Charts/Songlists are already ready while the user
        // completes first-launch keep-alive permission prompts.
        unawaited(catalog.prewarmPlatform(MusicPlatform.kg.id));
      }),
      if (Platform.isAndroid || Platform.isIOS)
        AudioService.init(
          builder: () => AnyListenAudioHandler(
            db: db,
            resolver: resolver,
            soundEffects: soundEffects,
          ),
          config: const AudioServiceConfig(
            androidNotificationChannelId: 'com.anylisten.android.playback',
            androidNotificationChannelName: 'Any Listen 播放控制',
            androidNotificationOngoing: false,
            androidStopForegroundOnPause: false,
          ),
        )
      else
        Future.value(
          AnyListenAudioHandler(
            db: db,
            resolver: resolver,
            soundEffects: soundEffects,
          ),
        ),
    ]);
    final audioHandler = bootTasks[2] as AnyListenAudioHandler;

    // Non-blocking startup network monitor + initial RTT probe
    unawaited(networkProbe.start());

    // Compile the 17 LX audio source scripts in the background right away while Home
    // mounts and permission onboarding runs.
    Timer(const Duration(milliseconds: 20), () {
      unawaited(sourcePool.init());
    });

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
      commentAggregator: commentAggregator,
      soundEffects: soundEffects,
      diagnostics: diagnostics,
      networkProbe: networkProbe,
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

final soundEffectStateProvider = StreamProvider<SoundEffectState>((ref) async* {
  final fx = ref.watch(mobileServicesProvider).soundEffects;
  yield fx.state;
  yield* fx.stream;
});

final networkProbeSnapshotProvider = StreamProvider<NetworkProbeSnapshot>((ref) async* {
  final probe = ref.watch(mobileServicesProvider).networkProbe;
  yield probe.snapshot;
  yield* probe.stream;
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
  MusicPlatform build() => MusicPlatform.kg;

  void select(MusicPlatform platform) => state = platform;
}

final selectedPlatformProvider =
    NotifierProvider<SelectedPlatformNotifier, MusicPlatform>(SelectedPlatformNotifier.new);

class ActiveSkinNotifier extends Notifier<String> {
  static const String settingKey = 'skin_id';

  @override
  String build() {
    final db = ref.read(mobileServicesProvider).db;
    final saved = db.getSetting(settingKey);
    return SkinRegistry.resolve(saved).id;
  }

  void select(String skinId) {
    final resolved = SkinRegistry.resolve(skinId).id;
    ref.read(mobileServicesProvider).db.setSetting(settingKey, resolved);
    state = resolved;
  }
}

final activeSkinIdProvider = NotifierProvider<ActiveSkinNotifier, String>(ActiveSkinNotifier.new);

final activeSkinProvider = Provider<AppSkinSpec>((ref) {
  final skinId = ref.watch(activeSkinIdProvider);
  return SkinRegistry.resolve(skinId);
});
