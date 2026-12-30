import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:dio/dio.dart';
import 'package:qjs/qjs.dart';

import '../js_runtime/host_crypto.dart';
import '../js_runtime/host_http.dart';
import '../js_runtime/js_codec.dart';
import '../models/music_models.dart';

class LxScriptInfo {
  const LxScriptInfo({
    required this.id,
    required this.name,
    required this.fileName,
    this.version = '1.0.0',
    this.author = '',
    this.description = '',
    this.homepage = '',
  });

  final String id;
  final String name;
  final String fileName;
  final String version;
  final String author;
  final String description;
  final String homepage;

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'fileName': fileName,
        'fileDesc': description,
        'version': version,
        'author': author,
        'description': description,
        'homepage': homepage,
        'allowShowUpdateAlert': false,
      };
}

typedef SourceLogCallback = void Function(String level, String message);

/// Isolated QuickJS sandbox for a single LX audio source script.
/// Mirrors `packages/shared/app/modules/sources/sandbox.ts` with `message2call` wire protocol,
/// timer quota (1000), and execution timeout.
class LxSourceSandbox {
  LxSourceSandbox({
    required this.info,
    required String preloadCode,
    required String scriptCode,
    HostHttp? http,
    SourceLogCallback? onLog,
  })  : _preloadCode = preloadCode,
        _scriptCode = scriptCode,
        _http = http ?? HostHttp(),
        _onLog = onLog;

  static const int maxTimersPerSandbox = 1000;
  static const Duration vmExecTimeout = Duration(seconds: 10);

  static const int _callRequest = 0;
  static const int _callResponse = 1;
  static const int _callCallbackRequest = 2;
  static const int _callCallbackResponse = 3;

  static const String _hostBootstrapCode = r'''
(() => {
  const hostObj = globalThis.hostObj;
  delete globalThis.hostObj;
  globalThis.postMessage = (message) => {
    hostObj.onmessage(JSON.stringify(message));
  };

  const timeouts = new Map();
  let handleMessage;

  const contextObj = {
    onmessage: (message) => {
      message = JSON.parse(message);
      if (handleMessage) {
        try {
          handleMessage(message);
        } catch {}
      }
    },
    tiggerTimeout: (id, type) => {
      const timeout = timeouts.get(id);
      if (timeout) {
        if (type == 'timeout') timeouts.delete(id);
        try {
          timeout();
        } catch {}
      }
    },
  };
  globalThis.contextObj = contextObj;
  globalThis.onmessage = (listener) => {
    if (typeof listener !== 'function') {
      throw new TypeError('onmessage listener must be a function');
    }
    handleMessage = listener;
    return () => {
      if (handleMessage === listener) handleMessage = undefined;
    };
  };

  globalThis.setTimeout = (func, delay = 0) => {
    if (typeof func !== 'function') throw new TypeError('setTimeout callback must be a function');
    if (typeof delay !== 'number') delay = Number(delay) || 0;
    const id = Math.random().toString(36).slice(2) + '_' + Date.now();
    timeouts.set(id, func);
    hostObj.runTimeout(id, 'timeout', delay);
    return id;
  };
  globalThis.setInterval = (func, delay = 0) => {
    if (typeof func !== 'function') throw new TypeError('setInterval callback must be a function');
    if (typeof delay !== 'number') delay = Number(delay) || 0;
    const id = Math.random().toString(36).slice(2) + '_' + Date.now();
    timeouts.set(id, func);
    hostObj.runTimeout(id, 'interval', delay);
    return id;
  };
  globalThis.clearTimeout = (id) => {
    if (typeof id !== 'string' || !timeouts.has(id)) return;
    timeouts.delete(id);
    hostObj.clearTimeout(id);
  };
  globalThis.clearInterval = globalThis.clearTimeout;
})();
''';

