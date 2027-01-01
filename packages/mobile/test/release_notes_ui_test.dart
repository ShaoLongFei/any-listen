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
import 'package:koda_mobile/core/update/app_update_service.dart';
import 'package:koda_mobile/features/settings/app_update_card.dart';
import 'package:koda_mobile/features/settings/release_notes_markdown.dart';
import 'package:koda_mobile/features/settings/version_history_page.dart';
import 'package:koda_mobile/theme/skin_registry.dart';
import 'package:koda_mobile/theme/skin_theme_builder.dart';
import 'package:path/path.dart' as p;

class _TestInstaller implements AppUpdateInstaller {
  final List<String> installed = [];

  @override
  Future<bool> canRequestPackageInstalls() async => true;

  @override
  Future<void> openInstallPermissionSettings() async {}

  @override
  Future<bool> installApk(String filePath) async {
    installed.add(filePath);
    return true;
  }

  @override
  Future<bool> openExternalUrl(String url) async => true;

  @override
  Future<int?> getFreeDiskBytes(String dirPath) async => 1024 * 1024 * 1024;
}

class _TestDioAdapter implements HttpClientAdapter {
  _TestDioAdapter(this._onFetch);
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

CrashBuildInfo _testBuildInfo() => const CrashBuildInfo(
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

Widget _wrapApp(Widget child) {
  final skin = SkinRegistry.resolve(SkinRegistry.defaultSkinId);
  return MaterialApp(
    theme: SkinThemeBuilder.buildTheme(skin),
    home: child,
  );
}

void main() {
  late Directory tempDir;
  late MobileDatabase db;
  late _TestInstaller installer;

  setUp(() {
    tempDir = Directory.systemTemp.createTempSync('koda_notes_ui_');
    db = MobileDatabase.open(p.join(tempDir.path, 'notes_ui.sqlite'));
    installer = _TestInstaller();
  });

  tearDown(() {
    db.close();
    if (tempDir.existsSync()) tempDir.deleteSync(recursive: true);
  });

  testWidgets(
      'ReleaseNotesMarkdown renders headings, bullets, inline bold/code, and safely degrades unclosed markers',
      (tester) async {
    await tester.pumpWidget(
      _wrapApp(
        const Scaffold(
          body: SingleChildScrollView(
            child: ReleaseNotesMarkdown(
              markdown: '''
## 核心亮点
一句话概括本次更新

- **自动更新**：支持 `SHA-256` 校验与断点续传
- 异常标记 **未闭合加粗 与 `未闭合代码
---
1. 第一条有序说明
''',
            ),
          ),
        ),
      ),
    );

    expect(find.text('核心亮点'), findsOneWidget);
    expect(find.textContaining('自动更新', findRichText: true), findsOneWidget);
    expect(find.textContaining('SHA-256', findRichText: true), findsOneWidget);
    expect(find.textContaining('未闭合加粗', findRichText: true), findsOneWidget);
    expect(find.textContaining('第一条有序说明', findRichText: true), findsOneWidget);
    expect(find.byType(Divider), findsOneWidget);
  });

  testWidgets(
      'AppUpdateCard shows next-version preview button only when a newer version is known and opens formatted sheet',
      (tester) async {
    final apk = Uint8List.fromList(List<int>.generate(1024, (i) => i & 0xff));
    final sha = crypto.sha256.convert(apk).toString();
    final dio = Dio()
      ..httpClientAdapter = _TestDioAdapter((options) async {
        if (options.path.endsWith('/latest.json')) {
          return ResponseBody.fromString(
            jsonEncode({
              'schemaVersion': 1,
              'versionName': '1.4.0',
              'versionCode': 140,
              'releaseNotes': '极光皮肤与自动更新上线\n\n- **极光夜幕**：全新双极光主题\n- **自动更新**：后台静默下载',
              'publishedAt': '2027-01-02T08:00:00Z',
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
        return ResponseBody.fromBytes(apk, 200, headers: {
          Headers.contentLengthHeader: ['${apk.length}'],
        });
      });

    final svc = AppUpdateService(
      db: db,
      updatesDir: Directory(p.join(tempDir.path, 'updates')),
      installer: installer,
      dio: dio,
      getBuildInfo: () async => _testBuildInfo(),
      getTransport: () => NetworkTransport.wifi,
      loadBundledChangelogRaw: () async => jsonEncode({
        'schemaVersion': 1,
        'entries': [
          {
            'version': '1.3.0',
            'date': '2026-12-31',
            'summary': '离线下载',
            'highlights': ['支持离线保存'],
          },
        ],
      }),
    );
    svc.setAutoDownloadEnabled(false);
    addTearDown(svc.dispose);

    await tester.pumpWidget(
      _wrapApp(
        Scaffold(
          body: SingleChildScrollView(
            child: AppUpdateCard(service: svc, buildInfo: _testBuildInfo()),
          ),
        ),
      ),
    );

    // Before discovering a newer version: no next-version preview button, but version history tile is present.
    expect(find.byKey(const Key('app_update_preview_notes_btn')), findsNothing);
    expect(find.byKey(const Key('app_update_version_history_tile')), findsOneWidget);

    // Discover newer version silently (autoDownload is off -> stage.available)
    await tester.runAsync(() => svc.runSilentCheckIfNeeded(force: true));
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('app_update_preview_notes_btn')), findsOneWidget);

    // Tap preview -> opens concise next-version preview sheet
    await tester.tap(find.byKey(const Key('app_update_preview_notes_btn')));
    await tester.pumpAndSettle();

    expect(find.text('新版本 v1.4.0'), findsOneWidget);
    expect(find.textContaining('极光皮肤与自动更新上线', findRichText: true), findsOneWidget);
    expect(find.textContaining('极光夜幕', findRichText: true), findsOneWidget);
    expect(find.text('下载并安装'), findsOneWidget);
  });

  testWidgets(
      'VersionHistoryPage renders bundled timeline immediately, marks current version, and refreshes from OSS',
      (tester) async {
    final remoteCompleter = Completer<ResponseBody>();
    final dio = Dio()
      ..httpClientAdapter = _TestDioAdapter((options) {
        if (options.path.endsWith('/changelog.json')) {
          return remoteCompleter.future;
        }
        return Future.value(ResponseBody.fromString('{}', 404));
      });

    final svc = AppUpdateService(
      db: db,
      updatesDir: Directory(p.join(tempDir.path, 'updates')),
      installer: installer,
      dio: dio,
      getBuildInfo: () async => _testBuildInfo(),
      getTransport: () => NetworkTransport.wifi,
      loadBundledChangelogRaw: () async => jsonEncode({
        'schemaVersion': 1,
        'entries': [
          {
            'version': '1.3.0',
            'date': '2026-12-31',
            'summary': '上线离线下载系统',
            'highlights': ['**离线下载**：断网也能听'],
          },
          {
            'version': '1.0.0',
            'date': '2026-12-18',
            'summary': '首个正式版本',
            'highlights': ['唱片月刊视觉'],
          },
        ],
      }),
    );
    addTearDown(svc.dispose);

    await tester.pumpWidget(
      _wrapApp(
        VersionHistoryPage(
          service: svc,
          currentVersionName: '1.3.0+130',
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));

    // Bundled versions rendered immediately while remote is still pending
    expect(find.text('v1.3.0'), findsOneWidget);
    expect(find.text('当前'), findsOneWidget);
    expect(find.text('上线离线下载系统'), findsOneWidget);
    expect(find.text('v1.0.0'), findsOneWidget);

    // Remote OSS returns newer v1.4.0 entry
    remoteCompleter.complete(
      ResponseBody.fromString(
        jsonEncode({
          'schemaVersion': 1,
          'entries': [
            {
              'version': '1.4.0',
              'date': '2027-01-02',
              'summary': 'Koda 双极光主题与自动更新',
              'highlights': ['后台静默更新'],
            },
            {
              'version': '1.3.0',
              'date': '2026-12-31',
              'summary': '上线离线下载系统',
              'highlights': ['**离线下载**：断网也能听'],
            },
          ],
        }),
        200,
      ),
    );
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();

    expect(find.text('v1.4.0'), findsOneWidget);
    expect(find.text('Koda 双极光主题与自动更新'), findsOneWidget);
  });

  testWidgets(
      '[Review #4] VersionHistoryPage header does not overflow on narrow screen with large text scale and prerelease version',
      (tester) async {
    tester.view.physicalSize = const Size(300, 640);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    final dio = Dio()
      ..httpClientAdapter = _TestDioAdapter(
        (_) async => ResponseBody.fromString('{}', 404),
      );

    final svc = AppUpdateService(
      db: db,
      updatesDir: Directory(p.join(tempDir.path, 'updates')),
      installer: installer,
      dio: dio,
      getBuildInfo: () async => _testBuildInfo(),
      getTransport: () => NetworkTransport.offline,
      loadBundledChangelogRaw: () async => jsonEncode({
        'schemaVersion': 1,
        'entries': [
          {
            'version': '1.4.0-alpha.123456',
            'date': '2027-01-02',
            'summary': '超长预发布版本号防溢出验证',
            'highlights': ['窄屏与大字号下正常排版'],
          },
        ],
      }),
    );
    addTearDown(svc.dispose);

    await tester.pumpWidget(
      MediaQuery(
        data: const MediaQueryData(
          size: Size(300, 640),
          textScaler: TextScaler.linear(1.6),
        ),
        child: _wrapApp(
          VersionHistoryPage(
            service: svc,
            currentVersionName: '1.4.0-alpha.123456',
          ),
        ),
      ),
    );
    await tester.runAsync(
      () => Future<void>.delayed(const Duration(milliseconds: 20)),
    );
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(find.text('当前'), findsOneWidget);
    expect(find.text('2027-01-02'), findsOneWidget);
  });
}
