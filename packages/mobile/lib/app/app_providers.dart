import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

import 'package:audio_service/audio_service.dart';
import 'package:dio/dio.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import '../core/cache/audio_cache_proxy.dart';
import '../core/catalog/catalog_engine.dart';
import '../core/comments/comment_aggregator.dart';
import '../core/diagnostics/crash_diagnostics.dart';
import '../core/download/download_foreground_bridge.dart';
import '../core/download/download_models.dart';
import '../core/download/download_service.dart';
import '../core/download/download_store.dart';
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
import '../core/update/app_update_installer.dart';
import '../core/update/app_update_service.dart';
import '../features/widgets/cover_art_image.dart';
import '../theme/app_skin.dart';
import '../theme/skin_registry.dart';

/// Holds all initialized standalone mobile services (zero server dependency).
class MobileAppServices {
  MobileAppServices._({
    required this.db,
    required this.catalog,
    required this.sourcePool,
    required this.scorer,
    required this.racer,
    required this.cacheProxy,
    required this.resolver,
    required this.audioHandler,
    required this.roamEngine,
    required this.downloadStore,
    required this.downloadService,
    required this.commentAggregator,
    required this.soundEffects,
    required this.diagnostics,
    required this.keepAlive,
    required this.networkProbe,
    required this.appUpdate,
    this.dbFilePath,
    this.tempDirPath,
  });

  factory MobileAppServices({
    required MobileDatabase db,
    required CatalogEngine catalog,
    required LxSourcePool sourcePool,
    required SourceScorer scorer,
    required SourceRacer racer,
    required AudioCacheProxy cacheProxy,
    required TrackResolver resolver,
    required AnyListenAudioHandler audioHandler,
    required RoamEngine roamEngine,
    DownloadStore? downloadStore,
    DownloadService? downloadService,
    CommentAggregator? commentAggregator,
    SoundEffectController? soundEffects,
    CrashDiagnosticsService? diagnostics,
    BackgroundKeepAliveService? keepAlive,
    NetworkProbeService? networkProbe,
    AppUpdateService? appUpdate,
    String? dbFilePath,
    String? tempDirPath,
  }) {
    final resolvedStore = downloadStore ??
        DownloadStore(
          db: db,
          downloadsRootDir: Directory(
            p.join(
              tempDirPath ?? Directory.systemTemp.path,
              'any_listen_downloads_fallback',
            ),
          ),
        );
    final resolvedProbe =
        networkProbe ?? NetworkProbeService(useNativeChannel: false);
    final resolvedDownloadService = downloadService ??
        DownloadService(
          store: resolvedStore,
          db: db,
          cacheProxy: cacheProxy,
          networkProbe: resolvedProbe,
          resolveAudioStream: (_, _, _) async => null,
          isForegroundBusy: () => resolver.isForegroundResolving,
        );
    final resolvedDiagnostics = diagnostics ?? CrashDiagnosticsService.instance;
    final resolvedAppUpdate = appUpdate ??
        AppUpdateService(
          db: db,
          updatesDir: Directory(
            p.join(
              tempDirPath ?? Directory.systemTemp.path,
              'any_listen_updates_fallback',
            ),
          ),
          installer: MethodChannelAppUpdateInstaller(useNativeChannel: false),
          getBuildInfo: resolvedDiagnostics.getBuildInfo,
          getTransport: () => resolvedProbe.snapshot.transport,
        );
    return MobileAppServices._(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: scorer,
      racer: racer,
      cacheProxy: cacheProxy,
      resolver: resolver,
      audioHandler: audioHandler,
      roamEngine: roamEngine,
      downloadStore: resolvedStore,
      downloadService: resolvedDownloadService,
      commentAggregator: commentAggregator ?? CommentAggregator(catalog: catalog),
      soundEffects: soundEffects ?? audioHandler.soundEffects,
      diagnostics: resolvedDiagnostics,
      keepAlive: keepAlive ?? BackgroundKeepAliveService.instance,
      networkProbe: resolvedProbe,
      appUpdate: resolvedAppUpdate,
      dbFilePath: dbFilePath,
      tempDirPath: tempDirPath,
    );
  }