  static const String _lxSafetyWrapperCode = r'''
(() => {
  try {
    if (!globalThis.lx) return;
    if (typeof globalThis.lx.on === 'function' && !Object.isFrozen(globalThis.lx)) {
      const origOn = globalThis.lx.on.bind(globalThis.lx);
      globalThis.lx.on = (eventName, handler) => {
        if (eventName == null) return Promise.resolve();
        return Promise.resolve().then(() => origOn(eventName, handler)).catch(() => {});
      };
    }
  } catch {}
})();
''';

  final LxScriptInfo info;
  final String _preloadCode;
  final String _scriptCode;
  final HostHttp _http;
  final SourceLogCallback? _onLog;

  JSRuntime? _rt;
  JSObject? _contextObj;
  bool _destroyed = false;
  Map<String, List<String>>? _sources;
  final Completer<Map<String, List<String>>?> _initCompleter = Completer();
  final Map<String, Timer> _timers = {};
  final Map<String, Completer<dynamic>> _pendingCalls = {};
  final Random _rng = Random();

  Map<String, List<String>>? get sources => _sources;
  bool get isDestroyed => _destroyed;

  Future<Map<String, List<String>>?> init({
    Duration initTimeout = const Duration(seconds: 5),
  }) async {
    if (_destroyed) return null;

    final rt = JSRuntime.create(
      const JSRuntimeConfig(
        enableEval: false,
        es6Proxy: true,
        microtaskQueue: false,
        memoryLimit: 32 * 1024 * 1024,
        maxStackSize: 512 * 1024,
      ),
    );
    _rt = rt;
    JsCodec.installHelpers(rt);

    final hostObj = JSObject.create(rt);
    hostObj['onmessage'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        if (_destroyed || args.isEmpty || !args[0].isString) {
          return JSValue.undefined(rt);
        }
        _handleIncomingFromJs(args[0].asDartString);
        return JSValue.undefined(rt);
      },
      name: 'onmessage',
      length: 1,
    ).asValue;

