import 'dart:io';
import 'dart:math' as math;

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/app/mobile_app.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/library/library_screen.dart';
import 'package:any_listen_mobile/features/settings/settings_screen.dart';
import 'package:any_listen_mobile/theme/app_skin.dart';
import 'package:any_listen_mobile/theme/skin_background_shell.dart';
import 'package:any_listen_mobile/theme/skin_registry.dart';
import 'package:any_listen_mobile/theme/skin_theme_builder.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

double _contrastRatio(Color a, Color b) {
  final l1 = a.computeLuminance();
  final l2 = b.computeLuminance();
  final bright = math.max(l1, l2);
  final dark = math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

MobileAppServices _createTestServices(MobileDatabase db, Directory tmpDir) {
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
  TestWidgetsFlutterBinding.ensureInitialized();

  test('SkinRegistry exposes 17 mobile skins (7 style + 10 ip) and resolves fallback cleanly', () {
    expect(SkinRegistry.all.length, 17);
    expect(SkinRegistry.styleSkins.length, 7);
    expect(SkinRegistry.ipSkins.length, 10);
    expect(SkinRegistry.all.first.id, 'journal_b1');
    expect(SkinRegistry.resolve(null).id, 'journal_b1');
    expect(SkinRegistry.resolve('deleted_skin_id').id, 'journal_b1');
    expect(SkinRegistry.resolve('midnight_vinyl').brightness, Brightness.dark);
    expect(SkinRegistry.resolve('ip_genshin').name, '原神');
    expect(SkinRegistry.resolve('ip_hearthstone').name, '炉石传说');
    expect(SkinRegistry.resolve('ip_ghibli_summer').name, '宫崎骏');
    expect(SkinRegistry.resolve('ip_pokemon').name, '皮卡丘');
    expect(SkinRegistry.resolve('ip_star_rail').name, '星穹铁道');
    expect(SkinRegistry.resolve('ip_one_piece').name, '海贼王');
  });

  test('every registered mobile skin builds valid ThemeData, passes WCAG AA, and has existing IP assets', () {
    for (final skin in SkinRegistry.all) {
      final theme = SkinThemeBuilder.buildTheme(skin);
      final tokens = theme.extension<AppSkinTokens>();
      expect(tokens, isNotNull, reason: '${skin.id} missing AppSkinTokens ThemeExtension');
      expect(theme.brightness, skin.brightness, reason: '${skin.id} brightness mismatch');

      final paperContrast = _contrastRatio(skin.ink, skin.paper);
      final surfaceContrast = _contrastRatio(skin.ink, skin.surface);
      final accentContrast = _contrastRatio(skin.accentInk, skin.accent);
      expect(
        paperContrast,
        greaterThanOrEqualTo(4.5),
        reason: '${skin.id} ink-on-paper contrast too low: ${paperContrast.toStringAsFixed(2)}',
      );
      expect(
        surfaceContrast,
        greaterThanOrEqualTo(4.5),
        reason: '${skin.id} ink-on-surface contrast too low: ${surfaceContrast.toStringAsFixed(2)}',
      );
      expect(
        accentContrast,
        greaterThanOrEqualTo(4.5),
        reason: '${skin.id} accentInk-on-accent contrast too low: ${accentContrast.toStringAsFixed(2)}',
      );

      final overlay = SkinThemeBuilder.overlayStyle(skin);
      if (skin.brightness == Brightness.dark) {
        expect(overlay.statusBarIconBrightness, Brightness.light, reason: '${skin.id} dark overlay mismatch');
      } else {
        expect(overlay.statusBarIconBrightness, Brightness.dark, reason: '${skin.id} light overlay mismatch');
      }

      if (skin.group == AppSkinGroup.ip) {
        expect(skin.backdropAsset, isNotNull);
        expect(skin.thumbAsset, isNotNull);
        expect(File(skin.backdropAsset!).existsSync(), isTrue, reason: 'Missing ${skin.backdropAsset}');
        expect(File(skin.thumbAsset!).existsSync(), isTrue, reason: 'Missing ${skin.thumbAsset}');
        expect(skin.navIcons, isNotNull, reason: '${skin.id} missing navIcons');
      }
      if (skin.navIcons != null) {
        for (final iconPath in skin.navIcons!.allPaths) {
          expect(File(iconPath).existsSync(), isTrue, reason: 'Missing nav icon $iconPath');
        }
      }
    }
    expect(SkinRegistry.ipSkins.where((s) => s.navIcons != null).length, 10);
  });

  test('ActiveSkinNotifier restores from SQLite, falls back on deleted ID, and persists selection', () {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_skin_test_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    db.setSetting('skin_id', 'deleted_old_skin');

    final services = _createTestServices(db, tmpDir);
    final container = ProviderContainer(
      overrides: [mobileServicesProvider.overrideWithValue(services)],
    );
    addTearDown(container.dispose);

    expect(container.read(activeSkinIdProvider), 'journal_b1');
    expect(container.read(activeSkinProvider).id, 'journal_b1');

    container.read(activeSkinIdProvider.notifier).select('midnight_vinyl');
    expect(container.read(activeSkinIdProvider), 'midnight_vinyl');
    expect(container.read(activeSkinProvider).brightness, Brightness.dark);
    expect(db.getSetting('skin_id'), 'midnight_vinyl');
  });

  test('no mobile feature files or main.dart hardcode JournalColors static constants', () {
    final offenders = <String>[];
    final targets = <File>[
      File('lib/main.dart'),
      ...Directory('lib/features')
          .listSync(recursive: true)
          .whereType<File>()
          .where((f) => f.path.endsWith('.dart')),
    ];
    for (final file in targets) {
      final text = file.readAsStringSync();
      if (text.contains('JournalColors.')) {
        offenders.add(file.path);
      }
    }
    expect(offenders, isEmpty, reason: 'Hardcoded JournalColors found in: ${offenders.join(', ')}');
  });

  testWidgets('SettingsScreen mounts grouped skin gallery at top and switches skins live', (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_skin_widget_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    final services = _createTestServices(db, tmpDir);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: Consumer(
          builder: (context, ref, _) {
            final skin = ref.watch(activeSkinProvider);
            return MaterialApp(
              theme: SkinThemeBuilder.buildTheme(skin),
              home: const SettingsScreen(),
            );
          },
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('外观与皮肤'), findsOneWidget);
    expect(find.text('质感风格'), findsOneWidget);
    expect(find.text('IP 联名'), findsOneWidget);
    expect(find.text('深夜黑胶'), findsOneWidget);

    // Confirm skin gallery is mounted at the top (above 播放音质)
    expect(find.text('外观与皮肤'), findsOneWidget);
    expect(find.text('播放音质'), findsNothing);
    await tester.scrollUntilVisible(find.text('播放音质'), 240);
    expect(find.text('播放音质'), findsOneWidget);

    // Scroll back up and tap 深夜黑胶 -> switches to dark skin immediately and persists
    await tester.ensureVisible(find.text('深夜黑胶'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('深夜黑胶'));
    await tester.pumpAndSettle();

    expect(db.getSetting('skin_id'), 'midnight_vinyl');
    final darkScaffoldCtx = tester.element(find.byType(SettingsScreen));
    expect(Theme.of(darkScaffoldCtx).brightness, Brightness.dark);

    // Tap 海绵宝宝 -> switches to light IP skin immediately and persists
    await tester.ensureVisible(find.text('海绵宝宝'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('海绵宝宝'));
    await tester.pumpAndSettle();

    expect(db.getSetting('skin_id'), 'ip_spongebob');
    final ipScaffoldCtx = tester.element(find.byType(SettingsScreen));
    expect(Theme.of(ipScaffoldCtx).brightness, Brightness.light);
    expect(ipScaffoldCtx.skinTokens.hasBackdrop, isTrue);
  });

  testWidgets('Library playlist detail route wraps Scaffold in SkinBackgroundShell under IP skins', (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_playlist_skin_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    db.setSetting('skin_id', 'ip_spongebob');

    final services = _createTestServices(db, tmpDir);
    final ipSkin = SkinRegistry.resolve('ip_spongebob');

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: SkinThemeBuilder.buildTheme(ipSkin),
          home: const SkinBackgroundShell(child: LibraryScreen()),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.text('我喜欢的音乐'));
    await tester.pumpAndSettle();

    // The pushed playlist detail page must wrap its Scaffold in its own SkinBackgroundShell
    expect(find.byType(SkinBackgroundShell), findsOneWidget);
  });

  testWidgets('Bottom NavigationBar renders IP sticker icons for SpongeBob and Material icons for default skin', (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_nav_icons_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    db.setSetting('skin_id', 'ip_spongebob');

    final services = _createTestServices(db, tmpDir);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: const AnyListenMobileApp(),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    final navBarFinder = find.byType(NavigationBar);
    expect(navBarFinder, findsOneWidget);
    // All 4 tabs render Image.asset stickers under ip_spongebob
    expect(find.descendant(of: navBarFinder, matching: find.byType(Image)), findsNWidgets(4));

    // Switch back to default journal_b1 -> restores standard Material Icons
    final ctx = tester.element(navBarFinder);
    ProviderScope.containerOf(ctx).read(activeSkinIdProvider.notifier).select('journal_b1');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));

    expect(find.descendant(of: navBarFinder, matching: find.byType(Image)), findsNothing);
    expect(find.descendant(of: navBarFinder, matching: find.byType(Icon)), findsNWidgets(4));
  });
}
