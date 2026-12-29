import 'dart:io';

import 'package:flutter/services.dart';

import 'download_service.dart';

/// Dart bridge to Android's native `DownloadForegroundService` (`dataSync`).
///
/// Degrades gracefully to safe no-ops on non-Android platforms, unit tests,
/// missing plugins, or when `POST_NOTIFICATIONS` / background start is denied.
class DownloadForegroundBridge implements DownloadForegroundNotifier {
  DownloadForegroundBridge({
    MethodChannel? channelOverride,
    bool? isAndroidOverride,
  })  : _channel = channelOverride ?? channel,
        _isAndroid = isAndroidOverride ?? Platform.isAndroid {
    if (_isAndroid) {
      _channel.setMethodCallHandler(_handleNativeCall);
    }
  }

  static const String channelName = 'com.anylisten.android/download_fg';
  static const MethodChannel channel = MethodChannel(channelName);

  final MethodChannel _channel;
  final bool _isAndroid;
  void Function()? _onPauseAll;

  Future<dynamic> _handleNativeCall(MethodCall call) async {
    if (call.method == 'onPauseAllRequested') {
      _onPauseAll?.call();
    }
    return null;
  }

  @override
  Future<void> startOrUpdate({
    required int activeCount,
    required int completedCount,
    required int totalCount,
    required int percent,
    required String currentTitle,
  }) async {
    if (!_isAndroid) return;
    if (activeCount <= 0) {
      await stop();
      return;
    }
    try {
      await _channel.invokeMethod<void>(
        'startOrUpdate',
        <String, dynamic>{
          'activeCount': activeCount,
          'completedCount': completedCount,
          'totalCount': totalCount,
          'percent': percent.clamp(0, 100),
          'currentTitle': currentTitle,
        },
      );
    } on MissingPluginException {
      // Safe no-op in tests or environments without the native plugin.
    } on PlatformException {
      // Never crash when POST_NOTIFICATIONS is denied or OS restricts FGS.
    }
  }

  @override
  Future<void> stop() async {
    if (!_isAndroid) return;
    try {
      await _channel.invokeMethod<void>('stop');
    } on MissingPluginException {
      // Safe no-op in tests or environments without the native plugin.
    } on PlatformException {
      // Ignore native teardown failures safely.
    }
  }

  /// Queries available bytes on the filesystem backing [path] via native `StatFs`.
  /// Returns `null` on non-Android platforms or if the native call fails.
  Future<int?> getFreeDiskBytes(String path) async {
    if (!_isAndroid || path.trim().isEmpty) return null;
    try {
      final result = await _channel.invokeMethod<dynamic>(
        'getFreeDiskBytes',
        <String, dynamic>{'path': path},
      );
      if (result is int) {
        return result >= 0 ? result : null;
      }
      if (result is num) {
        final bytes = result.toInt();
        return bytes >= 0 ? bytes : null;
      }
      return null;
    } on MissingPluginException {
      return null;
    } on PlatformException {
      return null;
    }
  }

  @override
  void setPauseAllHandler(void Function() onPauseAll) {
    _onPauseAll = onPauseAll;
  }

  void dispose() {
    _onPauseAll = null;
    if (_isAndroid) {
      _channel.setMethodCallHandler(null);
    }
  }
}