    hostObj['runTimeout'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        if (_destroyed || args.length < 3) return JSValue.undefined(rt);
        final timerId = args[0].isString ? args[0].asDartString : '';
        final type = args[1].isString ? args[1].asDartString : 'timeout';
        final rawDelay = args[2].isNumber ? args[2].asNumber : 0.0;
        var delayMs = rawDelay.isFinite ? rawDelay.toInt() : 0;
        if (delayMs < 0) delayMs = 0;
        if (delayMs > 0x7fffffff) delayMs = 0x7fffffff;
        if (_timers.length >= maxTimersPerSandbox) {
          throw JSException(
            JSError.create(rt, 'Maximum number of timers ($maxTimersPerSandbox) reached'),
          );
        }
        _timers[timerId]?.cancel();
        if (type == 'timeout') {
          _timers[timerId] = Timer(Duration(milliseconds: delayMs), () {
            _timers.remove(timerId);
            _triggerJsTimer(timerId, 'timeout');
          });
        } else {
          _timers[timerId] = Timer.periodic(
            Duration(milliseconds: delayMs < 10 ? 10 : delayMs),
            (_) => _triggerJsTimer(timerId, 'interval'),
          );
        }
        return JSValue.undefined(rt);
      },
      name: 'runTimeout',
      length: 3,
    ).asValue;

    hostObj['clearTimeout'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        if (args.isNotEmpty && args[0].isString) {
          final id = args[0].asDartString;
          _timers.remove(id)?.cancel();
        }
        return JSValue.undefined(rt);
      },
      name: 'clearTimeout',
      length: 1,
    ).asValue;

    rt.global['hostObj'] = hostObj.asValue;

    rt.setDeadline(vmExecTimeout);
    try {
      rt.evaluateJavascript(_hostBootstrapCode, sourceUrl: 'host_bootstrap.js');
      _contextObj = rt.global['contextObj'].asObject.retain();
      rt.evaluateJavascript('delete globalThis.contextObj', sourceUrl: 'cleanup.js');
      rt.evaluateJavascript(_preloadCode, sourceUrl: 'isolate-preload.js');
    } finally {
      rt.clearDeadline();
    }

    await _callRemote(['setEnabledSourceLogout'], [false]);
    await _callRemote(['setupEnv'], [info.toJson(), _scriptCode]);

    rt.setDeadline(vmExecTimeout);
    try {
      rt.evaluateJavascript(_lxSafetyWrapperCode, sourceUrl: 'lx_safety.js');
      rt.evaluateJavascript(_scriptCode, sourceUrl: 'lx-source-${info.id}.js');
    } catch (e) {
      _onLog?.call('warn', '[sources:${info.id}] script eval warning: $e');
    } finally {
      rt.clearDeadline();
    }

    return _initCompleter.future.timeout(
      initTimeout,
      onTimeout: () => _sources,
    );
  }

  Future<String> getMusicUrl(
    MusicTrack track,
    String quality, {
    Duration timeout = const Duration(seconds: 12),
  }) async {
    if (_destroyed) {
      throw StateError('Script sandbox destroyed: ${info.id}');
    }
    final result = await _callRemote(
      ['getMusicUrl'],
      [track.toLxMusicInfo(), quality],
      timeout: timeout,
    );
    final url = result?.toString().trim() ?? '';
    if (url.isEmpty || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      throw Exception('Invalid URL returned by ${info.id}: $url');
    }
    return url;
  }

  void _triggerJsTimer(String timerId, String type) {
    final rt = _rt;
    final ctx = _contextObj;
    if (_destroyed || rt == null || rt.isReleased || ctx == null) return;
    try {
      final fn = ctx['tiggerTimeout'].asFunctionOrNull;
      fn?.call([JSValue.string(rt, timerId), JSValue.string(rt, type)]);
    } catch (_) {}
  }

  void _sendToJs(List<dynamic> message) {
    final rt = _rt;
    final ctx = _contextObj;
    if (_destroyed || rt == null || rt.isReleased || ctx == null) return;
    try {
      final fn = ctx['onmessage'].asFunctionOrNull;
      fn?.call([JSValue.string(rt, jsonEncode(message))]);
    } catch (_) {}
  }

  Future<dynamic> _callRemote(
    List<String> path,
    List<dynamic> args, {
    Duration timeout = const Duration(seconds: 15),
  }) {
    if (_destroyed) {
      return Future.error(StateError('Sandbox destroyed: ${info.id}'));
    }
    final eventName =
        '${path.join('.')}_${_rng.nextInt(0x7fffffff).toRadixString(36)}';
    final completer = Completer<dynamic>();
    _pendingCalls[eventName] = completer;

    _sendToJs([_callRequest, eventName, path, args, <int>[]]);

    return completer.future.timeout(
      timeout,
      onTimeout: () {
        _pendingCalls.remove(eventName);
        throw TimeoutException('LX source ${info.id} call ${path.join('.')} timed out');
      },
    );
  }

  void _handleIncomingFromJs(String raw) {
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! List || decoded.length < 2) return;
      final type = (decoded[0] as num).toInt();

      if (type == _callResponse) {
        final eventName = decoded[1]?.toString() ?? '';
        final completer = _pendingCalls.remove(eventName);
        if (completer == null || completer.isCompleted) return;
        final err = decoded.length > 2 ? decoded[2] : null;
        final result = decoded.length > 3 ? decoded[3] : null;
        if (err != null) {
          final msg = err is Map ? (err['message']?.toString() ?? err.toString()) : err.toString();
          completer.completeError(Exception(msg));
        } else {
          completer.complete(result);
        }
      } else if (type == _callRequest) {
        final eventName = decoded[1]?.toString() ?? '';
        final path = (decoded[2] as List).map((e) => e.toString()).toList();
        final args = decoded.length > 3 && decoded[3] is List ? decoded[3] as List : const [];
        unawaited(_handleExposedHostCall(eventName, path, args));
      } else if (type == _callCallbackRequest) {
        final cbName = decoded[1]?.toString() ?? '';
        _sendToJs([_callCallbackResponse, cbName, null, null]);
      }
    } catch (_) {}
  }

  Future<void> _handleExposedHostCall(
    String eventName,
    List<String> path,
    List<dynamic> args,
  ) async {
    final method = path.isNotEmpty ? path.last : '';
    try {
      dynamic result;
      switch (method) {
        case 'request':
          final opts = args.isNotEmpty && args[0] is Map
              ? Map<String, dynamic>.from(args[0] as Map)
              : <String, dynamic>{};
          final url = opts['url']?.toString() ?? '';
          result = await _http.request(url, opts, cancelToken: CancelToken());
          break;
        case 'inited':
          final rawInfo = args.isNotEmpty ? args[0] : null;
          final status = args.length > 1 ? args[1] : true;
          final errMsg = args.length > 2 ? args[2]?.toString() : null;
          if (status == true || status == null) {
            _sources = _parseSourcesMap(rawInfo);
          } else {
            _onLog?.call('warn', '[sources:${info.id}] init failed: ${errMsg ?? 'unknown'}');
            _sources = null;
          }
          if (!_initCompleter.isCompleted) {
            _initCompleter.complete(_sources);
          }
          break;
        case 'showUpdateAlert':
        case 'debug':
          break;
        case 'log':
          _onLog?.call('info', '[sources:${info.id}] ${args.join(' ')}');
          break;
        case 'warn':
          _onLog?.call('warn', '[sources:${info.id}] ${args.join(' ')}');
          break;
        case 'error':
          _onLog?.call('error', '[sources:${info.id}] ${args.join(' ')}');
          break;
        default:
          throw Exception('Unsupported host method: $method');
      }
      _sendToJs([_callResponse, eventName, null, result]);
    } catch (e) {
      _sendToJs([
        _callResponse,
        eventName,
        {'message': e.toString()},
      ]);
    }
  }

  static Map<String, List<String>>? _parseSourcesMap(dynamic raw) {
    if (raw is! Map) return null;
    final out = <String, List<String>>{};
    for (final entry in raw.entries) {
      final platform = entry.key.toString();
      final val = entry.value;
      if (val is List) {
        out[platform] = val.map((e) => e.toString()).toList();
      } else if (val is Map && val['qualitys'] is List) {
        out[platform] = (val['qualitys'] as List).map((e) => e.toString()).toList();
      }
    }
    return out.isEmpty ? null : out;
  }

  void dispose() {
    if (_destroyed) return;
    _destroyed = true;
    for (final t in _timers.values) {
      t.cancel();
    }
    _timers.clear();
    for (final c in _pendingCalls.values) {
      if (!c.isCompleted) {
        c.completeError(StateError('Sandbox disposed'));
      }
    }
    _pendingCalls.clear();
    if (!_initCompleter.isCompleted) {
      _initCompleter.complete(null);
    }
    _contextObj = null;
    _rt?.release();
    _rt = null;
  }
}

