import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../net/fast_http_client.dart';
import 'host_crypto.dart';

/// Host HTTP client matching `packages/shared/nodejs/request.ts`,
/// backed by [FastHttpPool] (DNS cache + IPv4-first + shared Keep-Alive connections).
class HostHttp {
  HostHttp({Dio? dio, FastHttpPool? pool})
      : _dio = dio ??
            (pool ?? FastHttpPool()).createDio(
              BaseOptions(
                connectTimeout: const Duration(milliseconds: 12000),
                receiveTimeout: const Duration(milliseconds: 15000),
                sendTimeout: const Duration(milliseconds: 12000),
                validateStatus: (_) => true,
                headers: const {
                  'User-Agent':
                      'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
                },
              ),
            );

  final Dio _dio;

  Future<Map<String, dynamic>> request(
    String url,
    Map<String, dynamic> opts, {
    CancelToken? cancelToken,
  }) async {
    final method = (opts['method']?.toString() ?? 'GET').toUpperCase();
    final timeoutMs = (opts['timeout'] is num) ? (opts['timeout'] as num).toInt() : 15000;
    final needRaw = opts['needRaw'] == true;
    final maxRedirect = opts['maxRedirect'] is num ? (opts['maxRedirect'] as num).toInt() : 5;

    final headers = <String, dynamic>{
      'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36',
    };
    if (opts['headers'] is Map) {
      for (final entry in (opts['headers'] as Map).entries) {
        if (entry.value != null) {
          headers[entry.key.toString()] = entry.value;
        }
      }
    }

    Object? data;
    String? contentType;
    if (opts['json'] != null) {
      contentType = 'application/json';
      data = jsonEncode(opts['json']);
    } else if (opts['form'] is Map) {
      contentType = 'application/x-www-form-urlencoded';
      data = _encodeForm(Map<String, dynamic>.from(opts['form'] as Map));
    } else if (opts['binary'] != null) {
      contentType = 'application/octet-stream';
      data = HostCrypto.toBytes(opts['binary']);
    } else if (opts['formdata'] is Map) {
      final formData = FormData();
      for (final entry in (opts['formdata'] as Map).entries) {
        final key = entry.key.toString();
        final val = entry.value;
        if (val is Uint8List || val is List<int>) {
          formData.files.add(
            MapEntry(
              key,
              MultipartFile.fromBytes(HostCrypto.toBytes(val), filename: key),
            ),
          );
        } else if (val != null) {
          formData.fields.add(MapEntry(key, val.toString()));
        }
      }
      data = formData;
    } else if (opts['xml'] != null) {
      contentType = 'application/xml';
      data = opts['xml'].toString();
    } else if (opts['text'] != null) {
      contentType = 'text/plain';
      data = opts['text'].toString();
    }

    final hasExplicitCt = headers.keys.any((k) => k.toLowerCase() == 'content-type');
    if (contentType != null && !hasExplicitCt) {
      headers['Content-Type'] = contentType;
    }

    Map<String, dynamic>? queryParams;
    if (opts['query'] is Map) {
      queryParams = <String, dynamic>{};
      for (final entry in (opts['query'] as Map).entries) {
        if (entry.value != null) {
          queryParams[entry.key.toString()] = entry.value.toString();
        }
      }
    }

    final resp = await _dio.request<List<int>>(
      url,
      data: data,
      queryParameters: queryParams,
      cancelToken: cancelToken,
      options: Options(
        method: method,
        headers: headers,
        responseType: ResponseType.bytes,
        followRedirects: maxRedirect > 0,
        maxRedirects: maxRedirect > 0 ? maxRedirect : 0,
        sendTimeout: Duration(milliseconds: timeoutMs),
        receiveTimeout: Duration(milliseconds: timeoutMs),
      ),
    );

    final rawBytes = Uint8List.fromList(resp.data ?? const <int>[]);
    final respHeaders = <String, dynamic>{};
    resp.headers.forEach((name, values) {
      final lower = name.toLowerCase();
      if (lower == 'set-cookie') {
        respHeaders[lower] = values;
      } else {
        respHeaders[lower] = values.join(', ');
      }
    });

    final history = <String>[
      for (final r in resp.redirects) r.location.toString(),
      resp.realUri.toString(),
    ];

    if (needRaw) {
      return {
        'statusCode': resp.statusCode ?? 0,
        'headers': respHeaders,
        'raw': rawBytes,
        'history': history,
      };
    }

    final text = utf8.decode(rawBytes, allowMalformed: true);
    dynamic body = text;
    final reqCt = headers.entries
        .where((e) => e.key.toLowerCase() == 'content-type')
        .map((e) => e.value.toString().toLowerCase())
        .firstOrNull;
    if (reqCt == null || reqCt.contains('application/json')) {
      try {
        body = jsonDecode(text);
      } catch (_) {
        // Keep text body when not JSON, matching packages/shared/nodejs/request.ts
      }
    }

    return {
      'statusCode': resp.statusCode ?? 0,
      'headers': respHeaders,
      'body': body,
      'history': history,
    };
  }

  static String _encodeForm(Map<String, dynamic> form) {
    final parts = <String>[];
    for (final entry in form.entries) {
      if (entry.value == null) continue;
      parts.add(
        '${Uri.encodeQueryComponent(entry.key)}=${Uri.encodeQueryComponent(entry.value.toString())}',
      );
    }
    return parts.join('&');
  }
}
