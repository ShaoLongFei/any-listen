import 'dart:async';
import 'dart:io';

import 'package:dio/dio.dart';

import '../storage/mobile_database.dart';

/// Translates low-level Dart, Dio, QuickJS, and native player exceptions into
/// concise, user-friendly Chinese messages so raw stack traces or English code
/// errors never leak into the UI.
class FriendlyError {
  const FriendlyError._();

  static const String defaultFallback = '加载失败，请稍后重试';

  /// Records the full underlying [error] into local diagnostic logs (when [db]
  /// is available) and returns a safe, user-friendly message for UI display.
  static String report(
    Object? error, {
    required String scope,
    MobileDatabase? db,
    String fallback = defaultFallback,
  }) {
    if (db != null && error != null) {
      try {
        db.appendLog('error', '[$scope] $error');
      } catch (_) {}
    }
    return message(error, fallback: fallback);
  }

  /// Maps any [error] into a safe user-facing Chinese message.
  ///
  /// Uses a strict allowlist strategy: unknown/unrecognized low-level error
  /// strings always collapse to [fallback] instead of being echoed verbatim.
  static String message(
    Object? error, {
    String fallback = defaultFallback,
  }) {
    if (error == null) return fallback;

    if (error is TimeoutException) {
      return '请求超时，请检查网络后重试';
    }
    if (error is SocketException) {
      return '网络连接异常，请检查网络后重试';
    }
    if (error is HandshakeException || error is TlsException) {
      return '网络安全连接失败，请检查网络环境';
    }
    if (error is HttpException) {
      return '网络请求失败，请稍后重试';
    }
    if (error is FileSystemException) {
      return '文件读写失败，请检查存储权限或剩余空间';
    }
    if (error is DioException) {
      return _fromDio(error, fallback: fallback);
    }

    return _fromRawString(error.toString(), fallback: fallback);
  }

  static String _fromDio(
    DioException error, {
    required String fallback,
  }) {
    switch (error.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
      case DioExceptionType.transformTimeout:
        return '请求超时，请检查网络后重试';
      case DioExceptionType.connectionError:
        return '网络连接异常，请检查网络后重试';
      case DioExceptionType.badCertificate:
        return '网络安全连接失败，请检查网络环境';
      case DioExceptionType.cancel:
        return '请求已取消';
      case DioExceptionType.badResponse:
        return _fromHttpStatus(error.response?.statusCode, fallback: fallback);
      case DioExceptionType.unknown:
        final inner = error.error;
        if (inner != null && !identical(inner, error)) {
          final mapped = message(inner, fallback: '');
          if (mapped.isNotEmpty) return mapped;
        }
        return _fromRawString(error.message ?? '', fallback: '网络连接异常，请检查网络后重试');
    }
  }

  static String _fromHttpStatus(
    int? status, {
    required String fallback,
  }) {
    if (status == null) return fallback;
    if (status == 429) return '请求过于频繁，请稍后再试';
    if (status == 401 || status == 403) return '当前资源暂不可访问，请稍后重试';
    if (status == 404) return '请求的内容不存在或已下架';
    if (status >= 500) return '当前平台服务繁忙，请稍后重试';
    return '服务响应异常，请稍后重试';
  }

  static final RegExp _httpStatusRegex = RegExp(
    r'(?:http|status(?:\s+code)?(?:\s+of)?)\s*[:=]?\s*([45]\d{2})\b',
    caseSensitive: false,
  );

