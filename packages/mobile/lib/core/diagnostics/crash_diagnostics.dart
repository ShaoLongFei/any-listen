import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;

enum CrashReportType {
  dartError('dart_error', 'Dart 异常'),
  javaCrash('java_crash', 'Java 崩溃'),
  anrWatchdog('anr_watchdog', 'ANR 卡顿'),
  anrSystem('anr_system', 'ANR 死锁'),
  nativeCrash('native_crash', 'Native 崩溃'),
  systemKill('system_kill', '系统杀后台');

  const CrashReportType(this.wireKey, this.label);

  final String wireKey;
  final String label;

  static CrashReportType fromWireKey(String? key) {
    for (final v in values) {
      if (v.wireKey == key) return v;
    }
    return CrashReportType.dartError;
  }
}

int _safeInt(dynamic value) {
  if (value is num) return value.toInt();
  if (value is String) return int.tryParse(value) ?? 0;
  return 0;
}

class CrashBuildInfo {
  const CrashBuildInfo({
    required this.versionName,
    required this.versionCode,
    required this.buildType,
    required this.gitCommit,
    required this.buildTime,
    required this.device,
    required this.osVersion,
    required this.abi,
    required this.fingerprint,
  });

  final String versionName;
  final int versionCode;
  final String buildType;
  final String gitCommit;
  final String buildTime;
  final String device;
  final String osVersion;
  final String abi;
  final String fingerprint;

  String get shortVersionLabel {
    final commitPart =
        gitCommit.isNotEmpty && gitCommit != 'unknown' ? ' · $gitCommit' : '';
    return 'v$versionName+$versionCode$commitPart';
  }

  /// Formats ISO-8601 [buildTime] into local `YYYY-MM-DD HH:mm:ss` for display.
  String get formattedBuildTime {
    final raw = buildTime.trim();
    if (raw.isEmpty) return '';
    final dt = DateTime.tryParse(raw)?.toLocal();
    if (dt == null) return raw;
    String two(int n) => n.toString().padLeft(2, '0');
    return '${dt.year}-${two(dt.month)}-${two(dt.day)} '
        '${two(dt.hour)}:${two(dt.minute)}:${two(dt.second)}';
  }

  /// Single-line build fingerprint suitable for clipboard copying & issue reports.
  String get copyableSummary {
    final parts = <String>[
      'Any Listen $shortVersionLabel ($buildType)',
      if (formattedBuildTime.isNotEmpty) '编译时间 $formattedBuildTime',
      if (abi.isNotEmpty) abi,
    ];
    return parts.join(' · ');
  }

  static CrashBuildInfo fromEnvironment() {
    const versionName = String.fromEnvironment('APP_VERSION', defaultValue: '1.1.0');
    const buildCodeStr = String.fromEnvironment('APP_BUILD_CODE', defaultValue: '111');
    const gitCommit = String.fromEnvironment('GIT_COMMIT', defaultValue: 'unknown');
    const buildTime = String.fromEnvironment('BUILD_TIME', defaultValue: '');
    final buildType = kReleaseMode
        ? 'release'
        : (kProfileMode ? 'profile' : 'debug');
    return CrashBuildInfo(
      versionName: versionName,
      versionCode: int.tryParse(buildCodeStr) ?? 0,
      buildType: buildType,
      gitCommit: gitCommit,
      buildTime: buildTime,
      device: Platform.operatingSystem,
      osVersion: Platform.operatingSystemVersion,
      abi: '',
      fingerprint: '',
    );
  }

  static CrashBuildInfo fromMap(Map<dynamic, dynamic>? raw) {
    if (raw == null) return fromEnvironment();
    return CrashBuildInfo(
      versionName: raw['versionName']?.toString() ?? 'unknown',
      versionCode: _safeInt(raw['versionCode']),
      buildType: raw['buildType']?.toString() ?? 'unknown',
      gitCommit: raw['gitCommit']?.toString() ?? 'unknown',
      buildTime: raw['buildTime']?.toString() ?? '',
      device: raw['device']?.toString() ?? '',
      osVersion: raw['osVersion']?.toString() ?? '',
      abi: raw['abi']?.toString() ?? '',
      fingerprint: raw['fingerprint']?.toString() ?? '',
    );
  }

  Map<String, dynamic> toMap() => {
        'versionName': versionName,
        'versionCode': versionCode,
        'buildType': buildType,
        'gitCommit': gitCommit,
        'buildTime': buildTime,
        'device': device,
        'osVersion': osVersion,
        'abi': abi,
        'fingerprint': fingerprint,
      };
}

