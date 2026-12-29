import 'dart:async';
import 'dart:io';

import 'package:any_listen_mobile/app/app_providers.dart';
import 'package:any_listen_mobile/core/cache/audio_cache_proxy.dart';
import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/errors/friendly_error.dart';
import 'package:any_listen_mobile/core/player/any_listen_audio_handler.dart';
import 'package:any_listen_mobile/core/player/track_resolver.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/wy_graph_client.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:any_listen_mobile/features/widgets/collection_detail_page.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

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
  test('FriendlyError translates Dart, Dio, QuickJS, and player errors without leaking raw code', () {
    final req = RequestOptions(path: 'https://music.163.com/api/test');

    expect(
      FriendlyError.message(TimeoutException('Future not completed', const Duration(seconds: 20))),
      '请求超时，请检查网络后重试',
    );
    expect(
      FriendlyError.message(const SocketException('Failed host lookup: music.163.com')),
      '网络连接异常，请检查网络后重试',
    );
    expect(
      FriendlyError.message(const HandshakeException('CERTIFICATE_VERIFY_FAILED')),
      '网络安全连接失败，请检查网络环境',
    );
    expect(
      FriendlyError.message(DioException.connectionTimeout(timeout: const Duration(seconds: 10), requestOptions: req)),
      '请求超时，请检查网络后重试',
    );
    expect(
      FriendlyError.message(DioException.connectionError(requestOptions: req, reason: 'No route to host')),
      '网络连接异常，请检查网络后重试',
    );
    expect(
      FriendlyError.message(
        DioException.badResponse(
          statusCode: 429,
          requestOptions: req,
          response: Response(requestOptions: req, statusCode: 429),
        ),
      ),
      '请求过于频繁，请稍后再试',
    );
    expect(
      FriendlyError.message(
        DioException.badResponse(
          statusCode: 503,
          requestOptions: req,
          response: Response(requestOptions: req, statusCode: 503),
        ),
      ),
      '当前平台服务繁忙，请稍后重试',
    );
    expect(
      FriendlyError.message(const FileSystemException('Permission denied', '/storage/emulated/0/Download/a.txt')),
      '文件读写失败，请检查存储权限或剩余空间',
    );

    // QuickJS / TrackResolver / ExoPlayer raw string errors
    expect(
      FriendlyError.message(Exception('TypeError: Cannot read properties of undefined (reading "list")'), fallback: '歌单加载失败，请稍后重试'),
      '歌单加载失败，请稍后重试',
    );
    expect(
      FriendlyError.message(StateError('CatalogEngine has been disposed'), fallback: '搜索失败，请稍后重试'),
      '搜索失败，请稍后重试',
    );
    expect(
      FriendlyError.message(Exception('HTTP 502 Bad Gateway')),
      '当前平台服务繁忙，请稍后重试',
    );
    expect(
      FriendlyError.message(Exception('Audio stream open timed out')),
      '请求超时，请检查网络后重试',
    );
    expect(
      FriendlyError.message(Exception('No eligible audio source candidates')),
      '该歌曲暂时无法播放，请换一首或稍后重试',
    );
    expect(
      FriendlyError.message('ExoPlaybackException: Source error (java.io.IOException)'),
      '音频加载失败，请检查网络后重试',
    );
    expect(
      FriendlyError.message(Exception('该曲目暂无可用音源 (七里香)')),
      '该歌曲暂无可用音源',
    );

    // Already-clean Chinese user message passes through untouched
    expect(
      FriendlyError.message('网络连接异常，请检查网络后重试'),
      '网络连接异常，请检查网络后重试',
    );
  });

  test('FriendlyError.report logs raw error to MobileDatabase while returning sanitized message', () {
    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);

    final msg = FriendlyError.report(
      const SocketException('Failed host lookup: y.qq.com'),
      scope: 'discover',
      db: db,
      fallback: '发现页加载失败，请稍后重试',
    );

    expect(msg, '网络连接异常，请检查网络后重试');
    final logs = db.getRecentLogs(limit: 10);
    expect(logs, isNotEmpty);
    expect(logs.first['level'], 'error');
    expect(logs.first['message'].toString(), contains('[discover]'));
    expect(logs.first['message'].toString(), contains('Failed host lookup: y.qq.com'));
  });

  test('no mobile UI files echo raw exception interpolation directly to users', () {
    final forbiddenPatterns = <RegExp>[
      RegExp(r'加载失败：\$_error'),
      RegExp(r'搜索失败：\$_error'),
      RegExp(r'导出失败：\$e\b'),
      RegExp(r'启动漫游失败：\$e\b'),
      RegExp(r'引擎初始化失败：\$_error'),
      RegExp(r'解析失败：\$\{snap\.resolveStatus\.error\}'),
    ];
    final targets = <File>[
      File('lib/main.dart'),
      ...Directory('lib/features')
          .listSync(recursive: true)
          .whereType<File>()
          .where((f) => f.path.endsWith('.dart')),
      File('lib/core/roam/roam_controller.dart'),
    ];

    final violations = <String>[];
    for (final file in targets) {
      final content = file.readAsStringSync();
      for (final re in forbiddenPatterns) {
        if (re.hasMatch(content)) {
          violations.add('${file.path} matched ${re.pattern}');
        }
      }
    }
    expect(violations, isEmpty, reason: 'Raw error interpolation found: ${violations.join('; ')}');
  });

  testWidgets('CollectionDetailPage displays friendly error on network/JS failure and logs raw error',
      (tester) async {
    final tmpDir = Directory.systemTemp.createTempSync('any_listen_friendly_err_');
    addTearDown(() => tmpDir.deleteSync(recursive: true));

    final db = MobileDatabase.open(':memory:');
    addTearDown(db.close);
    final services = _createTestServices(db, tmpDir);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: CollectionDetailPage(
            title: '测试歌单',
            loader: () async => throw const SocketException('Failed host lookup: music.163.com'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('网络连接异常，请检查网络后重试'), findsOneWidget);
    expect(find.textContaining('SocketException'), findsNothing);
    expect(find.textContaining('Failed host lookup'), findsNothing);
    expect(find.text('重试'), findsOneWidget);

    final logs = db.getRecentLogs(limit: 10);
    expect(logs.any((l) => l['message'].toString().contains('Failed host lookup: music.163.com')), isTrue);

    // Also verify raw JS TypeError falls back cleanly
    await tester.pumpWidget(
      ProviderScope(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
        child: MaterialApp(
          theme: JournalTheme.light(),
          home: CollectionDetailPage(
            key: const ValueKey('js_error_page'),
            title: '测试歌单2',
            loader: () async => throw Exception('TypeError: Cannot read properties of null'),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('内容加载失败，请稍后重试'), findsOneWidget);
    expect(find.textContaining('TypeError'), findsNothing);
    expect(find.textContaining('Exception'), findsNothing);
  });
}
