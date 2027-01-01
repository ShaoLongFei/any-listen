import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/app/app_providers.dart';
import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/roam/roam_engine.dart';
import 'package:koda_mobile/core/roam/wy_graph_client.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/features/songlists/songlists_screen.dart';
import 'package:koda_mobile/theme/journal_theme.dart';

/// Minimal catalog provider bundle for exercising CatalogEngine retries, snapshots, and UI flows.
String _buildTestBundle({
  required bool failTagsOnce,
  required bool failSonglist,
}) {
  return '''
    globalThis.__tagCalls = 0;
    globalThis.initOnlineMetadataProvider = (api) => {
      api.registerResourceAction({
        songlistSorts: async () => [
          { id: '5', name: '{songlist.sort.recommend}' },
          { id: '6', name: '{songlist.sort.hot}' },
        ],
        songlistTags: async () => {
          globalThis.__tagCalls++;
          if (${failTagsOnce ? 'globalThis.__tagCalls === 1' : 'false'}) {
            throw new Error('transient kg getTags failure');
          }
          return {
            hotTags: [
              { id: '12', name: '经典' },
              { id: '20', name: '英语' },
            ],
            tags: [
              {
                name: '主题',
                list: [
                  { id: '1084', name: '精选' },
                  { id: '12', name: '经典' },
                ],
              },
            ],
          };
        },
        songlist: async () => {
          if (${failSonglist ? 'true' : 'false'}) {
            throw new Error('transient kg songlist failure');
          }
          return {
            list: [
              {
                id: 'id_101',
                name: '华语金曲',
                author: '酷狗',
                img: '',
                play_count: '12.3万',
              },
            ],
            total: 1,
            limit: 24,
            page: 1,
          };
        },
      });
    };
  ''';
}

MobileAppServices _buildServices({
  required Directory tmpDir,
  required MobileDatabase db,
  required CatalogEngine catalog,
}) {
  final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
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
  );
  final handler = AnyListenAudioHandler(db: db, resolver: resolver);
  final roamEngine = RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog));
  return MobileAppServices(
    db: db,
    catalog: catalog,
    sourcePool: sourcePool,
    scorer: scorer,
    racer: racer,
    cacheProxy: cacheProxy,
    resolver: resolver,
    audioHandler: handler,
    roamEngine: roamEngine,
  );
}

void main() {
  test('CatalogEngine retries transient songlistTags failure and persists SQLite snapshot', () async {
    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    final logs = <String>[];
    final engine = CatalogEngine(
      bundleCode: _buildTestBundle(failTagsOnce: true, failSonglist: false),
      db: db,
      onLog: (lvl, msg) => logs.add('[$lvl] $msg'),
    );
    addTearDown(engine.dispose);

    // First call hits a transient JS failure; retry should recover automatically.
    final result = await engine.getSonglistTagCatalog('kg');
    expect(result.hotTags.length, 2);
    expect(result.groups.length, 1);

    // Clearing in-memory cache should still allow 0ms warm hydration from SQLite snapshot.
    engine.clearMemoryCache();
    final persisted = engine.peekSonglistTagCatalog('kg');
    expect(persisted, isNotNull);
    expect(persisted!.hotTags.length, 2);
    expect(persisted.groups.length, 1);
  });

  testWidgets('SonglistsScreen keeps tag button enabled when songlist refresh fails but tags succeed',
      (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('koda_songlists_test_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    // Seed a cached songlist snapshot (simulating warm launch with SQLite songlists, no tag memory cache).
    db.saveCatalogSnapshot(
      'songlist::kg::5::::1',
      jsonEncode([
        const SonglistSummary(
          id: 'id_snap_1',
          name: '快照歌单',
          source: 'kg',
        ).toJson(),
      ]),
    );

    final catalog = CatalogEngine(
      bundleCode: _buildTestBundle(failTagsOnce: false, failSonglist: true),
      db: db,
    );
    addTearDown(catalog.dispose);
    await catalog.init();

    final services = _buildServices(tmpDir: tmpDir, db: db, catalog: catalog);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const SonglistsScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('快照歌单'), findsOneWidget);

    // Tap the tag filter button — it must NOT be disabled (greyed out).
    await tester.tap(find.text('标签'));
    await tester.pumpAndSettle();

    expect(find.text('全部标签'), findsOneWidget);
    expect(find.text('经典'), findsWidgets);
  });

  testWidgets('SonglistsScreen recovers tags when user taps tag button after initial tag fetch failure',
      (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('koda_songlists_retry_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    // Fail the first 2 tag calls (exceeding CatalogEngine's internal 1-retry), then succeed on tap.
    final bundle = '''
      globalThis.__tagCalls = 0;
      globalThis.initOnlineMetadataProvider = (api) => {
        api.registerResourceAction({
          songlistSorts: async () => [{ id: '5', name: '{songlist.sort.recommend}' }],
          songlistTags: async () => {
            globalThis.__tagCalls++;
            if (globalThis.__tagCalls <= 2) {
              throw new Error('offline during initial load');
            }
            return {
              hotTags: [{ id: '12', name: '经典' }],
              tags: [{ name: '主题', list: [{ id: '12', name: '经典' }] }],
            };
          },
          songlist: async () => ({
            list: [{ id: 'id_201', name: '酷狗热歌', author: '酷狗', img: '', play_count: '5万' }],
            total: 1,
            limit: 24,
            page: 1,
          }),
        });
      };
    ''';

    final catalog = CatalogEngine(bundleCode: bundle, db: db);
    addTearDown(catalog.dispose);
    await catalog.init();

    final services = _buildServices(tmpDir: tmpDir, db: db, catalog: catalog);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const SonglistsScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('酷狗热歌'), findsOneWidget);

    // Even after initial tag load failed, tapping the tag button retries and opens the picker.
    await tester.tap(find.text('标签'));
    await tester.pumpAndSettle();

    expect(find.text('全部标签'), findsOneWidget);
    expect(find.text('经典'), findsWidgets);
  });
}
