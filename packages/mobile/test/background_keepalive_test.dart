import 'dart:io';

import 'package:koda_mobile/app/app_providers.dart';
import 'package:koda_mobile/app/mobile_app.dart';
import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/background_keepalive.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/roam/roam_engine.dart';
import 'package:koda_mobile/core/roam/wy_graph_client.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/features/settings/settings_screen.dart';
import 'package:koda_mobile/theme/journal_theme.dart';
import 'package:audio_service/audio_service.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('AnyListenAudioHandler background foreground-service keep-alive', () {
    late Directory tmpDir;
    late MobileDatabase db;
    late TrackResolver resolver;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('any_listen_keepalive_');
      db = MobileDatabase.open(':memory:');
      final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: SourceScorer(db: db),
        racer: SourceRacer(),
        cacheProxy: cacheProxy,
      );
    });

    tearDown(() {
      db.close();
      if (tmpDir.existsSync()) tmpDir.deleteSync(recursive: true);
    });

    test('default pauseKeepAliveDuration is 30 minutes', () {
      expect(AnyListenAudioHandler.defaultPauseKeepAliveDuration, const Duration(minutes: 30));
    });

    test('pause keeps foreground service alive until pauseKeepAliveDuration elapses, then stops cleanly while preserving queue', () async {
      final handler = AnyListenAudioHandler(
        db: db,
        resolver: resolver,
        pauseKeepAliveDuration: const Duration(milliseconds: 80),
      );
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      // Seed queue & simulate active playback state
      final track = MusicTrack(
        id: 'wy_100',
        name: '晴天',
        singer: '周杰伦',
        source: 'wy',
        musicId: '100',
      );
      handler.addToQueueNext(track);
      handler.playbackState.add(
        handler.playbackState.value.copyWith(
          playing: true,
          processingState: AudioProcessingState.ready,
        ),
      );

      // Schedule pause timeout directly via pause()
      try {
        await handler.pause();
      } catch (_) {
        // Fallback just_audio player has no platform channel in pure VM tests;
        // pause keep-alive timer should still be armed.
      }

      // Immediately after pause: service must NOT have transitioned to idle yet
      expect(handler.hasActivePauseKeepAliveTimer, isTrue);
      expect(handler.playbackState.value.processingState, isNot(AudioProcessingState.idle));

      // Wait past the 80ms pause keep-alive timeout
      await Future<void>.delayed(const Duration(milliseconds: 140));

      expect(handler.hasActivePauseKeepAliveTimer, isFalse);
      expect(handler.playbackState.value.processingState, AudioProcessingState.idle);
      expect(handler.playbackState.value.playing, isFalse);
      // Queue & current track remain intact for later resume
      expect(handler.snapshot.queue.length, 1);
      expect(handler.snapshot.currentIndex, 0);
    });

    test('cancelling pause keep-alive timer on resume prevents premature stop', () async {
      final handler = AnyListenAudioHandler(
        db: db,
        resolver: resolver,
        pauseKeepAliveDuration: const Duration(milliseconds: 90),
      );
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      handler.playbackState.add(
        handler.playbackState.value.copyWith(
          playing: true,
          processingState: AudioProcessingState.ready,
        ),
      );
      handler.armPauseKeepAliveTimerForTest();
      expect(handler.hasActivePauseKeepAliveTimer, isTrue);

      await Future<void>.delayed(const Duration(milliseconds: 30));
      handler.cancelPauseKeepAliveTimerForTest();
      expect(handler.hasActivePauseKeepAliveTimer, isFalse);

      await Future<void>.delayed(const Duration(milliseconds: 100));
      // Still ready — not stopped!
      expect(handler.playbackState.value.processingState, AudioProcessingState.ready);
    });

    test('transient idle state during active track switch maps to loading to prevent FGS teardown', () {
      expect(
        AnyListenAudioHandler.mapProcessingStateForService(
          EngineProcessingState.idle,
          isSwitchingTrack: true,
        ),
        AudioProcessingState.loading,
      );
      expect(
        AnyListenAudioHandler.mapProcessingStateForService(
          EngineProcessingState.idle,
          isSwitchingTrack: false,
        ),
        AudioProcessingState.idle,
      );
      expect(
        AnyListenAudioHandler.mapProcessingStateForService(
          EngineProcessingState.loading,
          isSwitchingTrack: false,
        ),
        AudioProcessingState.loading,
      );
      expect(
        AnyListenAudioHandler.mapProcessingStateForService(
          EngineProcessingState.buffering,
          isSwitchingTrack: true,
        ),
        AudioProcessingState.buffering,
      );
      expect(
        AnyListenAudioHandler.mapProcessingStateForService(
          EngineProcessingState.ready,
          isSwitchingTrack: false,
        ),
        AudioProcessingState.ready,
      );
    });

    test('finding1: 30-min pause expiry explicitly releases Android foreground service & wakeLock', () async {
      const ch = MethodChannel('app.koda.android/keepalive_test_release_fgs');
      final invoked = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        invoked.add(call.method);
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      final keepAlive = BackgroundKeepAliveService(channelOverride: ch, useNativeChannel: true);
      final handler = AnyListenAudioHandler(
        db: db,
        resolver: resolver,
        pauseKeepAliveDuration: const Duration(milliseconds: 60),
        keepAlive: keepAlive,
      );
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      handler.armPauseKeepAliveTimerForTest();
      await Future<void>.delayed(const Duration(milliseconds: 120));

      expect(invoked, contains('releaseForegroundService'));
    });

    test('finding2: pending resume position clears on explicit seek or stop so replay starts at 00:00', () async {
      final handler = AnyListenAudioHandler(
        db: db,
        resolver: resolver,
        pauseKeepAliveDuration: const Duration(minutes: 30),
      );
      addTearDown(handler.disposeHandler);
      await Future<void>.delayed(const Duration(milliseconds: 20));

      handler.setPendingResumeForTest('wy_100', const Duration(seconds: 83));
      expect(handler.pendingResumePositionForTest, const Duration(seconds: 83));

      try {
        await handler.seek(Duration.zero);
      } catch (_) {}
      expect(handler.pendingResumePositionForTest, Duration.zero);

      handler.setPendingResumeForTest('wy_100', const Duration(seconds: 42));
      try {
        await handler.stop();
      } catch (_) {}
      expect(handler.pendingResumePositionForTest, Duration.zero);
    });
  });

  group('BackgroundKeepAliveService & SettingsScreen card', () {
    test('prompts notification permission at most once per install', () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_test_once');
      var reqCount = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': false,
            'ignoringBatteryOptimizations': false,
            'isHyperOsOrMiui': true,
            'manufacturer': 'Xiaomi',
            'sdkInt': 37,
          };
        }
        if (call.method == 'requestNotificationPermission') {
          reqCount++;
          return false;
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      final svc = BackgroundKeepAliveService(channelOverride: ch, useNativeChannel: true);
      await svc.promptNotificationOnceIfNeeded(db);
      await svc.promptNotificationOnceIfNeeded(db);
      expect(reqCount, 1);
    });

    test('finding5: does not prompt or open Settings on API < 33 during first play', () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_test_api32');
      var reqCount = 0;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': false,
            'ignoringBatteryOptimizations': false,
            'isHyperOsOrMiui': false,
            'manufacturer': 'Google',
            'sdkInt': 32,
          };
        }
        if (call.method == 'requestNotificationPermission') {
          reqCount++;
          return 'unsupported';
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      final svc = BackgroundKeepAliveService(channelOverride: ch, useNativeChannel: true);
      await svc.promptNotificationOnceIfNeeded(db);
      expect(reqCount, 0);
    });

    testWidgets('SettingsScreen renders 后台播放保活 card with HyperOS shortcut and live statuses',
        (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_ka_ui_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_test_ui');
      final invoked = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        invoked.add(call.method);
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': false,
            'ignoringBatteryOptimizations': false,
            'isHyperOsOrMiui': true,
            'manufacturer': 'Xiaomi',
            'sdkInt': 37,
          };
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      final keepAlive = BackgroundKeepAliveService(channelOverride: ch, useNativeChannel: true);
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
        keepAlive: keepAlive,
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

      await tester.scrollUntilVisible(find.text('后台播放保活'), 200);
      await tester.ensureVisible(find.text('后台播放保活'));
      await tester.pumpAndSettle();
      expect(find.text('后台播放保活'), findsOneWidget);
      await tester.scrollUntilVisible(find.text('小米 / HyperOS 省电策略'), 200);
      await tester.ensureVisible(find.text('小米 / HyperOS 省电策略'));
      await tester.pumpAndSettle();
      expect(find.text('媒体通知权限'), findsOneWidget);
      expect(find.text('忽略电池优化'), findsOneWidget);
      expect(find.text('小米 / HyperOS 省电策略'), findsOneWidget);

      await tester.tap(find.text('小米 / HyperOS 省电策略'));
      await tester.pumpAndSettle();
      expect(invoked, contains('openOemBatterySettings'));
    });

    test('runAutoOnboardingOnceIfNeeded chains notification -> battery -> OEM guide once in order',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_chain_oppo');
      final sequence = <String>[];
      var notifGranted = false;
      var batteryIgnored = false;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        sequence.add(call.method);
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': notifGranted,
            'ignoringBatteryOptimizations': batteryIgnored,
            'oemFamily': 'oppo',
            'hasOemBatterySettings': true,
            'isHyperOsOrMiui': false,
            'manufacturer': 'OnePlus',
            'sdkInt': 35,
          };
        }
        if (call.method == 'requestNotificationPermission') {
          notifGranted = true;
          return 'granted';
        }
        if (call.method == 'requestIgnoreBatteryOptimizations') {
          expect(call.arguments, {'openSettingsIfGranted': false});
          batteryIgnored = true;
          return true;
        }
        if (call.method == 'openOemBatterySettings') {
          return true;
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      var oemDialogCount = 0;
      AndroidOemFamily? seenFamily;
      final svc = BackgroundKeepAliveService(
        channelOverride: ch,
        useNativeChannel: true,
        isForegroundCheck: () => true,
        onPromptOemGuide: (status) async {
          oemDialogCount++;
          seenFamily = status.oemFamily;
          sequence.add('oemGuideDialog');
          return true;
        },
      );

      await svc.runAutoOnboardingOnceIfNeeded(db);
      expect(oemDialogCount, 1);
      expect(seenFamily, AndroidOemFamily.oppo);
      expect(
        sequence.where((e) => e != 'getStatus').toList(),
        [
          'requestNotificationPermission',
          'requestIgnoreBatteryOptimizations',
          'oemGuideDialog',
          'openOemBatterySettings',
        ],
      );

      // Second invocation is a no-op (never nags again)
      await svc.runAutoOnboardingOnceIfNeeded(db);
      expect(oemDialogCount, 1);
    });

    test('runAutoOnboardingOnceIfNeeded skips OEM dialog on standard Android and defers while backgrounded',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_chain_pixel');
      final sequence = <String>[];
      var foreground = false;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        sequence.add(call.method);
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': true,
            'ignoringBatteryOptimizations': false,
            'oemFamily': 'standard',
            'hasOemBatterySettings': false,
            'isHyperOsOrMiui': false,
            'manufacturer': 'Google',
            'sdkInt': 35,
          };
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      var oemDialogShown = false;
      final svc = BackgroundKeepAliveService(
        channelOverride: ch,
        useNativeChannel: true,
        isForegroundCheck: () => foreground,
        onPromptOemGuide: (_) async {
          oemDialogShown = true;
          return true;
        },
      );

      // While backgrounded, does not run or consume the one-time flag
      await svc.runAutoOnboardingOnceIfNeeded(db);
      expect(sequence, isEmpty);
      expect(db.getSetting(BackgroundKeepAliveService.onboardingSettingKey), isNull);

      // Once foregrounded, skips already-granted notification, requests battery, skips OEM dialog
      foreground = true;
      await svc.runAutoOnboardingOnceIfNeeded(db);
      expect(
        sequence.where((e) => e != 'getStatus').toList(),
        ['requestIgnoreBatteryOptimizations'],
      );
      expect(oemDialogShown, isFalse);
      expect(db.getSetting(BackgroundKeepAliveService.onboardingSettingKey), '1');
    });

    testWidgets('SettingsScreen renders tailored OEM entry for non-Xiaomi devices (e.g. Huawei)',
        (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_ka_huawei_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_test_huawei');
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': true,
            'ignoringBatteryOptimizations': true,
            'oemFamily': 'huawei',
            'hasOemBatterySettings': true,
            'isHyperOsOrMiui': false,
            'manufacturer': 'HUAWEI',
            'sdkInt': 34,
          };
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      final keepAlive = BackgroundKeepAliveService(channelOverride: ch, useNativeChannel: true);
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
        keepAlive: keepAlive,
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

      await tester.scrollUntilVisible(find.text('华为 / HarmonyOS 应用启动管理'), 260);
      expect(find.text('华为 / HarmonyOS 应用启动管理'), findsOneWidget);
      expect(find.text('小米 / HyperOS 省电策略'), findsNothing);
    });

    testWidgets('AnyListenMobileApp triggers chained onboarding immediately on launch without playing music',
        (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_ka_launch_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_test_launch');
      final sequence = <String>[];
      var notifGranted = false;
      var batteryIgnored = false;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        sequence.add(call.method);
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': notifGranted,
            'ignoringBatteryOptimizations': batteryIgnored,
            'oemFamily': 'vivo',
            'hasOemBatterySettings': true,
            'isHyperOsOrMiui': false,
            'manufacturer': 'vivo',
            'sdkInt': 35,
          };
        }
        if (call.method == 'requestNotificationPermission') {
          notifGranted = true;
          return 'granted';
        }
        if (call.method == 'requestIgnoreBatteryOptimizations') {
          batteryIgnored = true;
          return true;
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      final keepAlive = BackgroundKeepAliveService(channelOverride: ch, useNativeChannel: true);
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
        keepAlive: keepAlive,
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: const AnyListenMobileApp(),
        ),
      );
      await tester.pumpAndSettle();

      // Step 0: Pre-flight consent dialog appears FIRST before any system permission calls
      expect(find.text('开启后台听歌防中断'), findsOneWidget);
      expect(find.text('同意并开始配置'), findsOneWidget);
      expect(find.text('暂不开启'), findsOneWidget);
      expect(sequence.where((e) => e != 'getStatus').toList(), isEmpty);

      // User taps "同意并开始配置" -> chains Notification -> Battery -> OEM guide dialog
      await tester.tap(find.text('同意并开始配置'));
      await tester.pumpAndSettle();

      expect(
        sequence.where((e) => e != 'getStatus').toList(),
        ['requestNotificationPermission', 'requestIgnoreBatteryOptimizations'],
      );
      expect(find.text('完成后台播放保活'), findsOneWidget);
      expect(find.text('最后一步 · vivo / iQOO 后台高耗电管理'), findsOneWidget);

      await tester.tap(find.text('前往设置'));
      await tester.pumpAndSettle();
      expect(sequence, contains('openOemBatterySettings'));
    });

    testWidgets('Declining pre-flight consent dialog skips all system permission requests',
        (tester) async {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_ka_decline_');
      addTearDown(() => tmpDir.deleteSync(recursive: true));
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_test_decline');
      final sequence = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        sequence.add(call.method);
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': false,
            'ignoringBatteryOptimizations': false,
            'oemFamily': 'xiaomi',
            'hasOemBatterySettings': true,
            'isHyperOsOrMiui': true,
            'manufacturer': 'Xiaomi',
            'sdkInt': 37,
          };
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      final keepAlive = BackgroundKeepAliveService(channelOverride: ch, useNativeChannel: true);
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
        keepAlive: keepAlive,
      );

      await tester.pumpWidget(
        ProviderScope(
          overrides: [mobileServicesProvider.overrideWithValue(services)],
          child: const AnyListenMobileApp(),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('开启后台听歌防中断'), findsOneWidget);
      await tester.tap(find.text('暂不开启'));
      await tester.pumpAndSettle();

      // Zero system permission calls should have fired, and onboarding is marked done
      expect(sequence.where((e) => e != 'getStatus').toList(), isEmpty);
      expect(db.getSetting(BackgroundKeepAliveService.onboardingSettingKey), '1');
    });

    test('OEM-only remaining step jumps directly after intro consent without redundant second dialog',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      const ch = MethodChannel('app.koda.android/keepalive_oem_only');
      final sequence = <String>[];
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(ch, (call) async {
        sequence.add(call.method);
        if (call.method == 'getStatus') {
          return {
            'notificationGranted': true,
            'ignoringBatteryOptimizations': true,
            'oemFamily': 'xiaomi',
            'hasOemBatterySettings': true,
            'isHyperOsOrMiui': true,
            'manufacturer': 'Xiaomi',
            'sdkInt': 37,
          };
        }
        return true;
      });
      addTearDown(() {
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
            .setMockMethodCallHandler(ch, null);
      });

      var introCount = 0;
      var oemSecondDialogCount = 0;
      final svc = BackgroundKeepAliveService(
        channelOverride: ch,
        useNativeChannel: true,
        isForegroundCheck: () => true,
        onPromptIntroConsent: (_) async {
          introCount++;
          return true;
        },
        onPromptOemGuide: (_) async {
          oemSecondDialogCount++;
          return true;
        },
      );

      await svc.runAutoOnboardingOnceIfNeeded(db);
      expect(introCount, 1);
      expect(oemSecondDialogCount, 0);
      expect(sequence.where((e) => e != 'getStatus').toList(), ['openOemBatterySettings']);
    });
  });
}
