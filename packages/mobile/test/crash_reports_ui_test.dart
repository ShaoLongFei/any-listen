import 'dart:io';

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/diagnostics/crash_diagnostics.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/settings/crash_reports_page.dart';
import 'package:any_listen_mobile/features/settings/settings_screen.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  testWidgets(
      'SettingsScreen shows crash diagnostics entry and navigates to CrashReportsPage & detail view',
      (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_diag_ui_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final store = CrashReportFileStore(Directory('${tmpDir.path}/crash_reports'));
    final diagnostics = CrashDiagnosticsService(
      fallbackStore: store,
      useNativeChannel: false,
    );

    const buildInfo = CrashBuildInfo(
      versionName: '1.1.0',
      versionCode: 111,
      buildType: 'release',
      gitCommit: 'abc1234',
      buildTime: '2026-12-29T03:05:00Z',
      device: 'Xiaomi 2410DPN6CC (haotian)',
      osVersion: 'Android 17 (API 37)',
      abi: 'arm64-v8a',
      fingerprint: 'Xiaomi/haotian',
    );
    await store.writeReport(
      CrashReport(
        id: '1798511200000_anr_system_test',
        type: CrashReportType.anrSystem,
        timestampMs: 1798511200000,
        title: 'ANR 死锁: Input dispatching timed out',
        summary: 'MainActivity is not responding',
        stackTrace: 'at com.anylisten.any_listen_mobile.JamesDspNative.nativeSetSampleRate(Native)',
        breadcrumbs: const ['10:27:49 [dsp] sampleRate 48000 -> 44100'],
        buildInfo: buildInfo,
        exitInfo: const CrashExitInfo(
          pid: 9228,
          reason: 6,
          reasonName: 'ANR',
          subreason: 0,
          importance: 100,
          pssKb: 221500,
          rssKb: 349036,
          description: 'Input dispatching timed out',
        ),
      ),
    );

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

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
      diagnostics: diagnostics,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const SettingsScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.scrollUntilVisible(find.text('崩溃与异常退出记录'), 260);
    expect(find.text('崩溃与异常退出记录'), findsOneWidget);
    expect(find.textContaining('1 条'), findsOneWidget);

    await tester.tap(find.text('崩溃与异常退出记录'));
    await tester.pumpAndSettle();

    expect(find.byType(CrashReportsPage), findsOneWidget);
    expect(find.text('ANR 死锁'), findsOneWidget);
    expect(find.textContaining('v1.1.0+111 · abc1234'), findsWidgets);

    await tester.tap(find.text('ANR 死锁: Input dispatching timed out'));
    await tester.pumpAndSettle();

    expect(find.byType(CrashReportDetailPage), findsOneWidget);
    expect(find.textContaining('sampleRate 48000 -> 44100'), findsOneWidget);
    expect(find.textContaining('nativeSetSampleRate'), findsOneWidget);
    expect(find.byTooltip('复制报告'), findsOneWidget);
    expect(find.byTooltip('导出到下载目录'), findsOneWidget);
  });

  testWidgets('finding7b: CrashReportDetailPage previews large stack traces with expand button',
      (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_diag_large_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final store = CrashReportFileStore(Directory('${tmpDir.path}/crash_reports'));
    final diagnostics = CrashDiagnosticsService(
      fallbackStore: store,
      useNativeChannel: false,
    );
    final hugeTrace = '${'A' * 40000}\nTAIL_SENTINEL_MARKER';
    final report = CrashReport(
      id: 'huge_1',
      type: CrashReportType.anrSystem,
      timestampMs: 1798511200000,
      title: 'Huge ANR',
      summary: 'summary',
      stackTrace: hugeTrace,
      breadcrumbs: const [],
      buildInfo: CrashBuildInfo.fromEnvironment(),
    );
    await store.writeReport(report);

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
    final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
    final sourcePool = LxSourcePool(loadAsset: (_) async => '');
    final resolver = TrackResolver(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: SourceScorer(db: db),
      racer: SourceRacer(),
      cacheProxy: cacheProxy,
    );
    final services = MobileAppServices(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: SourceScorer(db: db),
      racer: SourceRacer(),
      cacheProxy: cacheProxy,
      resolver: resolver,
      audioHandler: AnyListenAudioHandler(db: db, resolver: resolver),
      roamEngine: RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog)),
      diagnostics: diagnostics,
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: CrashReportDetailPage(report: report),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Initially truncated to avoid blocking Flutter TextPainter layout
    expect(find.textContaining('TAIL_SENTINEL_MARKER'), findsNothing);
    expect(find.textContaining('展开全部'), findsOneWidget);

    await tester.tap(find.textContaining('展开全部'));
    await tester.pumpAndSettle();

    expect(find.textContaining('TAIL_SENTINEL_MARKER'), findsOneWidget);
  });

  testWidgets('SettingsScreen displays compact tap-to-copy build version footer with local build time',
      (tester) async {
    const info = CrashBuildInfo(
      versionName: '1.2.0',
      versionCode: 120,
      buildType: 'release',
      gitCommit: '756e7ca',
      buildTime: '2026-12-29T09:58:23Z',
      device: 'Xiaomi',
      osVersion: 'Android 16',
      abi: 'arm64-v8a',
      fingerprint: '',
    );

    final formatted = info.formattedBuildTime;
    expect(formatted, matches(RegExp(r'^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$')));
    expect(info.copyableSummary, contains('v1.2.0+120'));
    expect(info.copyableSummary, contains('756e7ca'));
    expect(info.copyableSummary, contains(formatted));

    String? copiedText;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') {
        copiedText = (call.arguments as Map?)?['text']?.toString();
      }
      return null;
    });
    addTearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null);
    });

    final tmpDir = Directory.systemTemp.createTempSync('any_listen_footer_ui_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));
    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
    final catalog = CatalogEngine(bundleCode: '');
    final sourcePool = LxSourcePool(loadAsset: (_) async => '');
    final resolver = TrackResolver(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: SourceScorer(db: db),
      racer: SourceRacer(),
      cacheProxy: cacheProxy,
    );
    final services = MobileAppServices(
      db: db,
      catalog: catalog,
      sourcePool: sourcePool,
      scorer: SourceScorer(db: db),
      racer: SourceRacer(),
      cacheProxy: cacheProxy,
      resolver: resolver,
      audioHandler: AnyListenAudioHandler(db: db, resolver: resolver),
      roamEngine: RoamEngine(db: db, graphClient: WyGraphClient(catalog: catalog)),
      diagnostics: _FixedBuildDiagnostics(info),
    );

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: const SettingsScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final footer = find.byKey(const Key('settings_build_footer'));
    await tester.scrollUntilVisible(footer, 260);
    expect(footer, findsOneWidget);
    expect(find.descendant(of: footer, matching: find.textContaining('v1.2.0+120')), findsOneWidget);
    expect(find.descendant(of: footer, matching: find.textContaining('756e7ca')), findsOneWidget);
    expect(find.descendant(of: footer, matching: find.textContaining(formatted)), findsOneWidget);

    await tester.tap(footer);
    await tester.pumpAndSettle();

    expect(copiedText, info.copyableSummary);
    expect(find.text('已复制版本与构建信息'), findsOneWidget);
  });
}

class _FixedBuildDiagnostics extends CrashDiagnosticsService {
  _FixedBuildDiagnostics(this._info) : super(useNativeChannel: false);

  final CrashBuildInfo _info;

  @override
  Future<CrashBuildInfo> getBuildInfo() async => _info;
}