class ManifestSourceEntry {
  const ManifestSourceEntry({
    required this.id,
    required this.sha256,
  });

  final String id;
  final String sha256;
}

/// Manages all bundled LX source sandboxes with SHA-256 verification and lazy/parallel boot.
class LxSourcePool {
  LxSourcePool({
    required Future<String> Function(String relativeAssetPath) loadAsset,
    HostHttp? http,
    SourceLogCallback? onLog,
  })  : _loadAsset = loadAsset,
        _http = http ?? HostHttp(),
        _onLog = onLog;

  final Future<String> Function(String relativeAssetPath) _loadAsset;
  final HostHttp _http;
  final SourceLogCallback? _onLog;

  final Map<String, LxSourceSandbox> _sandboxes = {};
  final Set<String> _disabledIds = {};
  bool _initialized = false;
  bool _disposed = false;
  Future<void>? _initFuture;
  final StreamController<void> _sandboxLoadedController = StreamController<void>.broadcast();

  List<String> get loadedSourceIds => _sandboxes.keys.toList(growable: false);

  Map<String, Map<String, List<String>>> get capabilitiesBySource {
    return {
      for (final entry in _sandboxes.entries)
        if (entry.value.sources != null) entry.key: entry.value.sources!,
    };
  }

  bool isEnabled(String sourceId) => !_disabledIds.contains(sourceId);