class CrashExitInfo {
  const CrashExitInfo({
    required this.pid,
    required this.reason,
    required this.reasonName,
    required this.subreason,
    required this.importance,
    required this.pssKb,
    required this.rssKb,
    this.description,
  });

  final int pid;
  final int reason;
  final String reasonName;
  final int subreason;
  final int importance;
  final int pssKb;
  final int rssKb;
  final String? description;

  static CrashExitInfo? fromMap(Map<dynamic, dynamic>? raw) {
    if (raw == null) return null;
    return CrashExitInfo(
      pid: _safeInt(raw['pid']),
      reason: _safeInt(raw['reason']),
      reasonName: raw['reasonName']?.toString() ?? 'UNKNOWN',
      subreason: _safeInt(raw['subreason']),
      importance: _safeInt(raw['importance']),
      pssKb: _safeInt(raw['pssKb']),
      rssKb: _safeInt(raw['rssKb']),
      description: raw['description']?.toString(),
    );
  }

  Map<String, dynamic> toMap() => {
        'pid': pid,
        'reason': reason,
        'reasonName': reasonName,
        'subreason': subreason,
        'importance': importance,
        'pssKb': pssKb,
        'rssKb': rssKb,
        if (description != null) 'description': description,
      };
}

class CrashReport {
  const CrashReport({
    required this.id,
    required this.type,
    required this.timestampMs,
    required this.title,
    required this.summary,
    required this.stackTrace,
    required this.breadcrumbs,
    required this.buildInfo,
    this.exitInfo,
  });

  final String id;
  final CrashReportType type;
  final int timestampMs;
  final String title;
  final String summary;
  final String stackTrace;
  final List<String> breadcrumbs;
  final CrashBuildInfo buildInfo;
  final CrashExitInfo? exitInfo;

  DateTime get timestamp => DateTime.fromMillisecondsSinceEpoch(timestampMs);

  static CrashReport fromMap(Map<dynamic, dynamic> raw) {
    final rawCrumbs = raw['breadcrumbs'];
    final crumbs = rawCrumbs is List
        ? rawCrumbs.map((e) => e.toString()).toList(growable: false)
        : const <String>[];
    return CrashReport(
      id: raw['id']?.toString() ?? '',
      type: CrashReportType.fromWireKey(raw['type']?.toString()),
      timestampMs: _safeInt(raw['timestampMs']),
      title: raw['title']?.toString() ?? '',
      summary: raw['summary']?.toString() ?? '',
      stackTrace: raw['stackTrace']?.toString() ?? '',
      breadcrumbs: crumbs,
      buildInfo: CrashBuildInfo.fromMap(
        raw['buildInfo'] is Map ? raw['buildInfo'] as Map : null,
      ),
      exitInfo: CrashExitInfo.fromMap(
        raw['exitInfo'] is Map ? raw['exitInfo'] as Map : null,
      ),
    );
  }

  Map<String, dynamic> toMap() => {
        'id': id,
        'type': type.wireKey,
        'timestampMs': timestampMs,
        'title': title,
        'summary': summary,
        'stackTrace': stackTrace,
        'breadcrumbs': breadcrumbs,
        'buildInfo': buildInfo.toMap(),
        if (exitInfo != null) 'exitInfo': exitInfo!.toMap(),
      };

