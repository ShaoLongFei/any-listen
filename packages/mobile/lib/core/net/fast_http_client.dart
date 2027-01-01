import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';
import 'package:dio/io.dart';

class _DnsEntry {
  _DnsEntry({
    required this.addresses,
    required this.fetchedAtMs,
  });

  final List<InternetAddress> addresses;
  final int fetchedAtMs;
}

/// In-memory DNS cache with single-flight deduplication, IPv4-first ordering
/// (eliminates 300ms–2s IPv6 blackhole fallback stalls on mobile dual-stack networks),
/// and stale-while-revalidate background refresh.
class FastDnsCache {
  FastDnsCache({
    this.ttl = const Duration(minutes: 8),
    this.staleAfter = const Duration(minutes: 5),
    Future<List<InternetAddress>> Function(String host)? lookupFn,
  }) : _lookupFn = lookupFn ?? InternetAddress.lookup;

  final Duration ttl;
  final Duration staleAfter;
  final Future<List<InternetAddress>> Function(String host) _lookupFn;

  final Map<String, _DnsEntry> _entries = {};
  final Map<String, Future<List<InternetAddress>>> _inFlight = {};

  int get cachedHostCount => _entries.length;

  /// Resolves [host] with IPv4 addresses sorted before IPv6 addresses.
  Future<List<InternetAddress>> lookup(String host) async {
    final normalized = host.trim().toLowerCase();
    if (normalized.isEmpty) return const [];

    // Direct IP literal: bypass DNS lookup completely
    final literal = InternetAddress.tryParse(normalized);
    if (literal != null) return [literal];

    final now = DateTime.now().millisecondsSinceEpoch;
    final cached = _entries[normalized];
    if (cached != null && cached.addresses.isNotEmpty) {
      final ageMs = now - cached.fetchedAtMs;
      if (ageMs < ttl.inMilliseconds) {
        if (ageMs >= staleAfter.inMilliseconds && !_inFlight.containsKey(normalized)) {
          unawaited(_refresh(normalized).catchError((_) => const <InternetAddress>[]));
        }
        return cached.addresses;
      }
    }

    return _refresh(normalized);
  }

  Future<List<InternetAddress>> _refresh(String normalized) {
    final existing = _inFlight[normalized];
    if (existing != null) return existing;

    final fut = () async {
      try {
        final raw = await _lookupFn(normalized).timeout(const Duration(seconds: 4));
        if (raw.isEmpty) {
          throw SocketException('DNS returned no addresses for $normalized');
        }
        final ordered = orderIpv4First(raw);
        if (_entries.length > 256) {
          _entries.remove(_entries.keys.first);
        }
        _entries[normalized] = _DnsEntry(
          addresses: ordered,
          fetchedAtMs: DateTime.now().millisecondsSinceEpoch,
        );
        return ordered;
      } finally {
        _inFlight.remove(normalized);
      }
    }();
    _inFlight[normalized] = fut;
    return fut;
  }

  /// Drops a cached host entry (e.g. if a cached IP fails to connect).
  void invalidate(String host) {
    _entries.remove(host.trim().toLowerCase());
  }

  void clear() {
    _entries.clear();
  }

  static List<InternetAddress> orderIpv4First(List<InternetAddress> input) {
    final ipv4 = <InternetAddress>[];
    final ipv6 = <InternetAddress>[];
    for (final addr in input) {
      if (addr.type == InternetAddressType.IPv4) {
        ipv4.add(addr);
      } else {
        ipv6.add(addr);
      }
    }
    return [...ipv4, ...ipv6];
  }
}

/// Shared, tuned `dart:io` HTTP connection pool + Dio factory with:
/// - In-app [FastDnsCache] (IPv4-first, 8-minute TTL, single-flight lookup)
/// - High-concurrency persistent Keep-Alive pooling (`maxConnectionsPerHost = 12`, `idleTimeout = 60s`)
/// - Startup DNS + TCP/TLS pre-connect warm-up overlapping with QuickJS boot
class FastHttpPool {
  FastHttpPool({
    FastDnsCache? dnsCache,
  }) : dnsCache = dnsCache ?? FastDnsCache();

  final FastDnsCache dnsCache;
  HttpClient? _sharedClient;
  bool _prewarmed = false;
  final List<WeakReference<Dio>> _boundDios = [];

  static const List<String> _dnsWarmHosts = [
    'www2.kugou.kugou.com',
    'everydayrec.service.kugou.com',
    'mobilecdn.kugou.com',
    'imge.kugou.com',
    'music.163.com',
    'interface.music.163.com',
    'u.y.qq.com',
    'c.y.qq.com',
    'm-api.ceseet.me',
    'musicserver.haitangw.cc',
    'yy.zddyr.top',
  ];