  void setEnabled(String sourceId, bool enabled) {
    if (enabled) {
      _disabledIds.remove(sourceId);
    } else {
      _disabledIds.add(sourceId);
    }
  }

  /// Waits until at least [minReadyCount] sources actually supporting [platform]
  /// are booted (or full parallel init completes / [maxWait] elapses).
  Future<void> waitUntilPlayable(
    String platform, {
    int minReadyCount = 2,
    Duration maxWait = const Duration(milliseconds: 1200),
  }) async {
    if (_initialized) return;
    final initF = init();
    if (eligibleSourcesFor(platform, '128k').length >= minReadyCount) return;

    final ready = Completer<void>();
    final sub = _sandboxLoadedController.stream.listen((_) {
      if (!ready.isCompleted &&
          (_initialized || eligibleSourcesFor(platform, '128k').length >= minReadyCount)) {
        ready.complete();
      }
    });
    try {
      await Future.any([
        initF,
        ready.future,
        Future<void>.delayed(maxWait),
      ]);
    } finally {
      await sub.cancel();
    }
  }

  Future<void> init({
    List<String>? onlySourceIds,
    Duration perSourceInitTimeout = const Duration(milliseconds: 2500),
  }) {
    if (_initialized) return Future.value();
    if (_initFuture != null) return _initFuture!;

    _initFuture = _doInit(
      onlySourceIds: onlySourceIds,
      perSourceInitTimeout: perSourceInitTimeout,
    );
    return _initFuture!;
  }

  Future<void> _doInit({
    List<String>? onlySourceIds,
    required Duration perSourceInitTimeout,
  }) async {
    try {
      final preloadCode = await _loadAsset('isolate-preload.js');
      final manifestStr = await _loadAsset('manifest.json');
      final manifest = jsonDecode(manifestStr) as Map<String, dynamic>;
      final commit = manifest['commit']?.toString() ?? 'bundled';
      final rawSources = (manifest['sources'] as List? ?? const [])
          .whereType<Map>()
          .map((m) => ManifestSourceEntry(
                id: m['id']?.toString() ?? '',
                sha256: m['sha256']?.toString() ?? '',
              ))
          .where((e) => RegExp(r'^[a-z0-9-]+$').hasMatch(e.id))
          .where((e) => onlySourceIds == null || onlySourceIds.contains(e.id))
          .toList();

      // Order high-hit fast sources first and pace synchronous QuickJS evaluations
      // with tiny frame-yielding gaps so Flutter keeps smooth 60fps during first launch.
      const preferredOrder = <String>[
        'helloworld',
        'fish',
        'qingliang',
        'feichangdao',
        'huibq',
        'xinglan',
        'qdy',
        'yuningxi',
        'xinghai',
        'hyw',
        'jiexiang',
        'changqing',
        'juhe',
      ];
      int rankOf(String id) {
        final idx = preferredOrder.indexOf(id);
        return idx >= 0 ? idx : preferredOrder.length;
      }

      rawSources.sort((a, b) => rankOf(a.id).compareTo(rankOf(b.id)));

      final pendingInits = <Future<void>>[];
      for (var i = 0; i < rawSources.length; i++) {
        if (_disposed) return;
        final entry = rawSources[i];
        // Yield a frame between script compiles so UI animations & touch events never freeze
        if (i > 0) {
          await Future<void>.delayed(const Duration(milliseconds: 14));
          if (_disposed) return;
        }
        pendingInits.add(() async {
          LxSourceSandbox? sandbox;
          try {
            if (_disposed) return;
            final scriptCode = await _loadAsset('scripts/${entry.id}.js');
            if (_disposed) return;
            if (entry.sha256.isNotEmpty) {
              final actualHash = HostCrypto.sha256(scriptCode);
              if (actualHash != entry.sha256) {
                _onLog?.call(
                  'warn',
                  '[LxSourcePool] SHA-256 mismatch for ${entry.id}.js (expected ${entry.sha256}, got $actualHash); skipped',
                );
                return;
              }
            }
            sandbox = LxSourceSandbox(
              info: LxScriptInfo(
                id: entry.id,
                name: entry.id,
                fileName: '${entry.id}.js',
                version: commit,
              ),
              preloadCode: preloadCode,
              scriptCode: scriptCode,
              http: _http,
              onLog: _onLog,
            );
            final caps = await sandbox.init(initTimeout: perSourceInitTimeout);
            if (_disposed) {
              sandbox.dispose();
              return;
            }
            if (caps != null && caps.isNotEmpty) {
              _sandboxes[entry.id] = sandbox;
              _onLog?.call('info', '[LxSourcePool] Loaded ${entry.id} -> ${caps.keys.join(",")}');
              if (!_sandboxLoadedController.isClosed) {
                _sandboxLoadedController.add(null);
              }
            } else {
              sandbox.dispose();
              _onLog?.call(
                'warn',
                '[LxSourcePool] Skipped ${entry.id} (no supported sources reported)',
              );
            }
          } catch (e) {
            sandbox?.dispose();
            _onLog?.call('warn', '[LxSourcePool] Failed loading ${entry.id}: $e');
          }
        }());
      }
      await Future.wait(pendingInits);
      if (_disposed) return;
      _initialized = true;
      if (!_sandboxLoadedController.isClosed) {
        _sandboxLoadedController.add(null);
      }
    } catch (e) {
      _initFuture = null;
      rethrow;
    }
  }

