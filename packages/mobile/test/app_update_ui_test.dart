import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/core/diagnostics/crash_diagnostics.dart';
import 'package:koda_mobile/core/net/network_probe.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/core/update/app_update_installer.dart';
import 'package:koda_mobile/core/update/app_update_models.dart';
import 'package:koda_mobile/core/update/app_update_service.dart';
import 'package:koda_mobile/features/settings/app_update_card.dart';
import 'package:koda_mobile/features/settings/app_update_dialogs.dart';
import 'package:koda_mobile/theme/skin_registry.dart';
import 'package:koda_mobile/theme/skin_theme_builder.dart';
import 'package:path/path.dart' as p;

class _UiFakeInstaller implements AppUpdateInstaller {
  bool canInstall = true;
  final List<String> installed = [];
  final List<String> openedUrls = [];
  int openPermSettings = 0;

  @override
  Future<bool> canRequestPackageInstalls() async => canInstall;

  @override
  Future<void> openInstallPermissionSettings() async {
    openPermSettings += 1;
  }

  @override
  Future<bool> installApk(String filePath) async {
    installed.add(filePath);
    return true;
  }

  @override
  Future<bool> openExternalUrl(String url) async {
    openedUrls.add(url);
    return true;
  }

  @override
  Future<int?> getFreeDiskBytes(String dirPath) async => 1024 * 1024 * 1024;
}

class _MockDioAdapter implements HttpClientAdapter {
  _MockDioAdapter(this._onFetch);

  final Future<ResponseBody> Function(RequestOptions options) _onFetch;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) =>
      _onFetch(options);

  @override
  void close({bool force = false}) {}
}

CrashBuildInfo _uiBuildInfo() => const CrashBuildInfo(
      versionName: '1.3.0',
      versionCode: 130,
      buildType: 'release',
      gitCommit: 'abc1234',
      buildTime: '2027-01-01T00:00:00Z',
      device: 'android',
      osVersion: '15',
      abi: 'arm64-v8a',
      fingerprint: '',
    );

Widget _wrap(Widget child) {
  final skin = SkinRegistry.resolve(SkinRegistry.defaultSkinId);
  return MaterialApp(
    theme: SkinThemeBuilder.buildTheme(skin),
    home: Scaffold(body: SingleChildScrollView(child: child)),
  );
}