  static const List<String> _preconnectOrigins = [
    'https://m-api.ceseet.me/',
    'https://musicserver.haitangw.cc/',
  ];

  HttpClient get sharedHttpClient => _sharedClient ??= _buildHttpClient();

  HttpClient _buildHttpClient() {
    final client = HttpClient()
      ..maxConnectionsPerHost = 12
      ..idleTimeout = const Duration(seconds: 60)
      ..connectionTimeout = const Duration(seconds: 6)
      ..autoUncompress = true;

    // Plug in FastDnsCache with IPv4-first socket connection.
    // For https:// URIs, Dart's custom connectionFactory MUST explicitly upgrade the
    // TCP socket via SecureSocket.secure(raw, host: uri.host) to preserve TLS SNI & cert verification.
    client.connectionFactory = (Uri uri, String? proxyHost, int? proxyPort) async {
      // Respect system/explicit HTTP proxy if configured
      if (proxyHost != null && proxyHost.isNotEmpty) {
        return Socket.startConnect(proxyHost, proxyPort ?? 80);
      }
      final isHttps = uri.scheme == 'https';
      final port = uri.hasPort ? uri.port : (isHttps ? 443 : 80);
      final host = uri.host;

      Future<ConnectionTask<Socket>> connectTarget(Object target) async {
        final task = await Socket.startConnect(target, port);
        if (!isHttps) return task;
        return ConnectionTask.fromSocket(
          task.socket.then((raw) => SecureSocket.secure(raw, host: host)),
          task.cancel,
        );
      }

      // Localhost / IP literal: connect directly without DNS cache overhead
      if (host == '127.0.0.1' || host == 'localhost' || host == '::1') {
        return connectTarget(host);
      }
      try {
        final addrs = await dnsCache.lookup(host);
        if (addrs.isNotEmpty) {
          return await connectTarget(addrs.first);
        }
      } catch (_) {
        dnsCache.invalidate(host);
      }
      return connectTarget(host);
    };

    return client;
  }

  /// Creates a [Dio] instance backed by the shared DNS-cached, keep-alive [HttpClient].
  Dio createDio(BaseOptions options) {
    final dio = Dio(options);
    dio.httpClientAdapter = IOHttpClientAdapter(
      createHttpClient: () => sharedHttpClient,
    );
    _boundDios.removeWhere((ref) => ref.target == null);
    _boundDios.add(WeakReference(dio));
    return dio;
  }

  /// Drops cached DNS entries, closes idle Keep-Alive sockets, and
  /// rebinds all live [Dio] instances to a fresh [HttpClient] adapter.
  /// Uses graceful `close(force: false)` so active audio downloads are not abruptly severed.
  void resetConnections() {
    dnsCache.clear();
    final oldClient = _sharedClient;
    _sharedClient = null;
    try {
      oldClient?.close(force: false);
    } catch (_) {}

    _boundDios.removeWhere((ref) => ref.target == null);
    for (final ref in _boundDios) {
      final dio = ref.target;
      if (dio == null) continue;
      final oldAdapter = dio.httpClientAdapter;
      dio.httpClientAdapter = IOHttpClientAdapter(
        createHttpClient: () => sharedHttpClient,
      );
      try {
        oldAdapter.close(force: false);
      } catch (_) {}
    }
  }

  /// Fire-and-forget startup network warm-up:
  /// 1. Populates [FastDnsCache] for catalog + top LX source hosts in parallel.
  /// 2. Opens lightweight Keep-Alive TCP/TLS sessions to the highest-traffic origins so
  ///    DNS + TCP + TLS handshakes overlap with QuickJS engine initialization.
  void prewarm() {
    if (_prewarmed) return;
    _prewarmed = true;

    for (final host in _dnsWarmHosts) {
      unawaited(dnsCache.lookup(host).catchError((_) => const <InternetAddress>[]));
    }

    final client = sharedHttpClient;
    for (final rawUrl in _preconnectOrigins) {
      unawaited(() async {
        try {
          final req = await client
              .openUrl('HEAD', Uri.parse(rawUrl))
              .timeout(const Duration(seconds: 3));
          req.followRedirects = false;
          req.headers.set(HttpHeaders.connectionHeader, 'keep-alive');
          final resp = await req.close().timeout(const Duration(seconds: 3));
          // Drain response body so the TCP/TLS socket returns cleanly to the Keep-Alive pool!
          await resp.drain<void>().timeout(const Duration(seconds: 2));
        } catch (_) {
          // Best-effort warm-up; ignore offline or server-rejected HEAD
        }
      }());
    }
  }

  void close() {
    _sharedClient?.close(force: false);
    _sharedClient = null;
    dnsCache.clear();
  }
}