  static String _fromRawString(
    String raw, {
    required String fallback,
  }) {
    final cleaned = raw.trim();
    if (cleaned.isEmpty) return fallback;

    // Preserve already-friendly Chinese domain messages (and strip Dart's
    // "Exception: " prefix if present) when they contain no technical noise.
    final stripped = cleaned.replaceFirst(RegExp(r'^Exception:\s*'), '').trim();
    if (stripped.contains('暂无可用音源')) {
      return '该歌曲暂无可用音源';
    }
    if (stripped.contains('暂时没有找到合适的漫游歌曲')) {
      return '暂时没有找到合适的漫游歌曲，请稍后重试';
    }
    if (_isAlreadyFriendlyChinese(stripped)) {
      return stripped;
    }

    final lower = stripped.toLowerCase();

    // 1. Timeout
    if (lower.contains('timeoutexception') ||
        lower.contains('timed out') ||
        lower.contains('timeout') ||
        lower.contains('etimedout') ||
        lower.contains('future not completed') ||
        lower.contains('deadline')) {
      return '请求超时，请检查网络后重试';
    }

    // 2. Network / DNS / Socket / TLS
    if (lower.contains('socketexception') ||
        lower.contains('failed host lookup') ||
        lower.contains('network is unreachable') ||
        lower.contains('no address associated') ||
        lower.contains('dns returned no addresses') ||
        lower.contains('connection refused') ||
        lower.contains('connection reset') ||
        lower.contains('connection closed') ||
        lower.contains('connection abort') ||
        lower.contains('broken pipe') ||
        lower.contains('enotfound') ||
        lower.contains('econnrefused') ||
        lower.contains('econnreset') ||
        lower.contains('enetunreach') ||
        lower.contains('unable to connect') ||
        lower.contains('network error') ||
        lower.contains('dioexception')) {
      return '网络连接异常，请检查网络后重试';
    }

    if (lower.contains('handshake') ||
        lower.contains('certificate') ||
        lower.contains('tlsexception') ||
        lower.contains('ssl')) {
      return '网络安全连接失败，请检查网络环境';
    }

    // 3. HTTP status codes embedded in JS/Dart error strings
    final statusMatch = _httpStatusRegex.firstMatch(lower);
    if (statusMatch != null) {
      final code = int.tryParse(statusMatch.group(1)!);
      return _fromHttpStatus(code, fallback: fallback);
    }
    if (lower.contains('too many requests')) {
      return '请求过于频繁，请稍后再试';
    }

    // 4. Audio resolver / stream / playback errors
    if (lower.contains('no eligible audio source') ||
        lower.contains('invalid url returned') ||
        lower.contains('unsupported audio url') ||
        lower.contains('invalid mime') ||
        lower.contains('audio response too short') ||
        lower.contains('unrecognized media prefix') ||
        lower.contains('empty audio stream')) {
      return '该歌曲暂时无法播放，请换一首或稍后重试';
    }

    if (lower.contains('exoplaybackexception') ||
        lower.contains('mediacodec') ||
        lower.contains('playback error') ||
        lower.contains('source error') ||
        lower.contains('decoder')) {
      return '音频加载失败，请检查网络后重试';
    }

    // 5. Storage / export errors
    if (lower.contains('permission denied') ||
        lower.contains('operation not permitted') ||
        lower.contains('filesystemexception') ||
        lower.contains('no space left') ||
        lower.contains('read-only file system')) {
      return '文件写入失败，请检查存储权限或剩余空间';
    }

    // 6. Strict fallback: never echo unknown raw/English/code/JS errors to UI.
    return fallback;
  }

  /// Checks whether [text] is already one of our short, human-readable Chinese
  /// messages (e.g. passed through a state field into a view layer) without
  /// containing English identifiers, code tokens, URLs, or stack traces.
  static bool _isAlreadyFriendlyChinese(String text) {
    if (text.isEmpty || text.length > 48 || text.contains('\n')) return false;
    final hasChinese = RegExp(r'[\u4e00-\u9fff]').hasMatch(text);
    if (!hasChinese) return false;
    // Reject anything with English words/identifiers, URLs, or code punctuation.
    if (RegExp(r'[A-Za-z_]{2,}|://|[{}<>\[\]\\]').hasMatch(text)) {
      return false;
    }
    return true;
  }
}