void main() {
  late Directory tempDir;
  late MobileDatabase db;
  late _UiFakeInstaller installer;

  setUp(() {
    tempDir = Directory.systemTemp.createTempSync('koda_update_ui_');
    db = MobileDatabase.open(p.join(tempDir.path, 'ui.sqlite'));
    installer = _UiFakeInstaller();
  });

  tearDown(() {
    db.close();
    if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
  });

  AppUpdateService makeService(
    Future<ResponseBody> Function(RequestOptions options) onFetch,
  ) {
    final dio = Dio()..httpClientAdapter = _MockDioAdapter(onFetch);
    return AppUpdateService(
      db: db,
      updatesDir: Directory(p.join(tempDir.path, 'updates')),
      installer: installer,
      dio: dio,
      getBuildInfo: () async => _uiBuildInfo(),
      getTransport: () => NetworkTransport.wifi,
      manifestUrl:
          'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/latest.json',
      retryBackoffs: const [Duration.zero, Duration.zero],
      shaMismatchBackoff: Duration.zero,
    );
  }

  testWidgets(
      'manual download renders inline progress bar without modal dialog and lets user interact outside',
      (tester) async {
    final apk = Uint8List.fromList(List<int>.generate(16 * 1024, (i) => i & 0xff));
    final sha = crypto.sha256.convert(apk).toString();
    final streamController = StreamController<Uint8List>();

    final svc = makeService((options) async {
      if (options.path.endsWith('/latest.json')) {
        return ResponseBody.fromString(
          jsonEncode({
            'schemaVersion': 1,
            'versionName': '1.4.0',
            'versionCode': 140,
            'releaseNotes': '优化播放体验',
            'publishedAt': '2027-01-01T08:00:00Z',
            'apk': {
              'url':
                  'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda-v1.4.0-b140-arm64.apk',
              'sha256': sha,
              'sizeBytes': apk.length,
            },
          }),
          200,
          headers: {
            Headers.contentTypeHeader: ['application/json'],
          },
        );
      }
      return ResponseBody(
        streamController.stream,
        200,
        headers: {
          Headers.contentLengthHeader: ['${apk.length}'],
        },
      );
    });
    addTearDown(() async {
      if (!streamController.isClosed) await streamController.close();
      svc.dispose();
    });

    var outsideTaps = 0;
    await tester.pumpWidget(
      _wrap(
        Column(
          children: [
            AppUpdateCard(service: svc, buildInfo: _uiBuildInfo()),
            ElevatedButton(
              onPressed: () => outsideTaps += 1,
              child: const Text('继续操作按钮'),
            ),
          ],
        ),
      ),
    );

    await tester.tap(find.text('检查更新'));
    await tester.pump();
    streamController.add(apk.sublist(0, apk.length ~/ 2));
    await tester.pump(const Duration(milliseconds: 20));

    // Non-blocking inline progress bar, ZERO AlertDialog!
    expect(find.byType(AlertDialog), findsNothing);
    expect(find.byType(LinearProgressIndicator), findsOneWidget);
    expect(find.text('取消'), findsOneWidget);

    // User can still interact freely with other controls on screen!
    await tester.tap(find.text('继续操作按钮'));
    expect(outsideTaps, 1);

    // Finish download and verify direct install without asking confirmation dialog!
    streamController.add(apk.sublist(apk.length ~/ 2));
    await streamController.close();
    for (var i = 0; i < 25 && installer.installed.isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 25)),
      );
      await tester.pump(const Duration(milliseconds: 20));
    }

    expect(find.byType(AlertDialog), findsNothing);
    expect(installer.installed.length, 1);
  });

  testWidgets('manual error shows inline retry and browser fallback without modal popup',
      (tester) async {
    final apk = Uint8List.fromList(List<int>.generate(4096, (i) => i & 0xff));
    final sha = crypto.sha256.convert(apk).toString();
    final svc = makeService((options) async {
      if (options.path.endsWith('/latest.json')) {
        return ResponseBody.fromString(
          jsonEncode({
            'schemaVersion': 1,
            'versionName': '1.4.0',
            'versionCode': 140,
            'releaseNotes': '优化',
            'publishedAt': '2027-01-01T08:00:00Z',
            'apk': {
              'url':
                  'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda-v1.4.0-b140-arm64.apk',
              'sha256': sha,
              'sizeBytes': apk.length,
            },
          }),
          200,
        );
      }
      throw DioException(
        requestOptions: options,
        type: DioExceptionType.connectionError,
        message: 'network down',
      );
    });
    addTearDown(svc.dispose);

    await tester.pumpWidget(
      _wrap(AppUpdateCard(service: svc, buildInfo: _uiBuildInfo())),
    );

    await tester.tap(find.text('检查更新'));
    for (var i = 0; i < 6; i++) {
      await tester.pump(const Duration(milliseconds: 20));
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 10)),
      );
    }
    await tester.pump();

    expect(find.byType(AlertDialog), findsNothing);
    expect(find.text('重试'), findsOneWidget);
    expect(find.text('浏览器下载'), findsOneWidget);

    await tester.tap(find.text('浏览器下载'));
    await tester.pump();
    expect(installer.openedUrls.length, 1);
  });

  testWidgets('auto silent download toggle persists setting', (tester) async {
    final svc = makeService((_) async => ResponseBody.fromString('{}', 200));
    addTearDown(svc.dispose);

    await tester.pumpWidget(
      _wrap(AppUpdateCard(service: svc, buildInfo: _uiBuildInfo())),
    );
    expect(svc.autoDownloadEnabled, isTrue);

    await tester.tap(find.byType(Switch));
    await tester.pump();
    expect(svc.autoDownloadEnabled, isFalse);
  });

  testWidgets('showSilentUpdateReadyDialog displays release notes and invokes actions',
      (tester) async {
    final manifest = AppUpdateManifest(
      schemaVersion: 1,
      versionName: '1.4.0',
      versionCode: 140,
      releaseNotes: '修复 QQ 搜索\n新增离线缓存优化',
      publishedAt: '2027-01-01T08:00:00Z',
      apk: AppUpdateApkInfo(
        url:
            'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda-v1.4.0-b140-arm64.apk',
        sha256: 'a' * 64,
        sizeBytes: 50 * 1024 * 1024,
      ),
    );

    var installCount = 0;
    var skipCount = 0;
    var deferCount = 0;

    await tester.pumpWidget(
      _wrap(
        Builder(
          builder: (ctx) => ElevatedButton(
            onPressed: () {
              unawaited(
                showSilentUpdateReadyDialog(
                  ctx,
                  manifest,
                  onInstall: () => installCount += 1,
                  onSkip: () => skipCount += 1,
                  onDefer: () => deferCount += 1,
                ),
              );
            },
            child: const Text('打开弹窗'),
          ),
        ),
      ),
    );

    await tester.tap(find.text('打开弹窗'));
    await tester.pumpAndSettle();

    expect(find.textContaining('v1.4.0'), findsOneWidget);
    expect(find.textContaining('修复 QQ 搜索'), findsOneWidget);
    await tester.tap(find.text('立即更新'));
    await tester.pumpAndSettle();
    expect(installCount, 1);
    expect(skipCount, 0);
    expect(deferCount, 0);
  });
}