  String toReadableText() {
    final buf = StringBuffer();
    buf.writeln('=== Any Listen Mobile Diagnostic Report ===');
    buf.writeln('ID: $id');
    buf.writeln('Type: ${type.label} (${type.wireKey})');
    buf.writeln('Time: ${timestamp.toIso8601String()}');
    buf.writeln('Title: $title');
    if (summary.isNotEmpty) {
      buf.writeln('Summary: $summary');
    }
    buf.writeln();
    buf.writeln('--- Build & Device ---');
    buf.writeln(
      'App Version: v${buildInfo.versionName}+${buildInfo.versionCode} (${buildInfo.buildType})',
    );
    buf.writeln('Git Commit: ${buildInfo.gitCommit}');
    if (buildInfo.buildTime.isNotEmpty) {
      buf.writeln('Build Time: ${buildInfo.buildTime}');
    }
    if (buildInfo.device.isNotEmpty) {
      buf.writeln('Device: ${buildInfo.device}');
    }
    if (buildInfo.osVersion.isNotEmpty) {
      buf.writeln('OS: ${buildInfo.osVersion}');
    }
    if (buildInfo.abi.isNotEmpty) {
      buf.writeln('ABI: ${buildInfo.abi}');
    }
    if (buildInfo.fingerprint.isNotEmpty) {
      buf.writeln('Fingerprint: ${buildInfo.fingerprint}');
    }

    final ex = exitInfo;
    if (ex != null) {
      buf.writeln();
      buf.writeln('--- Process Exit Info ---');
      buf.writeln('PID: ${ex.pid}');
      buf.writeln('Reason: ${ex.reasonName} (${ex.reason}, subreason=${ex.subreason})');
      buf.writeln('Importance: ${ex.importance}');
      buf.writeln('Memory: PSS=${(ex.pssKb / 1024).toStringAsFixed(1)}MB, RSS=${(ex.rssKb / 1024).toStringAsFixed(1)}MB');
      if (ex.description != null && ex.description!.isNotEmpty) {
        buf.writeln('Description: ${ex.description}');
      }
    }

    if (breadcrumbs.isNotEmpty) {
      buf.writeln();
      buf.writeln('--- Recent Breadcrumbs (${breadcrumbs.length}) ---');
      for (final b in breadcrumbs) {
        buf.writeln('  $b');
      }
    }

    if (stackTrace.isNotEmpty) {
      buf.writeln();
      buf.writeln('--- Stack Trace / Dump ---');
      buf.writeln(stackTrace);
    }

    return buf.toString();
  }
}

class CrashReportFileStore {
  CrashReportFileStore(this.dir, {this.maxReports = 30});

  final Directory dir;
  final int maxReports;

  Future<void> writeReport(CrashReport report) async {
    if (!dir.existsSync()) {
      dir.createSync(recursive: true);
    }
    final safeId = report.id.replaceAll(RegExp(r'[^a-zA-Z0-9_\-]'), '_');
    final fileName = '${report.timestampMs}_$safeId.json';
    final file = File(p.join(dir.path, fileName));
    file.writeAsStringSync(jsonEncode(report.toMap()), flush: true);
    _pruneOld();
  }

  Future<List<CrashReport>> listReports() async {
    if (!dir.existsSync()) return const [];
    final out = <CrashReport>[];
    for (final entity in dir.listSync()) {
      if (entity is! File || !entity.path.endsWith('.json')) continue;
      try {
        final decoded = jsonDecode(entity.readAsStringSync());
        if (decoded is Map) {
          out.add(CrashReport.fromMap(decoded));
        }
      } catch (_) {
        // Skip corrupt report files so valid reports remain readable
      }
    }
    out.sort((a, b) => b.timestampMs.compareTo(a.timestampMs));
    return out;
  }

  Future<void> deleteReport(String id) async {
    if (!dir.existsSync()) return;
    for (final entity in dir.listSync()) {
      if (entity is! File || !entity.path.endsWith('.json')) continue;
      try {
        final decoded = jsonDecode(entity.readAsStringSync());
        if (decoded is Map && decoded['id']?.toString() == id) {
          entity.deleteSync();
        }
      } catch (_) {}
    }
  }

  Future<void> clear() async {
    if (!dir.existsSync()) return;
    for (final entity in dir.listSync()) {
      if (entity is File && entity.path.endsWith('.json')) {
        try {
          entity.deleteSync();
        } catch (_) {}
      }
    }
  }

  Future<String> exportToDirectory(Directory outDir, {CrashReport? single}) async {
    if (!outDir.existsSync()) {
      outDir.createSync(recursive: true);
    }
    final ts = DateTime.now().toIso8601String().replaceAll(':', '-').split('.').first;
    final String content;
    final String fileName;
    if (single != null) {
      fileName = 'anylisten-${single.type.wireKey}-$ts.txt';
      content = single.toReadableText();
    } else {
      final all = await listReports();
      fileName = 'anylisten-diagnostics-all-$ts.txt';
      content = all.isEmpty
          ? 'No diagnostic reports recorded.\n'
          : all.map((r) => r.toReadableText()).join('\n${'=' * 60}\n\n');
    }
    final outFile = File(p.join(outDir.path, fileName));
    outFile.writeAsStringSync(content, flush: true);
    return outFile.path;
  }

