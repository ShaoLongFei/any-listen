import 'dart:io';

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/library/library_screen.dart';
import 'package:any_listen_mobile/features/player_sheet/netease_lyrics_view.dart';
import 'package:any_listen_mobile/features/settings/settings_screen.dart';
import 'package:any_listen_mobile/features/widgets/cover_art_image.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('CoverArtImage adds browser UA & NetEase Referer and normalizes CDN URLs', () {
    final norm = CoverArtImage.normalizeUrl(
      'http://p2.music.126.net/abc/123.jpg',
      thumbnailSize: 400,
    );
    expect(norm, 'https://p2.music.126.net/abc/123.jpg?param=400y400');

    final headers = CoverArtImage.headersForUrl(norm!);
    expect(headers['User-Agent'], contains('Mozilla/5.0'));
    expect(headers['Referer'], 'https://music.163.com/');
  });

  testWidgets('Favorites (收藏) & Settings screens render with top-left settings & B1 theme',
      (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_widget_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    db.addTrackToPlaylist(
      'love',
      const MusicTrack(
        id: 'wy_1',
        name: '七里香',
        singer: '周杰伦',
        source: 'wy',
        musicId: '1',
      ),
    );

    final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
    final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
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
    final services = MobileAppServices(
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

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const LibraryScreen(),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('收藏'), findsOneWidget);
    expect(find.text('我喜欢的音乐'), findsOneWidget);
    expect(find.text('1 首歌曲'), findsOneWidget);
    // Top-left settings icon present
    expect(find.byIcon(Icons.tune_rounded), findsOneWidget);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const SettingsScreen(),
        ),
      ),
    );
    await tester.pump();

    expect(find.text('设置'), findsOneWidget);
    expect(find.text('外观与皮肤'), findsOneWidget);
    await tester.scrollUntilVisible(find.text('标准 128k'), 180, scrollable: find.byType(Scrollable).first);
    expect(find.text('标准 128k'), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('本地缓存统计（上限 10 GB）'),
      180,
      scrollable: find.byType(Scrollable).first,
    );
    expect(find.text('本地缓存统计（上限 10 GB）'), findsOneWidget);
    expect(find.textContaining('LX 音源'), findsNothing);
  });

  testWidgets('NetEaseLyricsView centers active line, shows seek guide on scroll, and toggles cover on tap',
      (tester) async {
    Duration? soughtTo;
    var backgroundTapped = 0;

    final lyric = LyricData(
      lyric: '',
      lines: [
        for (var i = 0; i < 20; i++)
          LyricLine(
            time: Duration(seconds: i * 10),
            text: '第 ${i + 1} 行测试歌词内容',
          ),
      ],
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: JournalTheme.light(),
        home: Scaffold(
          body: SizedBox(
            width: 390,
            height: 460,
            child: NetEaseLyricsView(
              lyric: lyric,
              position: const Duration(seconds: 50), // line index 5 ("第 6 行测试歌词内容")
              onSeekAndPlay: (d) async => soughtTo = d,
              onTapBackground: () => backgroundTapped += 1,
            ),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Active line #6 should be centered near viewport midpoint (~230)
    final activeCenterY = tester.getCenter(find.text('第 6 行测试歌词内容')).dy;
    expect(activeCenterY, closeTo(230.0, 20.0));

    // Dragging lyrics upward reveals the scroll-to-seek guide & play button
    await tester.drag(find.byType(SingleChildScrollView), const Offset(0, -180));
    await tester.pump(const Duration(milliseconds: 200));
    expect(find.byIcon(Icons.play_arrow_rounded), findsOneWidget);

    // Tapping the right play button seeks to the focused line without switching back to cover
    await tester.tap(find.byIcon(Icons.play_arrow_rounded));
    await tester.pumpAndSettle();
    expect(soughtTo, isNotNull);
    expect(soughtTo!.inSeconds, greaterThan(50));
    expect(backgroundTapped, 0);

    // Tapping on the lyrics canvas switches back to cover
    await tester.tapAt(const Offset(195, 230));
    await tester.pump();
    expect(backgroundTapped, 1);

    // Drag again, then tap the center lyrics area (NOT the play button) while guide is visible -> switches back to cover
    await tester.drag(find.byType(SingleChildScrollView), const Offset(0, -140));
    await tester.pump(const Duration(milliseconds: 100));
    expect(find.byIcon(Icons.play_arrow_rounded), findsOneWidget);
    await tester.tapAt(const Offset(195, 230));
    await tester.pump();
    expect(backgroundTapped, 2);

    // Dispose cleanly
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
}
