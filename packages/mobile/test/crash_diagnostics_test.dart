import 'dart:io';

import 'package:any_listen_mobile/core/diagnostics/crash_diagnostics.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('CrashReport serialization & formatting', () {
    test('round-trips buildInfo, exitInfo, breadcrumbs, and formats readable text', () {
      const buildInfo = CrashBuildInfo(
        versionName: '1.1.0',
        versionCode: 111,
        buildType: 'release',
        gitCommit: '725c205',
        buildTime: '2026-12-29T03:05:00Z',
        device: 'Xiaomi 2410DPN6CC (haotian)',
        osVersion: 'Android 17 (API 37)',
        abi: 'arm64-v8a',
        fingerprint: 'Xiaomi/haotian/haotian:17/CP2A/release-keys',
      );
      const exitInfo = CrashExitInfo(
        pid: 9228,
        reason: 6,
        reasonName: 'ANR',
        subreason: 0,
        importance: 100,
        pssKb: 221500,
        rssKb: 349036,
        description: 'Input dispatching timed out',
      );
      final report = CrashReport(
        id: '1798511200000_anr_system_abcd',
        type: CrashReportType.anrSystem,
        timestampMs: 1798511200000,
        title: 'ANR: Input dispatching timed out',
        summary: 'MainActivity is not responding',
        stackTrace: 'at com.anylisten.any_listen_mobile.JamesDspNative.nativeSetSampleRate(Native)',
        breadcrumbs: const ['10:27:48 [player] play wy_123 (128k)', '10:27:49 [dsp] sampleRate 48000->44100'],
        buildInfo: buildInfo,
        exitInfo: exitInfo,
      );

      final map = report.toMap();
      final decoded = CrashReport.fromMap(map);

      expect(decoded.id, report.id);
      expect(decoded.type, CrashReportType.anrSystem);
      expect(decoded.buildInfo.versionName, '1.1.0');
      expect(decoded.buildInfo.versionCode, 111);
      expect(decoded.buildInfo.gitCommit, '725c205');
      expect(decoded.buildInfo.shortVersionLabel, 'v1.1.0+111 · 725c205');
      expect(decoded.exitInfo, isNotNull);
      expect(decoded.exitInfo!.pid, 9228);
      expect(decoded.exitInfo!.reasonName, 'ANR');
      expect(decoded.breadcrumbs.length, 2);

      final text = decoded.toReadableText();
      expect(text, contains('v1.1.0+111'));
      expect(text, contains('725c205'));
      expect(text, contains('2026-12-29T03:05:00Z'));
      expect(text, contains('Xiaomi 2410DPN6CC (haotian)'));
      expect(text, contains('PID: 9228'));
      expect(text, contains('sampleRate 48000->44100'));
      expect(text, contains('nativeSetSampleRate'));
    });
  });

  group('CrashReportFileStore', () {
    late Directory tmpDir;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('any_listen_crash_store_');
    });

    tearDown(() {
      if (tmpDir.existsSync()) tmpDir.deleteSync(recursive: true);
    });

    test('prunes oldest reports beyond maxReports, sorts newest-first, and skips corrupt JSON', () async {
      final store = CrashReportFileStore(tmpDir, maxReports: 3);

      for (var i = 1; i <= 5; i++) {
        await store.writeReport(
          CrashReport(
            id: 'r_$i',
            type: CrashReportType.dartError,
            timestampMs: 1000 * i,
            title: 'Error #$i',
            summary: 'summary $i',
            stackTrace: 'stack $i',
            breadcrumbs: const [],
            buildInfo: CrashBuildInfo.fromEnvironment(),
          ),
        );
      }

      // Inject a corrupted JSON file to ensure listing never crashes
      File('${tmpDir.path}/9999_corrupt.json').writeAsStringSync('{not-valid-json');

      final reports = await store.listReports();
      expect(reports.map((r) => r.id).toList(), ['r_5', 'r_4', 'r_3']);

      final exportDir = Directory('${tmpDir.path}/exports');
      final exportedPath = await store.exportToDirectory(exportDir, single: reports.first);
      expect(File(exportedPath).existsSync(), isTrue);
      expect(File(exportedPath).readAsStringSync(), contains('Error #5'));

      await store.deleteReport('r_4');
      expect((await store.listReports()).map((r) => r.id).toList(), ['r_5', 'r_3']);

      await store.clear();
      expect(await store.listReports(), isEmpty);
    });
  });

  group('CrashDiagnosticsService', () {
    late Directory tmpDir;

    setUp(() {
      tmpDir = Directory.systemTemp.createTempSync('any_listen_crash_svc_');
    });

    tearDown(() {
      if (tmpDir.existsSync()) tmpDir.deleteSync(recursive: true);
    });

    test('caps breadcrumbs at 50, truncates oversized traces at 256KB, and attaches buildInfo', () async {
      final store = CrashReportFileStore(tmpDir);
      final svc = CrashDiagnosticsService(
        fallbackStore: store,
        useNativeChannel: false,
      );

      for (var i = 0; i < 65; i++) {
        svc.recordBreadcrumb('player', 'event #$i');
      }

      final hugeStack = StackTrace.fromString('X' * (300 * 1024));
      await svc.recordDartError(
        StateError('boom in playback'),
        hugeStack,
        context: 'unit-test',
        fatal: true,
      );

      final reports = await svc.listReports();
      expect(reports.length, 1);
      final r = reports.first;
      expect(r.type, CrashReportType.dartError);
      expect(r.title, contains('StateError'));
      expect(r.breadcrumbs.length, 50);
      expect(r.breadcrumbs.first, contains('event #15'));
      expect(r.breadcrumbs.last, contains('event #64'));
      expect(r.stackTrace.length, lessThanOrEqualTo(CrashDiagnosticsService.maxTraceBytes + 64));
      expect(r.stackTrace, contains('[truncated]'));
    });

    test('guards against re-entrant error reporting without throwing', () async {
      final throwingDir = Directory('${tmpDir.path}/file_not_dir');
      File(throwingDir.path).writeAsStringSync('blocker');
      final svc = CrashDiagnosticsService(
        fallbackStore: CrashReportFileStore(throwingDir),
        useNativeChannel: false,
      );

      // Should swallow I/O failure safely instead of throwing recursively
      await svc.recordDartError(Exception('disk blocked'), StackTrace.current);
      expect(await svc.listReports(), isEmpty);
    });
  });
}