  List<String> eligibleSourcesFor(String platform, String quality) {
    final ids = <String>[];
    for (final entry in _sandboxes.entries) {
      if (_disabledIds.contains(entry.key)) continue;
      final quals = entry.value.sources?[platform];
      if (quals != null && (quals.contains(quality) || quals.isNotEmpty)) {
        ids.add(entry.key);
      }
    }
    return ids;
  }

  Set<String> supportedQualitiesFor(String platform) {
    final qualities = <String>{};
    for (final entry in _sandboxes.entries) {
      if (_disabledIds.contains(entry.key)) continue;
      final quals = entry.value.sources?[platform];
      if (quals != null) {
        for (final q in quals) {
          if (kQualityOrder.contains(q)) {
            qualities.add(q);
          }
        }
      }
    }
    return qualities;
  }

  String resolveSupportedQuality(String sourceId, String platform, String desiredQuality) {
    final quals = _sandboxes[sourceId]?.sources?[platform];
    if (quals == null || quals.isEmpty) return desiredQuality;
    if (quals.contains(desiredQuality)) return desiredQuality;
    final desiredIdx = kQualityOrder.indexOf(desiredQuality);
    if (desiredIdx >= 0) {
      for (var i = desiredIdx - 1; i >= 0; i--) {
        if (quals.contains(kQualityOrder[i])) return kQualityOrder[i];
      }
      for (var i = desiredIdx + 1; i < kQualityOrder.length; i++) {
        if (quals.contains(kQualityOrder[i])) return kQualityOrder[i];
      }
    }
    return quals.first;
  }

  Future<String> getMusicUrl({
    required String sourceId,
    required MusicTrack track,
    required String quality,
    Duration timeout = const Duration(seconds: 12),
  }) async {
    final sandbox = _sandboxes[sourceId];
    if (sandbox == null) {
      throw StateError('Source sandbox not loaded: $sourceId');
    }
    final q = resolveSupportedQuality(sourceId, track.source, quality);
    return sandbox.getMusicUrl(track, q, timeout: timeout);
  }

  void dispose() {
    _disposed = true;
    _initFuture = null;
    for (final s in _sandboxes.values) {
      s.dispose();
    }
    _sandboxes.clear();
    _initialized = false;
    if (!_sandboxLoadedController.isClosed) {
      _sandboxLoadedController.close();
    }
  }
}
