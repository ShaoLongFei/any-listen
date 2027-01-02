import 'dart:async';
import 'dart:convert';

import 'package:qjs/qjs.dart';

import '../js_runtime/host_crypto.dart';
import '../js_runtime/host_http.dart';
import '../js_runtime/host_iconv.dart';
import '../js_runtime/host_zlib.dart';
import '../js_runtime/js_codec.dart';
import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import '../utils/cover_url_utils.dart';

typedef CatalogLogCallback = void Function(String level, String message);

/// Runs `assets/engine/providerBundle.js` inside a standalone JIT-less QuickJS
/// runtime and exposes normalized catalog actions for `wy`, `tx`, `kg`, `kw`, `mg`.
class CatalogEngine {
  CatalogEngine({
    required String bundleCode,
    HostHttp? http,
    MobileDatabase? db,
    CatalogLogCallback? onLog,
    String locale = 'zh-cn',
  })  : _bundleCode = bundleCode,
        _http = http ?? HostHttp(),
        _db = db,
        _onLog = onLog,
        _locale = locale;

  final String _bundleCode;
  final HostHttp _http;
  final MobileDatabase? _db;
  final CatalogLogCallback? _onLog;
  final String _locale;

  JSRuntime? _rt;
  bool _initialized = false;
  bool _disposed = false;
  final Map<String, ({int expiresAtMs, dynamic data})> _cache = {};
  final Map<String, Future<dynamic>> _inFlight = {};
  static const int _cacheTtlMs = 5 * 60 * 1000;

  bool get isInitialized => _initialized;

  Future<T> _dedup<T>(String key, Future<T> Function() loader) {
    final existing = _inFlight[key];
    if (existing != null) return existing as Future<T>;
    final future = loader().whenComplete(() {
      _inFlight.remove(key);
    });
    _inFlight[key] = future;
    return future;
  }

  T? _getCached<T>(String key) {
    final hit = _cache[key];
    if (hit == null) return null;
    if (DateTime.now().millisecondsSinceEpoch > hit.expiresAtMs) {
      _cache.remove(key);
      return null;
    }
    return hit.data as T;
  }

  void _putCached(String key, dynamic data) {
    if (_cache.length > 120) {
      _cache.remove(_cache.keys.first);
    }
    _cache[key] = (
      expiresAtMs: DateTime.now().millisecondsSinceEpoch + _cacheTtlMs,
      data: data,
    );
  }

  void clearMemoryCache() => _cache.clear();

  Future<void> init() async {
    if (_initialized) return;
    if (_disposed) throw StateError('CatalogEngine has been disposed');

    final rt = JSRuntime.create(
      const JSRuntimeConfig(
        enableEval: false,
        es6Proxy: true,
        microtaskQueue: false,
        memoryLimit: 64 * 1024 * 1024,
        maxStackSize: 1024 * 1024,
      ),
    );
    _rt = rt;
    JsCodec.installHelpers(rt);

    // Expose Dart host callbacks on globalThis.__catalogHost__
    final hostObj = JSObject.create(rt);

    hostObj['log'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final level = args.isNotEmpty && args[0].isString ? args[0].asDartString : 'info';
        final msg = args.length > 1 ? (JsCodec.toDart(rt, args[1])?.toString() ?? '') : '';
        _onLog?.call(level, '[catalog] $msg');
        return JSValue.undefined(rt);
      },
      name: 'log',
      length: 2,
    ).asValue;