  static const int fixedMaxCacheBytes = 10 * 1024 * 1024 * 1024; // 10 GiB

  final MobileDatabase db;
  final CatalogEngine catalog;
  final LxSourcePool sourcePool;
  final SourceScorer scorer;
  final SourceRacer racer;
  final AudioCacheProxy cacheProxy;
  final TrackResolver resolver;
  final AnyListenAudioHandler audioHandler;
  final RoamEngine roamEngine;
  final DownloadStore downloadStore;
  final DownloadService downloadService;
  final CommentAggregator commentAggregator;
  final SoundEffectController soundEffects;
  final CrashDiagnosticsService diagnostics;
  final BackgroundKeepAliveService keepAlive;
  final NetworkProbeService networkProbe;
  final AppUpdateService appUpdate;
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

    final dbPath = p.join(appDir.path, 'any_listen_app.sqlite');
    final cacheDbPath = p.join(cacheDir.path, 'any_listen_cache.sqlite');
    final db = MobileDatabase.open(dbPath, cachePath: cacheDbPath);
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
      db: db,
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
    final downloadStore = DownloadStore(
      db: db,
      downloadsRootDir: Directory(p.join(appDir.path, 'downloads')),
    );
    final commentAggregator = CommentAggregator(catalog: catalog);
    final resolver = TrackResolver(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: scorer,
      racer: racer,
      cacheProxy: cacheProxy,
      downloadStore: downloadStore,
      commentAggregator: commentAggregator,
      networkProbe: networkProbe,
      onLog: logFn,
    );
    final coverDio = httpPool.createDio(
      BaseOptions(
        connectTimeout: const Duration(seconds: 6),
        receiveTimeout: const Duration(seconds: 12),
        responseType: ResponseType.bytes,
      ),
    );
    final downloadForeground = DownloadForegroundBridge();
    final downloadService = DownloadService(
      store: downloadStore,
      db: db,
      cacheProxy: cacheProxy,
      networkProbe: networkProbe,
      foregroundNotifier: downloadForeground,
      getFreeDiskBytes: Platform.isAndroid
          ? () async {
              final free = await downloadForeground.getFreeDiskBytes(
                downloadStore.downloadsRootDir.path,
              );
              return free ?? 10 * 1024 * 1024 * 1024;
            }
          : null,
      resolveAudioStream: (track, requestedQuality, cancelToken) async {
        final hit = await resolver.resolveAudioStreamForDownload(
          track,
          requestedQuality,
          cancelToken: cancelToken,
        );
        if (hit == null) return null;
        return ResolvedDownloadAudio.fromValidated(
          hit.validated,
          actualQuality: hit.actualQuality,
        );
      },
      resolveLyric: (track) async {
        final data = await resolver.resolveLyric(track);
        if (data == null || data.lyric.trim().isEmpty) return null;
        return (
          lyric: data.lyric,
          tlyric: data.tlyric,
          rlyric: data.rlyric,
          awlyric: data.awlyric,
        );
      },
      resolveCoverUrl: (track) =>
          resolver.resolveCoverUrl(track, ignoreExistingPicUrl: true),
      fetchCoverBytes: (url) async {
        const maxCoverBytes = 10 * 1024 * 1024;
        final normalized = CoverArtImage.normalizeUrl(url);
        if (normalized == null) return null;
        final resp = await coverDio.get<ResponseBody>(
          normalized,
          options: Options(
            headers: CoverArtImage.headersForUrl(normalized),
            responseType: ResponseType.stream,
          ),
        );
        final body = resp.data;
        if (body == null) return null;
        final contentType = (resp.headers.value(Headers.contentTypeHeader) ?? '')
            .split(';')
            .first
            .trim()
            .toLowerCase();
        if (contentType.isNotEmpty &&
            (contentType.startsWith('text/') ||
                contentType == 'application/json' ||
                contentType == 'application/xml')) {
          await body.stream.listen((_) {}).cancel();
          return null;
        }
        final contentLengthRaw =
            resp.headers.value(Headers.contentLengthHeader);
        final contentLength = int.tryParse(contentLengthRaw ?? '');
        if (contentLength != null && contentLength > maxCoverBytes) {
          await body.stream.listen((_) {}).cancel();
          return null;
        }
        final builder = BytesBuilder(copy: false);
        final completer = Completer<Uint8List?>();
        late StreamSubscription<List<int>> sub;
        sub = body.stream.listen(
          (chunk) {
            if (completer.isCompleted) return;
            if (builder.length + chunk.length > maxCoverBytes) {
              completer.complete(null);
              unawaited(sub.cancel());
              return;
            }
            builder.add(chunk);
          },
          onError: (Object error, StackTrace stackTrace) {
            if (!completer.isCompleted) {
              completer.completeError(error, stackTrace);
            }
          },
          onDone: () {
            if (!completer.isCompleted) {
              final data = builder.isEmpty ? null : builder.takeBytes();
              completer.complete(
                data != null && _looksLikeImageBytes(data) ? data : null,
              );
            }
          },
          cancelOnError: true,
        );
        try {
          return await completer.future;
        } finally {
          await sub.cancel();
        }
      },
      isForegroundBusy: () => resolver.isForegroundResolving,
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
            androidNotificationChannelId: 'app.koda.android.playback',
            androidNotificationChannelName: 'Koda 播放控制',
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

    final wyGraphClient = WyGraphClient(catalog: catalog, db: db);
    final roamEngine = RoamEngine(db: db, graphClient: wyGraphClient);

    await downloadService.init();

    final appUpdate = AppUpdateService(
      db: db,
      updatesDir: Directory(p.join(appDir.path, 'updates')),
      installer: MethodChannelAppUpdateInstaller(),
      getBuildInfo: diagnostics.getBuildInfo,
      getTransport: () => networkProbe.snapshot.transport,
      onLog: logFn,
    );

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
      downloadStore: downloadStore,
      downloadService: downloadService,
      commentAggregator: commentAggregator,
      soundEffects: soundEffects,
      diagnostics: diagnostics,
      networkProbe: networkProbe,
      appUpdate: appUpdate,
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

class _LowFreqPlayerBox {
  const _LowFreqPlayerBox(this.snapshot);
  final PlayerSnapshot snapshot;

  @override
  bool operator ==(Object other) {
    if (identical(this, other)) return true;
    if (other is! _LowFreqPlayerBox) return false;
    final a = snapshot;
    final b = other.snapshot;
    return a.isPlaying == b.isPlaying &&
        a.currentIndex == b.currentIndex &&
        a.queueContextId == b.queueContextId &&
        a.loopMode == b.loopMode &&
        a.isLyricLoading == b.isLyricLoading &&
        identical(a.queue, b.queue) &&
        identical(a.lyric, b.lyric) &&
        a.resolveStatus.stage == b.resolveStatus.stage &&
        a.resolveStatus.sourceName == b.resolveStatus.sourceName &&
        a.resolveStatus.quality == b.resolveStatus.quality &&
        a.resolveStatus.fromCache == b.resolveStatus.fromCache &&
        a.resolveStatus.error == b.resolveStatus.error;
  }

  @override
  int get hashCode => Object.hash(
        snapshot.isPlaying,
        snapshot.currentIndex,
        snapshot.queueContextId,
        snapshot.loopMode,
        snapshot.isLyricLoading,
        identityHashCode(snapshot.queue),
        identityHashCode(snapshot.lyric),
        snapshot.resolveStatus.stage,
        snapshot.resolveStatus.sourceName,
        snapshot.resolveStatus.quality,
        snapshot.resolveStatus.fromCache,
        snapshot.resolveStatus.error,
      );
}

/// Low-frequency playback state provider derived from [playerSnapshotProvider] via
/// selective equality that ignores 200ms position/buffered ticks, avoiding 5Hz
/// app-wide rebuild storms while preserving full test override compatibility.
final playerStateProvider = Provider<AsyncValue<PlayerSnapshot>>((ref) {
  final box = ref.watch(
    playerSnapshotProvider.select(
      (asyncSnap) => asyncSnap.whenData(_LowFreqPlayerBox.new),
    ),
  );
  return box.whenData((b) => b.snapshot);
});

typedef PlayerProgressSnapshot = ({
  Duration position,
  Duration bufferedPosition,
  Duration duration,
});

/// High-frequency (5Hz) timing stream scoped strictly to leaf seekbar/lyric widgets.
final playerProgressProvider = Provider<AsyncValue<PlayerProgressSnapshot>>((ref) {
  return ref.watch(
    playerSnapshotProvider.select(
      (asyncSnap) => asyncSnap.whenData(
        (s) => (
          position: s.position,
          bufferedPosition: s.bufferedPosition,
          duration: s.duration,
        ),
      ),
    ),
  );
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

bool _looksLikeImageBytes(Uint8List bytes) {
  if (bytes.length < 4) return false;
  // JPEG: FF D8 FF
  if (bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff) return true;
  // PNG: 89 50 4E 47
  if (bytes[0] == 0x89 &&
      bytes[1] == 0x50 &&
      bytes[2] == 0x4e &&
      bytes[3] == 0x47) {
    return true;
  }
  // GIF: 47 49 46 38
  if (bytes[0] == 0x47 &&
      bytes[1] == 0x49 &&
      bytes[2] == 0x46 &&
      bytes[3] == 0x38) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (bytes.length >= 12 &&
      bytes[0] == 0x52 &&
      bytes[1] == 0x49 &&
      bytes[2] == 0x46 &&
      bytes[3] == 0x46 &&
      bytes[8] == 0x57 &&
      bytes[9] == 0x45 &&
      bytes[10] == 0x42 &&
      bytes[11] == 0x50) {
    return true;
  }
  return false;
}

final downloadOverviewProvider = StreamProvider<DownloadOverviewSnapshot>((ref) async* {
  final service = ref.watch(mobileServicesProvider).downloadService;
  yield service.snapshot;
  yield* service.stream;
});

/// Reactive in-memory index (`trackKey -> DownloadedTrackSummary`) incrementally
/// maintained by [DownloadService] so list tiles and players never hit SQLite
/// during `build()` and never rebuild on byte-progress ticks.
final downloadedTrackIndexProvider =
    StreamProvider<Map<String, DownloadedTrackSummary>>((ref) async* {
  final service = ref.watch(mobileServicesProvider).downloadService;
  yield service.downloadedIndex;
  yield* service.downloadedIndexStream;
});

/// Fine-grained per-track selector into [downloadedTrackIndexProvider].
final downloadedTrackSummaryProvider =
    Provider.family<DownloadedTrackSummary?, String>((ref, trackKey) {
  final services = ref.watch(mobileServicesProvider);
  final canonicalKey = services.db.resolveCanonicalTrackKey(trackKey);
  return ref.watch(
    downloadedTrackIndexProvider.select(
      (asyncMap) =>
          asyncMap.asData?.value[canonicalKey] ??
          services.downloadService.downloadedIndex[canonicalKey],
    ),
  );
});

/// Simple counter to trigger reactive UI refreshes when playlists/settings mutate in SQLite.
class RevisionNotifier extends Notifier<int> {
  @override
  int build() => 0;

  void bump() => state = state + 1;
}

final libraryRevisionProvider = NotifierProvider<RevisionNotifier, int>(RevisionNotifier.new);
final settingsRevisionProvider = NotifierProvider<RevisionNotifier, int>(RevisionNotifier.new);

/// Reactive in-memory set of canonical trackKeys in the `'love'` playlist.
/// Eliminates synchronous `db.isTrackInPlaylist('love', ...)` calls inside `build()`.
class LovedTrackKeysNotifier extends Notifier<Set<String>> {
  @override
  Set<String> build() {
    ref.watch(libraryRevisionProvider);
    final db = ref.watch(mobileServicesProvider).db;
    return Set<String>.unmodifiable(db.getPlaylistTrackKeys('love'));
  }

  void toggleLove(MusicTrack track) {
    final services = ref.read(mobileServicesProvider);
    final key = track.trackKey;
    final currentlyLoved = state.contains(key);
    if (currentlyLoved) {
      services.db.removeTrackFromPlaylist('love', key);
      unawaited(
        services.downloadService.onUserPlaylistTracksRemoved('love', [track]),
      );
      final next = Set<String>.from(state)..remove(key);
      state = Set<String>.unmodifiable(next);
    } else {
      services.db.addTrackToPlaylist('love', track);
      unawaited(
        services.downloadService.onUserPlaylistTracksAdded('love', [track]),
      );
      final next = Set<String>.from(state)..add(key);
      state = Set<String>.unmodifiable(next);
    }
    ref.read(libraryRevisionProvider.notifier).bump();
  }
}

final lovedTrackKeysProvider =
    NotifierProvider<LovedTrackKeysNotifier, Set<String>>(LovedTrackKeysNotifier.new);

/// Cached reactive read-models for playlists and saved songlists (zero sync SQLite in `build()`).
final playlistsProvider = Provider<List<UserPlaylist>>((ref) {
  ref.watch(libraryRevisionProvider);
  final db = ref.watch(mobileServicesProvider).db;
  return List<UserPlaylist>.unmodifiable(db.getPlaylists());
});

final savedSonglistsProvider = Provider<List<SonglistSummary>>((ref) {
  ref.watch(libraryRevisionProvider);
  final db = ref.watch(mobileServicesProvider).db;
  return List<SonglistSummary>.unmodifiable(db.getSavedSonglists());
});

final playlistTracksProvider =
    Provider.family<List<MusicTrack>, String>((ref, listId) {
  ref.watch(libraryRevisionProvider);
  final db = ref.watch(mobileServicesProvider).db;
  return List<MusicTrack>.unmodifiable(db.getPlaylistTracks(listId));
});

final playlistTrackKeysProvider =
    Provider.family<Set<String>, String>((ref, listId) {
  ref.watch(libraryRevisionProvider);
  final db = ref.watch(mobileServicesProvider).db;
  return Set<String>.unmodifiable(db.getPlaylistTrackKeys(listId));
});

/// Reactive in-memory search history list.
/// Eliminates synchronous `db.getSearchHistory(...)` queries inside `SearchScreen.build()`.
class SearchHistoryNotifier extends Notifier<List<String>> {
  static const int defaultLimit = 12;

  @override
  List<String> build() {
    final db = ref.watch(mobileServicesProvider).db;
    return List<String>.unmodifiable(db.getSearchHistory(limit: defaultLimit));
  }

  void add(String query) {
    final q = query.trim();
    if (q.isEmpty) return;
    ref.read(mobileServicesProvider).db.addSearchHistory(q);
    final next = <String>[q, ...state.where((e) => e != q)];
    state = List<String>.unmodifiable(next.take(defaultLimit));
  }

  void clear() {
    ref.read(mobileServicesProvider).db.clearSearchHistory();
    state = const <String>[];
  }
}

final searchHistoryProvider =
    NotifierProvider<SearchHistoryNotifier, List<String>>(SearchHistoryNotifier.new);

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
