import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart' as crypto;
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/core/diagnostics/crash_diagnostics.dart';
import 'package:koda_mobile/core/net/network_probe.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:koda_mobile/core/update/app_update_installer.dart';
import 'package:koda_mobile/core/update/app_update_models.dart';
import 'package:koda_mobile/core/update/app_update_service.dart';
import 'package:path/path.dart' as p;

class _FakeAppUpdateInstaller implements AppUpdateInstaller {
  bool canInstall = true;
  bool installReturnValue = true;
  int? freeDiskBytes = 1024 * 1024 * 1024; // 1 GiB
  final List<String> installedApkPaths = [];
  final List<String> openedUrls = [];
  int openPermissionSettingsCount = 0;

  @override
  Future<bool> canRequestPackageInstalls() async => canInstall;

  @override
  Future<void> openInstallPermissionSettings() async {
    openPermissionSettingsCount += 1;
  }

  @override
  Future<bool> installApk(String filePath) async {
    installedApkPaths.add(filePath);
    return installReturnValue;
  }

  @override
  Future<bool> openExternalUrl(String url) async {
    openedUrls.add(url);
    return true;
  }

  @override
  Future<int?> getFreeDiskBytes(String dirPath) async => freeDiskBytes;
}

CrashBuildInfo _buildInfo(int versionCode, {String versionName = '1.3.0'}) =>
    CrashBuildInfo(
      versionName: versionName,
      versionCode: versionCode,
      buildType: 'release',
      gitCommit: 'abc1234',
      buildTime: '2027-01-01T00:00:00Z',
      device: 'android',
      osVersion: '15',
      abi: 'arm64-v8a',
      fingerprint: '',
    );

Uint8List _makePayload(int length, {int seed = 7}) {
  final out = Uint8List(length);
  for (var i = 0; i < length; i++) {
    out[i] = (i * 31 + seed) & 0xff;
  }
  return out;
}

