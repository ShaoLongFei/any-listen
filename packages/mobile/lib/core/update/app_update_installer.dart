import 'dart:io';

import 'package:flutter/services.dart';

abstract class AppUpdateInstaller {
  Future<bool> canRequestPackageInstalls();
  Future<void> openInstallPermissionSettings();
  Future<bool> installApk(String filePath);
  Future<bool> openExternalUrl(String url);
  Future<int?> getFreeDiskBytes(String dirPath);
}

class MethodChannelAppUpdateInstaller implements AppUpdateInstaller {
  MethodChannelAppUpdateInstaller({
    MethodChannel? channelOverride,
    bool? useNativeChannel,
  })  : _channel = channelOverride ?? channel,
        _useNative = useNativeChannel ?? Platform.isAndroid;

  static const MethodChannel channel =
      MethodChannel('app.koda.android/app_updater');

  final MethodChannel _channel;
  final bool _useNative;

  @override
  Future<bool> canRequestPackageInstalls() async {
    if (!_useNative) return false;
    try {
      final result =
          await _channel.invokeMethod<bool>('canRequestPackageInstalls');
      return result ?? false;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<void> openInstallPermissionSettings() async {
    if (!_useNative) return;
    try {
      await _channel.invokeMethod<void>('openInstallPermissionSettings');
    } catch (_) {}
  }

  @override
  Future<bool> installApk(String filePath) async {
    if (!_useNative) return false;
    try {
      final result = await _channel.invokeMethod<bool>(
        'installApk',
        {'filePath': filePath},
      );
      return result ?? false;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<bool> openExternalUrl(String url) async {
    if (!_useNative) return false;
    try {
      final result = await _channel.invokeMethod<bool>(
        'openExternalUrl',
        {'url': url},
      );
      return result ?? false;
    } catch (_) {
      return false;
    }
  }

  @override
  Future<int?> getFreeDiskBytes(String dirPath) async {
    if (!_useNative) return null;
    try {
      final result = await _channel.invokeMethod<num>(
        'getFreeDiskBytes',
        {'path': dirPath},
      );
      return result?.toInt();
    } catch (_) {
      return null;
    }
  }
}