  void _pruneOld() {
    if (!dir.existsSync()) return;
    final files = <(int ts, File file)>[];
    for (final entity in dir.listSync()) {
      if (entity is! File || !entity.path.endsWith('.json')) continue;
      final base = p.basename(entity.path);
      final tsPrefix = int.tryParse(base.split('_').first) ?? 0;
      files.add((tsPrefix, entity));
    }
    if (files.length <= maxReports) return;
    files.sort((a, b) => b.$1.compareTo(a.$1));
    for (final entry in files.skip(maxReports)) {
      try {
        entry.$2.deleteSync();
      } catch (_) {}
    }
  }
}

class CrashDiagnosticsService {
  CrashDiagnosticsService({
    CrashReportFileStore? fallbackStore,
    MethodChannel? channelOverride,
    bool? useNativeChannel,
  })  : _channel = channelOverride ?? channel,
        _useNative = useNativeChannel ?? Platform.isAndroid {
    _fallbackStore = fallbackStore;
  }

  static const MethodChannel channel = MethodChannel('com.anylisten.android/diagnostics');
  static const int maxBreadcrumbs = 50;
  static const int maxTraceBytes = 256 * 1024;

  static final CrashDiagnosticsService instance = CrashDiagnosticsService();

  final MethodChannel _channel;
  final bool _useNative;
  CrashReportFileStore? _fallbackStore;
  final Queue<String> _breadcrumbs = Queue<String>();
  final Random _rng = Random();
  CrashBuildInfo? _cachedBuildInfo;
  bool _handlersInstalled = false;
  bool _recordingError = false;

  void attachFallbackDirectory(Directory dir) {
    _fallbackStore ??= CrashReportFileStore(dir);
  }

  Future<CrashBuildInfo> getBuildInfo() async {
    final cached = _cachedBuildInfo;
    if (cached != null) return cached;
    if (_useNative) {
      try {
        final raw = await _channel.invokeMapMethod<dynamic, dynamic>('getBuildInfo');
        if (raw != null && raw.isNotEmpty) {
          _cachedBuildInfo = CrashBuildInfo.fromMap(raw);
          return _cachedBuildInfo!;
        }
      } catch (_) {}
    }
    _cachedBuildInfo = CrashBuildInfo.fromEnvironment();
    return _cachedBuildInfo!;
  }

  void recordBreadcrumb(String category, String message) {
    try {
      final now = DateTime.now();
      final ts =
          '${now.hour.toString().padLeft(2, '0')}:${now.minute.toString().padLeft(2, '0')}:${now.second.toString().padLeft(2, '0')}';
      final cleaned = message.length > 240 ? '${message.substring(0, 240)}…' : message;
      final line = '$ts [$category] $cleaned';
      _breadcrumbs.addLast(line);
      while (_breadcrumbs.length > maxBreadcrumbs) {
        _breadcrumbs.removeFirst();
      }
      if (_useNative) {
        unawaited(
          _channel
              .invokeMethod<void>('recordBreadcrumb', {
                'category': category,
                'message': cleaned,
              })
              .catchError((_) {}),
        );
      }
    } catch (_) {}
  }

  Future<void> recordDartError(
    Object error,
    StackTrace? stack, {
    String? context,
    bool fatal = false,
  }) async {
    if (_recordingError) return;
    _recordingError = true;
    try {
      final title = _buildErrorTitle(error, context);
      final summary = error.toString();
      final trace = _truncateTrace(stack?.toString() ?? StackTrace.current.toString());

      if (_useNative) {
        try {
          await _channel.invokeMethod<void>('recordDartError', {
            'title': title,
            'summary': summary,
            'stackTrace': trace,
            'fatal': fatal,
          });
          return;
        } catch (_) {
          // Fall back to Dart file store if platform channel is unavailable
        }
      }

      final store = _fallbackStore;
      if (store != null) {
        final info = await getBuildInfo();
        final nowMs = DateTime.now().millisecondsSinceEpoch;
        final suffix = _rng.nextInt(0xffff).toRadixString(16).padLeft(4, '0');
        final report = CrashReport(
          id: '${nowMs}_dart_$suffix',
          type: CrashReportType.dartError,
          timestampMs: nowMs,
          title: title,
          summary: summary,
          stackTrace: trace,
          breadcrumbs: List<String>.unmodifiable(_breadcrumbs),
          buildInfo: info,
        );
        await store.writeReport(report);
      }
    } catch (_) {
      // Diagnostics must never throw back into app code
    } finally {
      _recordingError = false;
    }
  }