    hostObj['request'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final url = args.isNotEmpty && args[0].isString ? args[0].asDartString : '';
        final optsRaw = args.length > 1 ? JsCodec.toDart(rt, args[1]) : null;
        final opts = optsRaw is Map ? Map<String, dynamic>.from(optsRaw) : <String, dynamic>{};
        return JSPromise.fromAsyncFunction(rt, () async {
          final resp = await _http.request(url, opts);
          if (rt.isReleased) return JSValue.undefined(rt);
          return JsCodec.fromDart(rt, resp);
        });
      },
      name: 'request',
      length: 2,
    ).asValue;

    hostObj['md5'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final input = args.isNotEmpty ? JsCodec.extractBinaryOrString(rt, args[0]) : '';
        return JSValue.string(rt, HostCrypto.md5(input));
      },
      name: 'md5',
      length: 1,
    ).asValue;

    hostObj['sha1'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final input = args.isNotEmpty ? JsCodec.extractBinaryOrString(rt, args[0]) : '';
        return JSValue.string(rt, HostCrypto.sha1(input));
      },
      name: 'sha1',
      length: 1,
    ).asValue;

    hostObj['sha256'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final input = args.isNotEmpty ? JsCodec.extractBinaryOrString(rt, args[0]) : '';
        return JSValue.string(rt, HostCrypto.sha256(input));
      },
      name: 'sha256',
      length: 1,
    ).asValue;

    hostObj['sha512'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final input = args.isNotEmpty ? JsCodec.extractBinaryOrString(rt, args[0]) : '';
        return JSValue.string(rt, HostCrypto.sha512(input));
      },
      name: 'sha512',
      length: 1,
    ).asValue;

    hostObj['randomBytes'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final size = args.isNotEmpty && args[0].isNumber ? args[0].asNumber.toInt() : 16;
        return JsCodec.bytesToJsUint8Array(rt, HostCrypto.randomBytes(size));
      },
      name: 'randomBytes',
      length: 1,
    ).asValue;

    hostObj['aesEncrypt'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final mode = args.isNotEmpty && args[0].isString ? args[0].asDartString : '';
        final data = args.length > 1 ? JsCodec.extractBinaryOrString(rt, args[1]) : '';
        final key = args.length > 2 ? JsCodec.extractBinaryOrString(rt, args[2]) : '';
        final iv = args.length > 3 ? JsCodec.extractBinaryOrString(rt, args[3]) : '';
        return JSValue.string(rt, HostCrypto.aesEncrypt(mode, data, key, iv));
      },
      name: 'aesEncrypt',
      length: 4,
    ).asValue;

    hostObj['aesDecrypt'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final mode = args.isNotEmpty && args[0].isString ? args[0].asDartString : '';
        final data = args.length > 1 ? JsCodec.extractBinaryOrString(rt, args[1]) : '';
        final key = args.length > 2 ? JsCodec.extractBinaryOrString(rt, args[2]) : '';
        final iv = args.length > 3 ? JsCodec.extractBinaryOrString(rt, args[3]) : '';
        final enc = args.length > 4 && args[4].isString ? args[4].asDartString : 'binary';
        return JSValue.string(rt, HostCrypto.aesDecrypt(mode, data, key, iv, encoding: enc));
      },
      name: 'aesDecrypt',
      length: 5,
    ).asValue;

    hostObj['rsaEncrypt'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final mode = args.isNotEmpty && args[0].isString ? args[0].asDartString : '';
        final data = args.length > 1 ? JsCodec.extractBinaryOrString(rt, args[1]) : '';
        final key = args.length > 2 ? JsCodec.extractBinaryOrString(rt, args[2]) : '';
        return JSValue.string(rt, HostCrypto.rsaEncrypt(mode, data, key));
      },
      name: 'rsaEncrypt',
      length: 3,
    ).asValue;

    hostObj['rsaDecrypt'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final mode = args.isNotEmpty && args[0].isString ? args[0].asDartString : '';
        final data = args.length > 1 ? JsCodec.extractBinaryOrString(rt, args[1]) : '';
        final key = args.length > 2 ? JsCodec.extractBinaryOrString(rt, args[2]) : '';
        final enc = args.length > 3 && args[3].isString ? args[3].asDartString : 'binary';
        return JSValue.string(rt, HostCrypto.rsaDecrypt(mode, data, key, encoding: enc));
      },
      name: 'rsaDecrypt',
      length: 4,
    ).asValue;

    hostObj['dataConverter'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final input = args.isNotEmpty ? JsCodec.extractBinaryOrString(rt, args[0]) : '';
        final format = args.length > 1 && args[1].isString ? args[1].asDartString : 'utf-8';
        final toFormat = args.length > 2 && args[2].isString ? args[2].asDartString : 'binary';
        final out = HostCrypto.dataConverter(input, format: format, toFormat: toFormat);
        return JsCodec.fromDart(rt, out);
      },
      name: 'dataConverter',
      length: 3,
    ).asValue;

    hostObj['iconvDecode'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final data = args.isNotEmpty ? JsCodec.extractBinaryOrString(rt, args[0]) : '';
        final enc = args.length > 1 && args[1].isString ? args[1].asDartString : 'utf-8';
        return JSValue.string(rt, HostIconv.decode(data, enc));
      },
      name: 'iconvDecode',
      length: 2,
    ).asValue;

    hostObj['iconvEncode'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final str = args.isNotEmpty && args[0].isString ? args[0].asDartString : '';
        final enc = args.length > 1 && args[1].isString ? args[1].asDartString : 'utf-8';
        return JsCodec.bytesToJsUint8Array(rt, HostIconv.encode(str, enc));
      },
      name: 'iconvEncode',
      length: 2,
    ).asValue;

    hostObj['zlib'] = JSFunction.createFromHostFunction(
      rt,
      (rt, _, args) {
        final op = args.isNotEmpty && args[0].isString ? args[0].asDartString : 'inflate';
        final data = args.length > 1 ? JsCodec.extractBinaryOrString(rt, args[1]) : '';
        final enc = args.length > 2 && args[2].isString ? args[2].asDartString : 'binary';
        final Object out = switch (op) {
          'deflate' => HostZlib.deflate(data, encoding: enc),
          'gzip' => HostZlib.gzip(data, encoding: enc),
          'gunzip' => HostZlib.gunzip(data, encoding: enc),
          _ => HostZlib.inflate(data, encoding: enc),
        };
        return JsCodec.fromDart(rt, out);
      },
      name: 'zlib',
      length: 3,
    ).asValue;

    rt.global['__catalogHost__'] = hostObj.asValue;

    // Minimal global polyfills (URLSearchParams / setTimeout noop fallback)
    rt.evaluateJavascript('''
      if (typeof URLSearchParams === 'undefined') {
        globalThis.URLSearchParams = class URLSearchParams {
          constructor(init) {
            this._pairs = [];
            if (typeof init === 'string') {
              const s = init.startsWith('?') ? init.slice(1) : init;
              if (s) {
                for (const part of s.split('&')) {
                  const idx = part.indexOf('=');
                  if (idx >= 0) this._pairs.push([decodeURIComponent(part.slice(0, idx)), decodeURIComponent(part.slice(idx + 1))]);
                  else this._pairs.push([decodeURIComponent(part), '']);
                }
              }
            } else if (init && typeof init === 'object') {
              for (const [k, v] of Object.entries(init)) this._pairs.push([String(k), String(v)]);
            }
          }
          append(k, v) { this._pairs.push([String(k), String(v)]); }
          toString() {
            return this._pairs.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
          }
        };
      }
    ''', sourceUrl: 'catalog_polyfills.js');

    rt.setDeadline(const Duration(seconds: 10));
    try {
      rt.evaluateJavascript(_bundleCode, sourceUrl: 'providerBundle.js');
      rt.evaluateJavascript('''
        globalThis.__catalogActions__ = null;
        const __host = globalThis.__catalogHost__;
        const __i18n = {
          count_billion: '{num} 亿',
          count_ten_thousand: '{num} 万',
          description: '内置多平台在线曲库、榜单、歌单、封面、歌词与热门评论引擎',
          displayName: '在线歌曲信息',
          'extensionOnlineMetadata.errorVersionTooLow': '当前 Koda 版本过低，请更新到最新版本',
          kgName: '酷狗音乐',
          kwName: '酷我音乐',
          mgName: '咪咕音乐',
          'onlineResource.picNotFound': '获取图片失败',
          'songlist.sort.hot': '最热',
          'songlist.sort.hot_collect': '热藏',
          'songlist.sort.new': '最新',
          'songlist.sort.recommend': '推荐',
          'songlist.sort.soaring': '飙升',
          txName: '企鹅音乐',
          wyName: '网易音乐',
        };
        const __formatI18n = (key, params) => {
          let text = __i18n[key] ?? String(key);
          if (params && typeof params === 'object') {
            for (const [k, v] of Object.entries(params)) {
              text = text.split('{' + k + '}').join(String(v));
            }
          }
          return text;
        };
        globalThis.__formatCatalogI18n__ = __formatI18n;
        const __api = {
          env: { version: '1.3.0' },
          logcat: {
            info: (...a) => __host.log('info', a.map(String).join(' ')),
            warn: (...a) => __host.log('warn', a.map(String).join(' ')),
            error: (...a) => __host.log('error', a.map(String).join(' ')),
          },
          t: __formatI18n,
          registerResourceAction: (actions) => {
            globalThis.__catalogActions__ = actions;
          },
          request: (url, opts) => __host.request(String(url), opts || {}),
          utils: {
            crypto: {
              aesEncrypt: async (mode, data, key, iv) => __host.aesEncrypt(mode, data, key, iv),
              aesDecrypt: async (mode, data, key, iv, encoding) => __host.aesDecrypt(mode, data, key, iv, encoding || 'binary'),
              rsaEncrypt: async (mode, data, key) => __host.rsaEncrypt(mode, data, key),
              rsaDecrypt: async (mode, data, key, encoding) => __host.rsaDecrypt(mode, data, key, encoding || 'binary'),
              md5: async (data) => __host.md5(data),
              sha1: async (data) => __host.sha1(data),
              sha256: async (data) => __host.sha256(data),
              sha512: async (data) => __host.sha512(data),
              randomBytes: async (size) => __host.randomBytes(size),
            },
            dataConverter: async (input, format, toFormat) => __host.dataConverter(input, format || 'utf-8', toFormat || 'binary'),
            iconv: {
              decode: async (data, encoding) => __host.iconvDecode(data, encoding || 'utf-8'),
              encode: async (data, encoding) => __host.iconvEncode(data, encoding || 'utf-8'),
            },
            zlib: {
              deflate: async (data, encoding) => __host.zlib('deflate', data, encoding || 'binary'),
              inflate: async (data, encoding) => __host.zlib('inflate', data, encoding || 'binary'),
              gzip: async (data, encoding) => __host.zlib('gzip', data, encoding || 'binary'),
              gunzip: async (data, encoding) => __host.zlib('gunzip', data, encoding || 'binary'),
            },
          },
        };
        globalThis.initOnlineMetadataProvider(__api);
        globalThis.__invokeCatalogAction__ = (action, params) => {
          const actions = globalThis.__catalogActions__;
          if (!actions || typeof actions[action] !== 'function') {
            throw new Error('Built-in catalog action not supported: ' + action);
          }
          return actions[action](params);
        };
      ''', sourceUrl: 'catalog_bootstrap.js');
    } finally {
      rt.clearDeadline();
    }

    _initialized = true;
  }

  List<String> registeredActionNames() {
    final rt = _rt;
    if (rt == null || !_initialized) return const [];
    final val = rt.evaluateJavascript(
      'Object.keys(globalThis.__catalogActions__ || {})',
      sourceUrl: 'catalog_keys.js',
    );
    final list = JsCodec.toDart(rt, val);
    return list is List ? list.map((e) => e.toString()).toList() : const [];
  }

  String formatI18nForTest(String key, [Map<String, dynamic>? params]) {
    final rt = _rt;
    if (rt == null || !_initialized) return key;
    final fn = rt.global['__formatCatalogI18n__'].asFunctionUnsafe;
    final val = fn([
      JSValue.string(rt, key),
      if (params != null) JsCodec.fromDart(rt, params),
    ]);
    return val.isString ? val.asDartString : key;
  }

  Future<dynamic> invokeRaw(String action, Map<String, dynamic> params) async {
    await init();
    final rt = _rt!;
    final fn = rt.global['__invokeCatalogAction__'].asFunctionUnsafe;
    final resVal = fn([JSValue.string(rt, action), JsCodec.fromDart(rt, params)]);
    return JsCodec.awaitJsValue(rt, resVal).timeout(const Duration(seconds: 20));
  }

  Future<List<MusicTrack>> searchMusic({
    required String source,
    required String query,
    int page = 1,
    int limit = 25,
  }) async {
    final cacheKey = 'search::$source::$query::$page::$limit';
    final cached = _getCached<List<MusicTrack>>(cacheKey);
    if (cached != null) return cached;

    final raw = await invokeRaw('musicSearch', {
      'source': source,
      'name': query,
      'page': page,
      'limit': limit,
    });
    if (raw is! Map || raw['list'] is! List) return const [];
    final list = (raw['list'] as List)
        .whereType<Map>()
        .map((m) => MusicTrack.fromCatalogJson(Map<String, dynamic>.from(m), source))
        .where((t) => t.id.isNotEmpty && t.name.isNotEmpty)
        .toList();
    if (list.isNotEmpty) _putCached(cacheKey, list);
    return list;
  }

  Future<List<String>> hotSearch(String source) async {
    final cacheKey = 'hotSearch::$source';
    final cached = _getCached<List<String>>(cacheKey);
    if (cached != null) return cached;

    final raw = await invokeRaw('hotSearch', {'source': source});
    if (raw is! List) return const [];
    final list = raw.map((e) => e.toString()).where((s) => s.trim().isNotEmpty).toList();
    if (list.isNotEmpty) _putCached(cacheKey, list);
    return list;
  }

  Future<List<String>> tipSearch(String source, String query) async {
    final raw = await invokeRaw('tipSearch', {'source': source, 'keyword': query});
    if (raw is! List) return const [];
    return raw.map((e) => e.toString()).where((s) => s.trim().isNotEmpty).toList();
  }

  List<ChartBoard>? peekTopSongs(String source) {
    final mem = _getCached<List<ChartBoard>>('topSongs::$source');
    if (mem != null) return mem;
    final raw = _db?.getCatalogSnapshot('topSongs::$source');
    if (raw == null) return null;
    try {
      final list = (jsonDecode(raw) as List)
          .whereType<Map>()
          .map((m) => ChartBoard.fromJson(Map<String, dynamic>.from(m)))
          .where((c) => c.id.isNotEmpty && c.name.isNotEmpty)
          .toList();
      return list.isEmpty ? null : list;
    } catch (_) {
      return null;
    }
  }

  Future<List<ChartBoard>> getTopSongs(String source, {bool forceRefresh = false}) async {
    final cacheKey = 'topSongs::$source';
    if (!forceRefresh) {
      final cached = _getCached<List<ChartBoard>>(cacheKey);
      if (cached != null) return cached;
      return _dedup<List<ChartBoard>>(cacheKey, () => _fetchTopSongs(source, cacheKey));
    }
    return _fetchTopSongs(source, cacheKey);
  }

  Future<List<ChartBoard>> _fetchTopSongs(String source, String cacheKey) async {
    final raw = await invokeRaw('topSongs', {'source': source});
    if (raw is! List) return const [];
    final list = raw.whereType<Map>().map((m) {
      return ChartBoard(
        id: m['id']?.toString() ?? '',
        name: m['name']?.toString() ?? '',
        source: source,
        pic: m['pic']?.toString(),
      );
    }).where((c) => c.id.isNotEmpty && c.name.isNotEmpty).toList();
    if (list.isNotEmpty) {
      _putCached(cacheKey, list);
      _db?.saveCatalogSnapshot(
        cacheKey,
        jsonEncode(list.take(12).map((e) => e.toJson()).toList()),
      );
    }
    return list;
  }

  List<MusicTrack>? peekTopSongsDetail(String source, String boardId) {
    final memFull = _getCached<List<MusicTrack>>('topSongsDetail::$source::$boardId::1::50');
    if (memFull != null) return memFull;
    final key = 'topSongsDetail::$source::$boardId::1';
    final mem = _getCached<List<MusicTrack>>(key);
    if (mem != null) return mem;
    final raw = _db?.getCatalogSnapshot(key);
    if (raw == null) return null;
    try {
      final list = (jsonDecode(raw) as List)
          .whereType<Map>()
          .map((m) => MusicTrack.fromCatalogJson(Map<String, dynamic>.from(m), source))
          .where((t) => t.id.isNotEmpty && t.name.isNotEmpty)
          .toList();
      if (list.isEmpty) return null;
      // Treat legacy/broken disk snapshots where every track lacks a valid cover as stale.
      if (!list.any((t) => CoverUrlUtils.normalizeUrl(t.picUrl) != null)) {
        return null;
      }
      return list;
    } catch (_) {
      return null;
    }
  }

  Future<List<MusicTrack>> getTopSongsDetail({
    required String source,
    required String boardId,
    int page = 1,
    int limit = 50,
    bool forceRefresh = false,
  }) async {
    final cacheKey = 'topSongsDetail::$source::$boardId::$page::$limit';
    if (!forceRefresh) {
      final cached = _getCached<List<MusicTrack>>(cacheKey);
      if (cached != null) return cached;
      // Reuse a larger in-memory full-page fetch for smaller preview requests
      // without ever letting a small preview (e.g. limit: 3) poison full charts.
      if (limit < 50) {
        final cachedFull = _getCached<List<MusicTrack>>(
          'topSongsDetail::$source::$boardId::$page::50',
        );
        if (cachedFull != null && cachedFull.length >= limit) {
          return cachedFull.take(limit).toList();
        }
      }
      return _dedup<List<MusicTrack>>(
        cacheKey,
        () => _fetchTopSongsDetail(
          source: source,
          boardId: boardId,
          page: page,
          limit: limit,
          cacheKey: cacheKey,
        ),
      );
    }
    return _fetchTopSongsDetail(
      source: source,
      boardId: boardId,
      page: page,
      limit: limit,
      cacheKey: cacheKey,
    );
  }

  Future<List<MusicTrack>> _fetchTopSongsDetail({
    required String source,
    required String boardId,
    required int page,
    required int limit,
    required String cacheKey,
  }) async {
    final raw = await invokeRaw('topSongsDetail', {
      'source': source,
      'id': boardId,
      'page': page,
      'limit': limit,
    });
    if (raw is! Map || raw['list'] is! List) return const [];
    final list = (raw['list'] as List)
        .whereType<Map>()
        .map((m) => MusicTrack.fromCatalogJson(Map<String, dynamic>.from(m), source))
        .where((t) => t.id.isNotEmpty && t.name.isNotEmpty)
        .toList();
    if (list.isNotEmpty) {
      _putCached(cacheKey, list);
      if (page == 1 && limit >= 20) {
        _db?.saveCatalogSnapshot(
          'topSongsDetail::$source::$boardId::1',
          jsonEncode(list.take(50).map((t) => t.toJson()).toList()),
        );
      }
    }
    return list;
  }

  List<SonglistSummary>? peekSonglists(String source, {String? sortId}) {
    final sId = sortId ?? defaultSortIdSync(source);
    final key = 'songlist::$source::$sId::::1';
    final mem = _getCached<List<SonglistSummary>>(key);
    if (mem != null) return mem;
    final raw = _db?.getCatalogSnapshot(key);
    if (raw == null) return null;
    try {
      final list = (jsonDecode(raw) as List)
          .whereType<Map>()
          .map((m) => SonglistSummary.fromJson(Map<String, dynamic>.from(m)))
          .where((s) => s.id.isNotEmpty && s.name.isNotEmpty)
          .toList();
      return list.isEmpty ? null : list;
    } catch (_) {
      return null;
    }
  }

  Future<List<SonglistSummary>> getSonglists({
    required String source,
    String sortId = 'hot',
    String tagId = '',
    int page = 1,
    int limit = 24,
    bool forceRefresh = false,
  }) async {
    final cacheKey = 'songlist::$source::$sortId::$tagId::$page';
    if (!forceRefresh) {
      final cached = _getCached<List<SonglistSummary>>(cacheKey);
      if (cached != null) return cached;
      return _dedup<List<SonglistSummary>>(
        cacheKey,
        () => _fetchSonglists(
          source: source,
          sortId: sortId,
          tagId: tagId,
          page: page,
          limit: limit,
          cacheKey: cacheKey,
        ),
      );
    }
    return _fetchSonglists(
      source: source,
      sortId: sortId,
      tagId: tagId,
      page: page,
      limit: limit,
      cacheKey: cacheKey,
    );
  }

  Future<List<SonglistSummary>> _fetchSonglists({
    required String source,
    required String sortId,
    required String tagId,
    required int page,
    required int limit,
    required String cacheKey,
  }) async {
    final raw = await invokeRaw('songlist', {
      'source': source,
      'sort': sortId,
      'tag': tagId,
      'page': page,
      'limit': limit,
    });
    if (raw is! Map || raw['list'] is! List) return const [];
    final list = (raw['list'] as List).whereType<Map>().map((m) {
      return SonglistSummary(
        id: m['id']?.toString() ?? '',
        name: m['name']?.toString() ?? '',
        source: source,
        author: m['author']?.toString(),
        img: m['img']?.toString(),
        playCount: m['play_count']?.toString(),
        desc: m['desc']?.toString(),
        total: m['total'] is num ? (m['total'] as num).toInt() : null,
      );
    }).where((s) => s.id.isNotEmpty && s.name.isNotEmpty).toList();
    if (list.isNotEmpty) {
      _putCached(cacheKey, list);
      if (tagId.isEmpty && page == 1) {
        _db?.saveCatalogSnapshot(
          'songlist::$source::$sortId::::1',
          jsonEncode(list.take(24).map((e) => e.toJson()).toList()),
        );
      }
    }
    return list;
  }

  static const Map<String, String> _sortLabelMap = {
    '{songlist.sort.hot}': '最热',
    '{songlist.sort.hot_collect}': '热藏',
    '{songlist.sort.new}': '最新',
    '{songlist.sort.recommend}': '推荐',
    '{songlist.sort.soaring}': '飙升',
    'songlist.sort.hot': '最热',
    'songlist.sort.hot_collect': '热藏',
    'songlist.sort.new': '最新',
    'songlist.sort.recommend': '推荐',
    'songlist.sort.soaring': '飙升',
  };

  static String _translateSortLabel(String raw) => _sortLabelMap[raw.trim()] ?? raw;

  List<SonglistSortOption>? peekSonglistSorts(String source) {
    final key = 'songlistSorts::$source';
    final mem = _getCached<List<SonglistSortOption>>(key);
    if (mem != null) return mem;
    final raw = _db?.getCatalogSnapshot(key);
    if (raw == null) return null;
    try {
      final list = (jsonDecode(raw) as List)
          .map(SonglistSortOption.fromJson)
          .whereType<SonglistSortOption>()
          .toList();
      return list.isEmpty ? null : list;
    } catch (_) {
      return null;
    }
  }

  Future<List<SonglistSortOption>> getSonglistSorts(String source) async {
    final cacheKey = 'songlistSorts::$source';
    final cached = _getCached<List<SonglistSortOption>>(cacheKey);
    if (cached != null) return cached;

    return _dedup<List<SonglistSortOption>>(cacheKey, () async {
      try {
        final raw = await invokeRaw('songlistSorts', {'source': source});
        if (raw is List && raw.isNotEmpty) {
          final list = raw
              .whereType<Map>()
              .map((m) => SonglistSortOption(
                    id: m['id']?.toString() ?? '',
                    name: _translateSortLabel(m['name']?.toString() ?? ''),
                  ))
              .where((s) => s.id.isNotEmpty && s.name.isNotEmpty)
              .toList();
          if (list.isNotEmpty) {
            _putCached(cacheKey, list);
            _db?.saveCatalogSnapshot(
              cacheKey,
              jsonEncode(list.map((s) => s.toJson()).toList()),
            );
            return list;
          }
        }
      } catch (e) {
        _onLog?.call('warn', '[catalog] songlistSorts($source) failed: $e');
      }
      final persisted = peekSonglistSorts(source);
      if (persisted != null && persisted.isNotEmpty) return persisted;
      final fallbackId = defaultSortIdSync(source);
      return [SonglistSortOption(id: fallbackId, name: '最热')];
    });
  }

  static SonglistTagCatalog _parseSonglistTagPayload(dynamic raw) {
    if (raw is! Map) {
      return SonglistTagCatalog.empty;
    }

    List<SonglistTagItem> parseItems(dynamic input) {
      if (input is! List) return const <SonglistTagItem>[];
      return input
          .map(SonglistTagItem.fromJson)
          .whereType<SonglistTagItem>()
          .toList();
    }

    final hotTags = parseItems(raw['hotTags']);
    final groups = <SonglistTagGroup>[];
    final rawGroups = raw['tags'] ?? raw['groups'];
    if (rawGroups is List) {
      for (final g in rawGroups.whereType<Map>()) {
        final name = g['name']?.toString() ?? '';
        final items = parseItems(g['list']);
        if (name.isNotEmpty && items.isNotEmpty) {
          groups.add(SonglistTagGroup(name: name, list: items));
        }
      }
    }
    return SonglistTagCatalog(hotTags: hotTags, groups: groups);
  }

  SonglistTagCatalog? _readPersistedSonglistTags(String cacheKey) {
    final raw = _db?.getCatalogSnapshot(cacheKey);
    if (raw == null) return null;
    try {
      final parsed = _parseSonglistTagPayload(jsonDecode(raw));
      return parsed.isEmpty ? null : parsed;
    } catch (_) {
      return null;
    }
  }

  SonglistTagCatalog? peekSonglistTagCatalog(String source) {
    final key = 'songlistTags::$source';
    final mem = _getCached<SonglistTagCatalog>(key);
    if (mem != null) return mem;
    return _readPersistedSonglistTags(key);
  }

  Future<SonglistTagCatalog> getSonglistTagCatalog(
    String source, {
    bool forceRefresh = false,
  }) async {
    final cacheKey = 'songlistTags::$source';
    if (!forceRefresh) {
      final cached = _getCached<SonglistTagCatalog>(cacheKey);
      if (cached != null) return cached;
    }

    return _dedup<SonglistTagCatalog>(cacheKey, () async {
      Object? lastError;
      for (var attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) {
          await Future<void>.delayed(const Duration(milliseconds: 250));
          if (_disposed) break;
        }
        try {
          final raw = await invokeRaw('songlistTags', {'source': source});
          final result = _parseSonglistTagPayload(raw);
          if (!result.isEmpty) {
            _putCached(cacheKey, result);
            _db?.saveCatalogSnapshot(
              cacheKey,
              jsonEncode(result.toJson()),
            );
            return result;
          }
          lastError = StateError('empty songlistTags payload');
        } catch (e) {
          lastError = e;
        }
      }
      _onLog?.call('warn', '[catalog] songlistTags($source) failed after retry: $lastError');
      final persisted = _readPersistedSonglistTags(cacheKey);
      if (persisted != null) return persisted;
      return SonglistTagCatalog.empty;
    });
  }

  /// Warms up charts, top-4 chart previews, first-page songlists (24), sorts, and tag
  /// catalog in parallel during cold start / onboarding so Discover, Charts, and Songlists
  /// render immediately when the user finishes permission setup.
  Future<void> prewarmPlatform(String source) async {
    if (_disposed) return;
    final sortId = defaultSortIdSync(source);
    try {
      final chartsFuture = getTopSongs(source).then((boards) async {
        await Future.wait(
          boards.take(4).map(
                (b) => getTopSongsDetail(
                  source: b.source,
                  boardId: b.id,
                  limit: 50,
                ).catchError((_) => const <MusicTrack>[]),
              ),
        );
      }).catchError((_) {});

      await Future.wait<void>([
        chartsFuture,
        getSonglists(
          source: source,
          sortId: sortId,
          tagId: '',
          page: 1,
          limit: 24,
        ).then((_) {}).catchError((_) {}),
        getSonglistSorts(source).then((_) {}).catchError((_) {}),
        getSonglistTagCatalog(source).then((_) {}).catchError((_) {}),
      ]);
    } catch (_) {
      // Best-effort warmup; never crash startup
    }
  }

  static String defaultSortIdSync(String source) {
    return switch (source) {
      'tx' => '5',
      'kw' => 'new',
      'kg' => '5',
      'mg' => '15127315',
      _ => 'hot',
    };
  }

  Future<String> getDefaultSonglistSortId(String source) async {
    final sorts = await getSonglistSorts(source);
    return sorts.isNotEmpty ? sorts.first.id : defaultSortIdSync(source);
  }

  List<MusicTrack>? peekSonglistDetail(String source, String id, {int page = 1}) {
    final key = 'songlistDetail::$source::$id::$page';
    final cached = _getCached<(SonglistSummary, List<MusicTrack>)>(key);
    if (cached != null) return cached.$2;
    if (page == 1) {
      final raw = _db?.getCatalogSnapshot(key);
      if (raw != null) {
        try {
          final list = (jsonDecode(raw) as List)
              .whereType<Map>()
              .map((m) => MusicTrack.fromCatalogJson(Map<String, dynamic>.from(m), source))
              .where((t) => t.id.isNotEmpty && t.name.isNotEmpty)
              .toList();
          if (list.isNotEmpty &&
              list.any((t) => CoverUrlUtils.normalizeUrl(t.picUrl) != null)) {
            return list;
          }
        } catch (_) {}
      }
    }
    return null;
  }

  Future<(SonglistSummary, List<MusicTrack>)> getSonglistDetail({
    required String source,
    required String id,
    int page = 1,
    int limit = 50,
    bool forceRefresh = false,
  }) async {
    final cacheKey = 'songlistDetail::$source::$id::$page';
    if (!forceRefresh) {
      final cached = _getCached<(SonglistSummary, List<MusicTrack>)>(cacheKey);
      if (cached != null) return cached;
    }

    final raw = await invokeRaw('songlistDetail', {
      'source': source,
      'id': id,
      'page': page,
      'limit': limit,
    });
    final info = raw is Map && raw['info'] is Map
        ? Map<String, dynamic>.from(raw['info'] as Map)
        : <String, dynamic>{};
    final summary = SonglistSummary(
      id: id,
      name: info['name']?.toString() ?? '歌单',
      source: source,
      author: info['author']?.toString(),
      img: info['img']?.toString(),
      playCount: info['play_count']?.toString(),
      desc: info['desc']?.toString(),
      total: raw is Map && raw['total'] is num ? (raw['total'] as num).toInt() : null,
    );
    final tracks = (raw is Map && raw['list'] is List)
        ? (raw['list'] as List)
            .whereType<Map>()
            .map((m) => MusicTrack.fromCatalogJson(Map<String, dynamic>.from(m), source))
            .where((t) => t.id.isNotEmpty && t.name.isNotEmpty)
            .toList()
        : <MusicTrack>[];
    final res = (summary, tracks);
    if (tracks.isNotEmpty) {
      _putCached(cacheKey, res);
      if (page == 1) {
        _db?.saveCatalogSnapshot(
          cacheKey,
          jsonEncode(tracks.take(50).map((t) => t.toJson()).toList()),
        );
      }
    }
    return res;
  }

  /// Builds a providerBundle-compatible `musicInfo` payload using raw platform
  /// `musicId` (instead of canonical `kw:<id>`), and backfills Kugou `meta.hash`
  /// from `track.qualities` when absent.
  Map<String, dynamic> _buildCatalogMusicInfoPayload(
    MusicTrack track, {
    bool numericKgAlbumId = false,
  }) {
    final rawId = track.musicId.trim().isNotEmpty
        ? stripPlatformPrefixes(track.musicId, track.source)
        : stripPlatformPrefixes(track.id, track.source);
    final meta = Map<String, dynamic>.from(track.toMetaMap());

    if (track.source == 'kg') {
      if (numericKgAlbumId) {
        final albumInt = int.tryParse(track.albumId.trim());
        if (albumInt != null) {
          meta['albumId'] = albumInt;
        }
      }
      final existingHash = meta['hash']?.toString().trim() ?? '';
      if (existingHash.isEmpty) {
        for (final q in const [
          AudioQuality.k128,
          AudioQuality.k320,
          AudioQuality.flac,
          AudioQuality.flac24bit,
        ]) {
          final h = track.qualities[q]?.hash?.trim();
          if (h != null && h.isNotEmpty) {
            meta['hash'] = h;
            break;
          }
        }
      }
    }

    return {
      'id': rawId,
      'name': track.name,
      'singer': track.singer,
      'interval': track.interval,
      if (track.durationMs != null) 'durationMs': track.durationMs,
      'meta': meta,
    };
  }

  Future<LyricData?> getMusicLyric(MusicTrack track) async {
    try {
      final raw = await invokeRaw('musicLyric', {
        'source': track.source,
        'musicInfo': _buildCatalogMusicInfoPayload(track),
      });
      if (raw is! Map) return null;
      final lyric = raw['lyric']?.toString() ?? '';
      final awlyric = raw['awlyric']?.toString();
      if (lyric.trim().isEmpty && (awlyric == null || awlyric.trim().isEmpty)) {
        return null;
      }
      final tlyric = raw['tlyric']?.toString();
      final rlyric = raw['rlyric']?.toString();
      return LyricData(
        lyric: lyric.trim().isNotEmpty ? lyric : (awlyric ?? ''),
        tlyric: tlyric,
        rlyric: rlyric,
        awlyric: awlyric,
        lines: LyricData.parseLrc(lyric, tlyric, rlyric, awlyric),
      );
    } catch (e) {
      _onLog?.call('warn', '[catalog] getMusicLyric failed (${track.id}): $e');
      return null;
    }
  }

  Future<String?> getMusicPic(
    MusicTrack track, {
    bool ignoreExistingPicUrl = false,
  }) async {
    if (!ignoreExistingPicUrl) {
      final existing = CoverUrlUtils.normalizeUrl(track.picUrl);
      if (existing != null) return existing;
    }

    // QQ Music's built-in provider only echoes meta.picUrl; derive from albumMid when present.
    if (track.source == 'tx') {
      final extra = track.platformExtra;
      final txAlbumMid = extra is TxTrackExtra ? (extra.albumMid ?? '').trim() : '';
      final albumMid =
          txAlbumMid.isNotEmpty ? txAlbumMid : track.albumId.trim();
      if (albumMid.isNotEmpty && albumMid != '0' && albumMid != '空') {
        return 'https://y.gtimg.cn/music/photo_new/T002R500x500M000$albumMid.jpg';
      }
    }

    try {
      final raw = await invokeRaw('musicPic', {
        'source': track.source,
        'musicInfo': _buildCatalogMusicInfoPayload(track, numericKgAlbumId: true),
      });
      if (raw is String) {
        return CoverUrlUtils.normalizeUrl(raw);
      }
      if (raw is List && raw.isNotEmpty && raw.first is String) {
        return CoverUrlUtils.normalizeUrl(raw.first as String);
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  Future<List<MusicCommentItem>> getMusicHotComments(
    MusicTrack track, {
    int page = 1,
    int limit = 20,
    bool rethrowOnError = false,
  }) async {
    try {
      final raw = await invokeRaw('musicComment', {
        'source': track.source,
        'musicInfo': _buildCatalogMusicInfoPayload(track),
        'type': 'hot',
        'page': page,
        'limit': limit,
      });
      if (raw is! Map || raw['list'] is! List) return const [];
      final out = <MusicCommentItem>[];
      for (final item in raw['list'] as List) {
        if (item is Map) {
          final parsed = MusicCommentItem.fromCatalogJson(
            Map<String, dynamic>.from(item),
            track.source,
          );
          if (parsed != null) out.add(parsed);
        }
      }
      return out;
    } catch (e) {
      _onLog?.call('warn', '[catalog] getMusicHotComments failed (${track.source}:${track.id}): $e');
      if (rethrowOnError) rethrow;
      return const [];
    }
  }

  String get locale => _locale;

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _initialized = false;
    _rt?.release();
    _rt = null;
  }
}
