import 'dart:io';

import 'package:flutter/services.dart';

import '../storage/mobile_database.dart';

class BackgroundKeepAliveStatus {
  const BackgroundKeepAliveStatus({
    required this.supported,
    required this.notificationGranted,
    required this.ignoringBatteryOptimizations,
    required this.isHyperOsOrMiui,
    this.manufacturer = '',
    this.sdkInt = 0,
  });

  static const BackgroundKeepAliveStatus unsupported = BackgroundKeepAliveStatus(
    supported: false,
    notificationGranted: true,
    ignoringBatteryOptimizations: true,
    isHyperOsOrMiui: false,
  );

  final bool supported;
  final bool notificationGranted;
  final bool ignoringBatteryOptimizations;
  final bool isHyperOsOrMiui;
  final String manufacturer;
  final int sdkInt;

  static BackgroundKeepAliveStatus fromMap(Map<dynamic, dynamic> raw) {
    return BackgroundKeepAliveStatus(
      supported: true,
      notificationGranted: raw['notificationGranted'] == true,
      ignoringBatteryOptimizations: raw['ignoringBatteryOptimizations'] == true,
      isHyperOsOrMiui: raw['isHyperOsOrMiui'] == true,
      manufacturer: raw['manufacturer']?.toString() ?? '',
      sdkInt: raw['sdkInt'] is num ? (raw['sdkInt'] as num).toInt() : 0,
    );
  }
}

class BackgroundKeepAliveService {
  BackgroundKeepAliveService({
    MethodChannel? channelOverride,
    bool? useNativeChannel,
  })  : _channel = channelOverride ?? channel,
        _useNative = useNativeChannel ?? Platform.isAndroid;

  static const MethodChannel channel = MethodChannel('com.anylisten.android/keepalive');
  static const String _promptedSettingKey = 'notif_perm_prompted_v1';

  static final BackgroundKeepAliveService instance = BackgroundKeepAliveService();

  final MethodChannel _channel;
  final bool _useNative;
  bool _promptInFlight = false;

  Future<BackgroundKeepAliveStatus> getStatus() async {
    if (!_useNative) return BackgroundKeepAliveStatus.unsupported;
    try {
      final raw = await _channel.invokeMapMethod<dynamic, dynamic>('getStatus');
      if (raw != null && raw.isNotEmpty) {
        return BackgroundKeepAliveStatus.fromMap(raw);
      }
    } catch (_) {}
    return BackgroundKeepAliveStatus.unsupported;
  }

  Future<bool> requestNotificationPermission() async {
    if (!_useNative) return true;
    try {
      final granted = await _channel.invokeMethod<bool>('requestNotificationPermission');
      return granted == true;
    } catch (_) {
      return false;
    }
  }

  Future<bool> openNotificationSettings() async {
    if (!_useNative) return false;
    try {
      final ok = await _channel.invokeMethod<bool>('openNotificationSettings');
      return ok == true;
    } catch (_) {
      return false;
    }
  }

  Future<bool> requestIgnoreBatteryOptimizations() async {
    if (!_useNative) return false;
    try {
      final ok = await _channel.invokeMethod<bool>('requestIgnoreBatteryOptimizations');
      return ok == true;
    } catch (_) {
      return false;
    }
  }

  Future<bool> openOemBatterySettings() async {
    if (!_useNative) return false;
    try {
      final ok = await _channel.invokeMethod<bool>('openOemBatterySettings');
      return ok == true;
    } catch (_) {
      return false;
    }
  }

  /// Requests Android 13+ notification permission at most once per install when the user
  /// starts playback, so lock-screen media controls appear without nagging on every tap.
  Future<void> promptNotificationOnceIfNeeded(MobileDatabase db) async {
    if (!_useNative || _promptInFlight) return;
    if (db.getSetting(_promptedSettingKey) == '1') return;
    _promptInFlight = true;
    try {
      final status = await getStatus();
      db.setSetting(_promptedSettingKey, '1');
      if (status.supported && !status.notificationGranted) {
        await requestNotificationPermission();
      }
    } catch (_) {
      // Never block playback if permission request fails
    } finally {
      _promptInFlight = false;
    }
  }
}