  Future<List<CrashReport>> listReports({bool includeStackTrace = true}) async {
    if (_useNative) {
      try {
        final rawList = await _channel.invokeListMethod<dynamic>(
          'listReports',
          {'includeStackTrace': includeStackTrace},
        );
        if (rawList != null) {
          final parsed = <CrashReport>[];
          for (final item in rawList) {
            if (item is! Map) continue;
            try {
              parsed.add(CrashReport.fromMap(item));
            } catch (_) {
              // Skip individual malformed rows without hiding valid reports
            }
          }
          parsed.sort((a, b) => b.timestampMs.compareTo(a.timestampMs));
          return parsed;
        }
      } catch (_) {}
    }
    final store = _fallbackStore;
    if (store == null) return const [];
    try {
      final list = await store.listReports();
      if (includeStackTrace) return list;
      return list
          .map(
            (r) => CrashReport(
              id: r.id,
              type: r.type,
              timestampMs: r.timestampMs,
              title: r.title,
              summary: r.summary,
              stackTrace: '',
              breadcrumbs: const [],
              buildInfo: r.buildInfo,
              exitInfo: r.exitInfo,
            ),
          )
          .toList(growable: false);
    } catch (_) {
      return const [];
    }
  }

  Future<CrashReport?> getReportDetail(String id) async {
    if (_useNative) {
      try {
        final raw = await _channel.invokeMapMethod<dynamic, dynamic>(
          'getReportDetail',
          {'id': id},
        );
        if (raw != null && raw.isNotEmpty) {
          return CrashReport.fromMap(raw);
        }
      } catch (_) {}
    }
    final store = _fallbackStore;
    if (store == null) return null;
    try {
      final list = await store.listReports();
      for (final r in list) {
        if (r.id == id) return r;
      }
    } catch (_) {}
    return null;
  }

  Future<void> deleteReport(String id) async {
    if (_useNative) {
      try {
        await _channel.invokeMethod<void>('deleteReport', {'id': id});
        return;
      } catch (_) {}
    }
    try {
      await _fallbackStore?.deleteReport(id);
    } catch (_) {}
  }

  Future<void> clearReports() async {
    if (_useNative) {
      try {
        await _channel.invokeMethod<void>('clearReports');
        return;
      } catch (_) {}
    }
    try {
      await _fallbackStore?.clear();
    } catch (_) {}
  }

  Future<String> exportReport(CrashReport report) async {
    if (_useNative) {
      final path = await _channel.invokeMethod<String>('exportReport', {'id': report.id});
      if (path != null && path.isNotEmpty) return path;
    }
    final store = _fallbackStore;
    if (store == null) {
      throw StateError('No diagnostic store configured for export');
    }
    return store.exportToDirectory(Directory(p.join(store.dir.path, 'exports')), single: report);
  }

  Future<String> exportAllReports() async {
    if (_useNative) {
      final path = await _channel.invokeMethod<String>('exportAllReports');
      if (path != null && path.isNotEmpty) return path;
    }
    final store = _fallbackStore;
    if (store == null) {
      throw StateError('No diagnostic store configured for export');
    }
    return store.exportToDirectory(Directory(p.join(store.dir.path, 'exports')));
  }

  void installGlobalErrorHandlers() {
    if (_handlersInstalled) return;
    _handlersInstalled = true;

    final prevFlutterOnError = FlutterError.onError;
    FlutterError.onError = (FlutterErrorDetails details) {
      unawaited(
        recordDartError(
          details.exception,
          details.stack,
          context: details.context?.toDescription() ?? 'FlutterError',
          fatal: !details.silent,
        ),
      );
      prevFlutterOnError?.call(details);
    };

    final prevPlatformOnError = PlatformDispatcher.instance.onError;
    PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
      unawaited(
        recordDartError(
          error,
          stack,
          context: 'PlatformDispatcher',
          fatal: true,
        ),
      );
      if (prevPlatformOnError != null) {
        return prevPlatformOnError(error, stack);
      }
      return true;
    };
  }

  static String _buildErrorTitle(Object error, String? context) {
    final typeName = error.runtimeType.toString();
    final ctx = (context != null && context.isNotEmpty) ? '[$context] ' : '';
    final raw = '$ctx$typeName: ${error.toString().split('\n').first}';
    return raw.length > 160 ? '${raw.substring(0, 160)}…' : raw;
  }

  static String _truncateTrace(String trace) {
    final bytes = utf8.encode(trace);
    if (bytes.length <= maxTraceBytes) return trace;
    final clipped = utf8.decode(bytes.sublist(0, maxTraceBytes), allowMalformed: true);
    return '$clipped\n... [truncated]';
  }
}