void main() {
  late Directory tempDir;
  late Directory updatesDir;
  late MobileDatabase db;
  late _FakeAppUpdateInstaller installer;
  late HttpServer server;
  late Future<void> Function(HttpRequest req) handler;

  setUp(() async {
    tempDir = Directory.systemTemp.createTempSync('koda_update_test_');
    updatesDir = Directory(p.join(tempDir.path, 'updates'));
    db = MobileDatabase.open(p.join(tempDir.path, 'test.sqlite'));
    installer = _FakeAppUpdateInstaller();
    handler = (req) async {
      req.response.statusCode = 404;
      await req.response.close();
    };
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    unawaited(() async {
      await for (final req in server) {
        try {
          await handler(req);
        } catch (_) {
          try {
            await req.response.close();
          } catch (_) {}
        }
      }
    }());
  });

  tearDown(() async {
    await server.close(force: true);
    db.close();
    if (tempDir.existsSync()) {
      tempDir.deleteSync(recursive: true);
    }
  });

  String baseUrl() => 'http://127.0.0.1:${server.port}/koda-releases/android';

  Map<String, dynamic> manifestMap({
    required Uint8List apkBytes,
    int versionCode = 140,
    String versionName = '1.4.0',
    String releaseNotes = '修复音源与优化体验',
    String? overrideSha256,
  }) {
    final sha = overrideSha256 ?? crypto.sha256.convert(apkBytes).toString();
    return {
      'schemaVersion': 1,
      'versionName': versionName,
      'versionCode': versionCode,
      'releaseNotes': releaseNotes,
      'publishedAt': '2027-01-01T08:00:00Z',
      'apk': {
        'url': '${baseUrl()}/koda-v$versionName-b$versionCode-arm64.apk',
        'sha256': sha,
        'sizeBytes': apkBytes.length,
      },
    };
  }

  AppUpdateService createService({
    int currentVersionCode = 130,
    NetworkTransport transport = NetworkTransport.cellular,
    bool foreground = true,
  }) {
    return AppUpdateService(
      db: db,
      updatesDir: updatesDir,
      installer: installer,
      getBuildInfo: () async => _buildInfo(currentVersionCode),
      getTransport: () => transport,
      manifestUrl: '${baseUrl()}/latest.json',
      allowedHost: '127.0.0.1',
      allowedPathPrefix: '/koda-releases/',
      allowHttpForTesting: true,
      retryBackoffs: const [Duration(milliseconds: 5), Duration(milliseconds: 5)],
      shaMismatchBackoff: const Duration(milliseconds: 5),
    )..isForegroundCheck = () => foreground;
  }

  Future<void> serveBytesWithRange(HttpRequest req, Uint8List bytes) async {
    final rangeHeader = req.headers.value(HttpHeaders.rangeHeader);
    if (rangeHeader != null && rangeHeader.startsWith('bytes=')) {
      final start = int.parse(rangeHeader.substring(6).split('-').first);
      if (start >= bytes.length) {
        req.response.statusCode = 416;
        await req.response.close();
        return;
      }
      final slice = bytes.sublist(start);
      req.response.statusCode = 206;
      req.response.headers.set(
        HttpHeaders.contentRangeHeader,
        'bytes $start-${bytes.length - 1}/${bytes.length}',
      );
      req.response.contentLength = slice.length;
      req.response.add(slice);
      await req.response.close();
      return;
    }
    req.response.statusCode = 200;
    req.response.contentLength = bytes.length;
    req.response.add(bytes);
    await req.response.close();
  }

  test('1. silent check downloads on cellular network, verifies SHA-256, and prompts once in foreground', () async {
    final apk = _makePayload(16 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    final prompted = <int>[];
    final svc = createService(transport: NetworkTransport.cellular);
    svc.onSilentReadyToPrompt = (m, apkPath) async {
      prompted.add(m.versionCode);
      expect(File(apkPath).existsSync(), isTrue);
    };

    await svc.runSilentCheckIfNeeded();

    expect(svc.state.value.stage, AppUpdateStage.readyToInstall);
    expect(prompted, [140]);
    expect(installer.installedApkPaths, isEmpty);
    expect(File(svc.state.value.readyApkPath!).lengthSync(), apk.length);
    svc.dispose();
  });

  test('2. offline silent check skips silently without entering error', () async {
    var requests = 0;
    handler = (req) async {
      requests += 1;
      req.response.statusCode = 500;
      await req.response.close();
    };
    final svc = createService(transport: NetworkTransport.offline);
    await svc.runSilentCheckIfNeeded();
    expect(requests, 0);
    expect(svc.state.value.stage, AppUpdateStage.idle);
    svc.dispose();
  });

  test('3. resumes download via Range 206 across simulated app exit/restart', () async {
    final apk = _makePayload(24 * 1024);
    final half = apk.length ~/ 2;
    final manifest = manifestMap(apkBytes: apk);
    final observedRanges = <String?>[];
    var apkRequests = 0;

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      apkRequests += 1;
      observedRanges.add(req.headers.value(HttpHeaders.rangeHeader));
      if (apkRequests <= 3) {
        // Simulate server dropping connection mid-stream (exhausting first session retries)
        req.response.statusCode = 200;
        req.response.contentLength = apk.length;
        req.response.add(apk.sublist(0, half));
        await req.response.flush();
        final socket = await req.response.detachSocket(writeHeaders: false);
        socket.destroy();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    // First session: fails mid-download leaving .part on disk
    final firstSession = createService();
    await firstSession.runSilentCheckIfNeeded();
    final partFile = File(p.join(updatesDir.path, 'koda-v1.4.0-b140-arm64.apk.part'));
    expect(partFile.existsSync(), isTrue);
    expect(partFile.lengthSync(), half);
    firstSession.dispose();

    // Second session (fresh service simulating app restart): resumes from half via Range
    final prompted = <int>[];
    final secondSession = createService();
    secondSession.onSilentReadyToPrompt = (m, _) async => prompted.add(m.versionCode);
    await secondSession.runSilentCheckIfNeeded();

    expect(observedRanges.last, 'bytes=$half-');
    expect(secondSession.state.value.stage, AppUpdateStage.readyToInstall);
    expect(prompted, [140]);
    secondSession.dispose();
  });

  test('4. recovers cleanly from 200 OK fallback and oversized .part / 416', () async {
    final apk = _makePayload(12 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    updatesDir.createSync(recursive: true);
    final partFile = File(p.join(updatesDir.path, 'koda-v1.4.0-b140-arm64.apk.part'));
    // Write oversized garbage into .part
    partFile.writeAsBytesSync(Uint8List(apk.length + 512));

    var ignoreRangeAndSend200 = true;
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      if (ignoreRangeAndSend200) {
        ignoreRangeAndSend200 = false;
        req.response.statusCode = 200;
        req.response.contentLength = apk.length;
        req.response.add(apk);
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    final svc = createService();
    await svc.checkAndDownloadManually();
    expect(installer.installedApkPaths.length, 1);
    expect(File(installer.installedApkPaths.first).lengthSync(), apk.length);
    svc.dispose();
  });

  test('5a. SHA-256 mismatch deletes corrupt .part and auto re-downloads cleanly (manual installs directly)', () async {
    final validApk = _makePayload(10 * 1024, seed: 3);
    final corruptApk = _makePayload(10 * 1024, seed: 99);
    final manifest = manifestMap(apkBytes: validApk);
    var apkAttempts = 0;
    final ranges = <String?>[];

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      apkAttempts += 1;
      ranges.add(req.headers.value(HttpHeaders.rangeHeader));
      final body = apkAttempts == 1 ? corruptApk : validApk;
      req.response.statusCode = 200;
      req.response.contentLength = body.length;
      req.response.add(body);
      await req.response.close();
    };

    final statusMessages = <String>[];
    final svc = createService();
    svc.state.addListener(() {
      final msg = svc.state.value.statusMessage;
      if (msg != null && msg.isNotEmpty) statusMessages.add(msg);
    });

    await svc.checkAndDownloadManually();

    expect(apkAttempts, 2);
    expect(ranges, [null, null]); // Attempt 2 restarted cleanly from byte 0
    expect(statusMessages.any((m) => m.contains('重新下载')), isTrue);
    expect(installer.installedApkPaths.length, 1);
    svc.dispose();
  });

  test('5b. persistent SHA-256 mismatch stops after 2 clean re-downloads (3 attempts total)', () async {
    final validApk = _makePayload(8 * 1024, seed: 1);
    final corruptApk = _makePayload(8 * 1024, seed: 42);
    final manifest = manifestMap(apkBytes: validApk);
    var apkAttempts = 0;

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      apkAttempts += 1;
      req.response.statusCode = 200;
      req.response.contentLength = corruptApk.length;
      req.response.add(corruptApk);
      await req.response.close();
    };

    final svc = createService();
    await svc.checkAndDownloadManually();

    expect(apkAttempts, 3); // 1 initial + 2 automatic clean re-downloads
    expect(svc.state.value.stage, AppUpdateStage.error);
    expect(svc.state.value.errorKind, AppUpdateErrorKind.checksumMismatch);
    expect(installer.installedApkPaths, isEmpty);
    final partFile = File(p.join(updatesDir.path, 'koda-v1.4.0-b140-arm64.apk.part'));
    expect(partFile.existsSync(), isFalse);
    svc.dispose();
  });

  test('6. single-flight silent download promoted by manual check installs directly without prompting', () async {
    final apk = _makePayload(20 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    final firstChunkSent = Completer<void>();
    final allowFinish = Completer<void>();
    var apkRequests = 0;

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      apkRequests += 1;
      req.response.statusCode = 200;
      req.response.contentLength = apk.length;
      req.response.add(apk.sublist(0, apk.length ~/ 2));
      await req.response.flush();
      if (!firstChunkSent.isCompleted) firstChunkSent.complete();
      await allowFinish.future;
      req.response.add(apk.sublist(apk.length ~/ 2));
      await req.response.close();
    };

    var silentPromptCalls = 0;
    final svc = createService();
    svc.onSilentReadyToPrompt = (_, _) async => silentPromptCalls += 1;

    final silentFuture = svc.runSilentCheckIfNeeded();
    await firstChunkSent.future;
    expect(svc.state.value.stage, AppUpdateStage.downloading);
    expect(svc.state.value.mode, AppUpdateMode.silent);

    // User manually clicks "检查更新" while silent download is active
    final manualFuture = svc.checkAndDownloadManually();
    // Wait a microtask for promotion
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(svc.state.value.mode, AppUpdateMode.manual);

    allowFinish.complete();
    await Future.wait([silentFuture, manualFuture]);

    expect(apkRequests, 1); // No duplicate download
    expect(silentPromptCalls, 0); // Did NOT ask confirmation
    expect(installer.installedApkPaths.length, 1); // Directly installed
    svc.dispose();
  });

  test('7. manual check installs directly when silent APK is already verified on disk', () async {
    final apk = _makePayload(8 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    var apkRequests = 0;

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      apkRequests += 1;
      await serveBytesWithRange(req, apk);
    };

    final svc = createService();
    await svc.runSilentCheckIfNeeded();
    expect(apkRequests, 1);
    expect(installer.installedApkPaths, isEmpty);

    await svc.checkAndDownloadManually();
    expect(apkRequests, 1); // Reused verified APK on disk
    expect(installer.installedApkPaths.length, 1);
    svc.dispose();
  });

  test('8. manual cancel preserves .part bytes for next Range resume', () async {
    final apk = _makePayload(20 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    final firstChunkSent = Completer<void>();
    final holdStream = Completer<void>();
    final ranges = <String?>[];
    var apkRequests = 0;

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      apkRequests += 1;
      ranges.add(req.headers.value(HttpHeaders.rangeHeader));
      if (apkRequests == 1) {
        req.response.statusCode = 200;
        req.response.contentLength = apk.length;
        req.response.add(apk.sublist(0, apk.length ~/ 2));
        await req.response.flush();
        if (!firstChunkSent.isCompleted) firstChunkSent.complete();
        await holdStream.future;
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    final svc = createService();
    final firstRun = svc.checkAndDownloadManually();
    await firstChunkSent.future;
    await Future<void>.delayed(const Duration(milliseconds: 30));
    await svc.cancelDownload();
    if (!holdStream.isCompleted) holdStream.complete();
    await firstRun;

    final partFile = File(p.join(updatesDir.path, 'koda-v1.4.0-b140-arm64.apk.part'));
    expect(partFile.existsSync(), isTrue);
    expect(partFile.lengthSync(), greaterThan(0));

    // Retry resumes from .part via Range
    await svc.checkAndDownloadManually();
    expect(ranges.length, 2);
    expect(ranges[1], startsWith('bytes='));
    expect(installer.installedApkPaths.length, 1);
    svc.dispose();
  });

  test('9. cleans up installed old APKs and superseded .part files when newer version arrives', () async {
    updatesDir.createSync(recursive: true);
    final oldInstalled = File(p.join(updatesDir.path, 'koda-v1.2.0-b120-arm64.apk'))
      ..writeAsBytesSync([1, 2, 3]);
    final currentInstalled = File(p.join(updatesDir.path, 'koda-v1.3.0-b130-arm64.apk'))
      ..writeAsBytesSync([1, 2, 3]);
    final stalePart = File(p.join(updatesDir.path, 'koda-v1.3.5-b135-arm64.apk.part'))
      ..writeAsBytesSync([4, 5, 6]);

    final apk140 = _makePayload(6 * 1024);
    final manifest = manifestMap(apkBytes: apk140, versionCode: 140, versionName: '1.4.0');
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk140);
    };

    final svc = createService(currentVersionCode: 130);
    await svc.runSilentCheckIfNeeded();

    expect(oldInstalled.existsSync(), isFalse);
    expect(currentInstalled.existsSync(), isFalse);
    expect(stalePart.existsSync(), isFalse);
    expect(File(p.join(updatesDir.path, 'koda-v1.4.0-b140-arm64.apk')).existsSync(), isTrue);
    svc.dispose();
  });

  test('10. unknown-sources permission required pauses install and auto-resumes on onAppResumed', () async {
    final apk = _makePayload(6 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    installer.canInstall = false;
    var permPromptCount = 0;
    final svc = createService();
    svc.onInstallPermissionRequired = (_) async {
      permPromptCount += 1;
      await installer.openInstallPermissionSettings();
      return true;
    };

    await svc.checkAndDownloadManually();
    expect(permPromptCount, 1);
    expect(installer.openPermissionSettingsCount, 1);
    expect(installer.installedApkPaths, isEmpty);

    // User grants permission in Android Settings and returns to Koda
    installer.canInstall = true;
    await svc.onAppResumed();
    expect(installer.installedApkPaths.length, 1);
    svc.dispose();
  });

  test('11. skipped version suppresses silent check but manual check still updates', () async {
    final apk = _makePayload(6 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    var prompted = 0;
    final svc = createService();
    svc.onSilentReadyToPrompt = (_, _) async => prompted += 1;
    svc.skipVersion(140);

    await svc.runSilentCheckIfNeeded(force: true);
    expect(prompted, 0);
    expect(svc.state.value.readyApkPath, isNull);

    await svc.checkAndDownloadManually();
    expect(installer.installedApkPaths.length, 1);
    svc.dispose();
  });

  test('12. insufficient disk space fails silently in silent mode and reports error in manual mode', () async {
    final apk = _makePayload(10 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    installer.freeDiskBytes = 1024; // Way below required margin
    final svc = createService();

    await svc.runSilentCheckIfNeeded();
    expect(svc.state.value.stage, isNot(AppUpdateStage.error));

    await svc.checkAndDownloadManually();
    expect(svc.state.value.stage, AppUpdateStage.error);
    expect(svc.state.value.errorKind, AppUpdateErrorKind.insufficientSpace);
    svc.dispose();
  });

  test('13. silent mode auto re-downloads from byte 0 on SHA-256 mismatch and prompts once valid', () async {
    final validApk = _makePayload(9 * 1024, seed: 5);
    final corruptApk = _makePayload(9 * 1024, seed: 77);
    final manifest = manifestMap(apkBytes: validApk);
    var attempts = 0;

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      attempts += 1;
      final body = attempts == 1 ? corruptApk : validApk;
      req.response.statusCode = 200;
      req.response.contentLength = body.length;
      req.response.add(body);
      await req.response.close();
    };

    final prompted = <int>[];
    final svc = createService();
    svc.onSilentReadyToPrompt = (m, _) async => prompted.add(m.versionCode);
    await svc.runSilentCheckIfNeeded();

    expect(attempts, 2);
    expect(prompted, [140]);
    expect(svc.state.value.stage, AppUpdateStage.readyToInstall);
    svc.dispose();
  });

  test('14. [Review #1] cancelDownload aborts immediately during retry backoff without starting another attempt', () async {
    final apk = _makePayload(8 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    var apkAttempts = 0;
    final firstAttemptFailed = Completer<void>();

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      apkAttempts += 1;
      req.response.statusCode = 500;
      await req.response.close();
      if (!firstAttemptFailed.isCompleted) firstAttemptFailed.complete();
    };

    final svc = AppUpdateService(
      db: db,
      updatesDir: updatesDir,
      installer: installer,
      getBuildInfo: () async => _buildInfo(130),
      getTransport: () => NetworkTransport.wifi,
      manifestUrl: '${baseUrl()}/latest.json',
      allowedHost: '127.0.0.1',
      allowedPathPrefix: '/koda-releases/',
      allowHttpForTesting: true,
      retryBackoffs: const [Duration(seconds: 10), Duration(seconds: 10)],
      shaMismatchBackoff: const Duration(seconds: 10),
    );

    final sw = Stopwatch()..start();
    final runFuture = svc.checkAndDownloadManually();
    await firstAttemptFailed.future;
    await Future<void>.delayed(const Duration(milliseconds: 30));
    await svc.cancelDownload();
    await runFuture;
    sw.stop();

    expect(sw.elapsedMilliseconds, lessThan(2000));
    expect(apkAttempts, 1);
    expect(svc.state.value.stage, AppUpdateStage.available);
    svc.dispose();
  });

  test('15. [Review #2 & #3] onAppResumed does not re-prompt or re-fetch after manual install or session defer', () async {
    final apk = _makePayload(8 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    var manifestFetches = 0;

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        manifestFetches += 1;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    var silentPrompts = 0;
    final svc = createService();
    svc.onSilentReadyToPrompt = (_, _) async => silentPrompts += 1;

    // User triggers manual install, then cancels Android system installer and returns to app
    await svc.checkAndDownloadManually();
    expect(installer.installedApkPaths.length, 1);
    expect(manifestFetches, 1);

    await svc.onAppResumed();
    expect(silentPrompts, 0);
    expect(manifestFetches, 1); // Throttled, did not re-fetch or re-hash!
    svc.dispose();
  });

  test('16. [Review #2] cancelling install permission guide clears pending install on future resume', () async {
    final apk = _makePayload(6 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    installer.canInstall = false;
    final svc = createService();
    svc.onInstallPermissionRequired = (_) async => false; // User tapped Cancel!

    await svc.checkAndDownloadManually();
    expect(installer.installedApkPaths, isEmpty);

    // Later user grants permission externally and returns to Koda -> should NOT auto-install
    installer.canInstall = true;
    await svc.onAppResumed();
    expect(installer.installedApkPaths, isEmpty);
    svc.dispose();
  });

  test('17. [Review #4] manual check during open silent confirmation dialog installs directly', () async {
    final apk = _makePayload(6 * 1024);
    final manifest = manifestMap(apkBytes: apk);
    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      await serveBytesWithRange(req, apk);
    };

    final dialogOpen = Completer<void>();
    final closeDialog = Completer<void>();
    final svc = createService();
    svc.onSilentReadyToPrompt = (_, _) async {
      dialogOpen.complete();
      await closeDialog.future;
    };

    final silentRun = svc.runSilentCheckIfNeeded();
    await dialogOpen.future;

    // While silent confirmation dialog is open, manual check should NOT be blocked by _activeDownloadFuture
    await svc.checkAndDownloadManually();
    expect(installer.installedApkPaths.length, 1);

    closeDialog.complete();
    await silentRun;
    svc.dispose();
  });

  test('18. [Review #5] oversized response body aborts immediately instead of writing unbounded bytes', () async {
    final apk = _makePayload(4 * 1024);
    final oversized = _makePayload(256 * 1024);
    final manifest = manifestMap(apkBytes: apk);

    handler = (req) async {
      if (req.uri.path.endsWith('/latest.json')) {
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode(manifest));
        await req.response.close();
        return;
      }
      req.response.statusCode = 200;
      req.response.add(oversized);
      await req.response.close();
    };

    final svc = createService();
    await svc.checkAndDownloadManually();
    expect(svc.state.value.stage, AppUpdateStage.error);
    final partFile = File(p.join(updatesDir.path, 'koda-v1.4.0-b140-arm64.apk.part'));
    expect(partFile.existsSync(), isFalse);
    svc.dispose();
  });

  test('19. changelog loads bundled snapshot offline, refreshes from OSS, and protects cache on malformed response', () async {
    final bundledJson = jsonEncode({
      'schemaVersion': 1,
      'entries': [
        {
          'version': '1.3.0',
          'date': '2026-12-31',
          'summary': '离线下载',
          'highlights': ['支持离线保存'],
        },
        {
          'version': '1.2.0',
          'date': '2026-12-29',
          'summary': '换肤系统',
          'highlights': ['17 套皮肤'],
        },
      ],
    });
    final remoteJson = jsonEncode({
      'schemaVersion': 1,
      'entries': [
        {
          'version': '1.4.0',
          'date': '2027-01-02',
          'summary': 'Koda 自动更新上线',
          'highlights': ['后台静默更新'],
        },
        {
          'version': '1.3.0',
          'date': '2026-12-31',
          'summary': '离线下载',
          'highlights': ['支持离线保存'],
        },
      ],
    });

    var serveMalformed = false;
    handler = (req) async {
      if (req.uri.path.endsWith('/changelog.json')) {
        req.response.statusCode = 200;
        req.response.headers.contentType = ContentType.json;
        req.response.write(serveMalformed ? '{bad json' : remoteJson);
        await req.response.close();
        return;
      }
      req.response.statusCode = 404;
      await req.response.close();
    };

    var currentTransport = NetworkTransport.offline;
    final svc = AppUpdateService(
      db: db,
      updatesDir: updatesDir,
      installer: installer,
      getBuildInfo: () async => _buildInfo(130),
      getTransport: () => currentTransport,
      manifestUrl:
          'http://127.0.0.1:${server.port}/koda-releases/android/latest.json',
      allowedHost: '127.0.0.1',
      allowedPathPrefix: '/koda-releases/',
      allowHttpForTesting: true,
      loadBundledChangelogRaw: () async => bundledJson,
    );

    // Offline: immediately returns bundled snapshot, remote returns null
    final initial = await svc.loadInitialChangelog();
    expect(initial.entries.map((e) => e.version).toList(), ['1.3.0', '1.2.0']);
    expect(await svc.refreshRemoteChangelog(), isNull);

    // Online: refreshes from OSS and persists to SQLite cache
    currentTransport = NetworkTransport.wifi;
    final refreshed = await svc.refreshRemoteChangelog();
    expect(refreshed, isNotNull);
    expect(refreshed!.entries.first.version, '1.4.0');

    // Subsequent initial load prefers newer cached version
    final afterCache = await svc.loadInitialChangelog();
    expect(afterCache.entries.first.version, '1.4.0');

    // Malformed remote payload fails silently without wiping valid cache
    serveMalformed = true;
    expect(await svc.refreshRemoteChangelog(), isNull);
    final stillCached = await svc.loadInitialChangelog();
    expect(stillCached.entries.first.version, '1.4.0');

    svc.dispose();
  });

  test('20. refreshRemoteChangelog refuses disallowed host/scheme', () async {
    final svc = AppUpdateService(
      db: db,
      updatesDir: updatesDir,
      installer: installer,
      getBuildInfo: () async => _buildInfo(130),
      getTransport: () => NetworkTransport.wifi,
      manifestUrl: 'https://evil.example.com/koda-releases/android/latest.json',
      loadBundledChangelogRaw: () async => null,
    );
    expect(svc.changelogUrl, isNull);
    expect(await svc.refreshRemoteChangelog(), isNull);
    svc.dispose();
  });

  test('21. [Review #3] refreshRemoteChangelog rejects HTTP redirect to disallowed path/host', () async {
    handler = (req) async {
      if (req.uri.path.endsWith('/koda-releases/android/changelog.json')) {
        req.response.statusCode = HttpStatus.found;
        req.response.headers.set(
          HttpHeaders.locationHeader,
          'http://127.0.0.1:${server.port}/evil/changelog.json',
        );
        await req.response.close();
        return;
      }
      if (req.uri.path == '/evil/changelog.json') {
        req.response.statusCode = 200;
        req.response.headers.contentType = ContentType.json;
        req.response.write(jsonEncode({
          'schemaVersion': 1,
          'entries': [
            {
              'version': '9.9.9',
              'date': '2027-01-02',
              'summary': 'poisoned redirect',
              'highlights': ['bad'],
            },
          ],
        }));
        await req.response.close();
        return;
      }
      req.response.statusCode = 404;
      await req.response.close();
    };

    final svc = AppUpdateService(
      db: db,
      updatesDir: updatesDir,
      installer: installer,
      getBuildInfo: () async => _buildInfo(130),
      getTransport: () => NetworkTransport.wifi,
      manifestUrl:
          'http://127.0.0.1:${server.port}/koda-releases/android/latest.json',
      allowedHost: '127.0.0.1',
      allowedPathPrefix: '/koda-releases/',
      allowHttpForTesting: true,
      loadBundledChangelogRaw: () async => null,
    );

    expect(await svc.refreshRemoteChangelog(), isNull);
    expect((await svc.loadInitialChangelog()).entries, isEmpty);
    svc.dispose();
  });
}
