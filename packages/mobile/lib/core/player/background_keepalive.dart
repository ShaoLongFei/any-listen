import 'dart:io';

import 'package:flutter/services.dart';

import '../storage/mobile_database.dart';

enum NotificationPermissionOutcome {
  granted,
  denied,
  permanentlyDenied,
  unsupported,
}

enum AndroidOemFamily {
  xiaomi,
  huawei,
  honor,
  oppo,
  vivo,
  samsung,
  meizu,
  asus,
  standard,
}

extension AndroidOemFamilyCopy on AndroidOemFamily {
  static AndroidOemFamily parse(String? raw, {bool fallbackXiaomi = false}) {
    switch (raw?.trim().toLowerCase()) {
      case 'xiaomi':
        return AndroidOemFamily.xiaomi;
      case 'huawei':
        return AndroidOemFamily.huawei;
      case 'honor':
        return AndroidOemFamily.honor;
      case 'oppo':
        return AndroidOemFamily.oppo;
      case 'vivo':
        return AndroidOemFamily.vivo;
      case 'samsung':
        return AndroidOemFamily.samsung;
      case 'meizu':
        return AndroidOemFamily.meizu;
      case 'asus':
        return AndroidOemFamily.asus;
      case 'standard':
        return AndroidOemFamily.standard;
      default:
        return fallbackXiaomi ? AndroidOemFamily.xiaomi : AndroidOemFamily.standard;
    }
  }

  bool get hasOemBatterySettings => this != AndroidOemFamily.standard;

  String get policyTitle {
    switch (this) {
      case AndroidOemFamily.xiaomi:
        return '小米 / HyperOS 省电策略';
      case AndroidOemFamily.huawei:
        return '华为 / HarmonyOS 应用启动管理';
      case AndroidOemFamily.honor:
        return '荣耀 / MagicOS 应用启动管理';
      case AndroidOemFamily.oppo:
        return 'OPPO / 一加 / 真我 耗电管理';
      case AndroidOemFamily.vivo:
        return 'vivo / iQOO 后台高耗电管理';
      case AndroidOemFamily.samsung:
        return '三星 / One UI 电池设置';
      case AndroidOemFamily.meizu:
        return '魅族 / Flyme 后台管理';
      case AndroidOemFamily.asus:
        return '华硕 后台自启动管理';
      case AndroidOemFamily.standard:
        return '系统电池管理';
    }
  }

  String get policySubtitle {
    switch (this) {
      case AndroidOemFamily.xiaomi:
        return '建议前往设为「无限制」，防止锁屏被系统冻结或杀后台';
      case AndroidOemFamily.huawei:
        return '建议关闭「自动管理」并开启「允许后台活动」';
      case AndroidOemFamily.honor:
        return '建议关闭「自动管理」并开启「允许后台活动」';
      case AndroidOemFamily.oppo:
        return '建议在耗电管理中开启「允许完全后台行为」';
      case AndroidOemFamily.vivo:
        return '建议在电池设置中开启「允许后台高耗电」';
      case AndroidOemFamily.samsung:
        return '建议在应用电池中设为「不受限制」，勿加入深度休眠';
      case AndroidOemFamily.meizu:
        return '建议设为「允许后台运行」以保持锁屏播放';
      case AndroidOemFamily.asus:
        return '建议开启自启动并设为不受电池限制';
      case AndroidOemFamily.standard:
        return '在系统电池设置中保持不受限制';
    }
  }
}

class BackgroundKeepAliveStatus {
  const BackgroundKeepAliveStatus({
    required this.supported,
    required this.notificationGranted,
    required this.ignoringBatteryOptimizations,
    required this.isHyperOsOrMiui,
    this.oemFamily = AndroidOemFamily.standard,
    this.manufacturer = '',
    this.brand = '',
    this.sdkInt = 0,
  });

  static const BackgroundKeepAliveStatus unsupported = BackgroundKeepAliveStatus(
    supported: false,
    notificationGranted: true,
    ignoringBatteryOptimizations: true,
    isHyperOsOrMiui: false,
    oemFamily: AndroidOemFamily.standard,
  );

  final bool supported;
  final bool notificationGranted;
  final bool ignoringBatteryOptimizations;
  final bool isHyperOsOrMiui;
  final AndroidOemFamily oemFamily;
  final String manufacturer;
  final String brand;
  final int sdkInt;

  bool get hasOemBatterySettings => oemFamily.hasOemBatterySettings;
  String get oemPolicyTitle => oemFamily.policyTitle;
  String get oemPolicySubtitle => oemFamily.policySubtitle;

  static BackgroundKeepAliveStatus fromMap(Map<dynamic, dynamic> raw) {
    final fallbackXiaomi = raw['isHyperOsOrMiui'] == true;
    final family = AndroidOemFamilyCopy.parse(
      raw['oemFamily']?.toString(),
      fallbackXiaomi: fallbackXiaomi,
    );
    return BackgroundKeepAliveStatus(
      supported: true,
      notificationGranted: raw['notificationGranted'] == true,
      ignoringBatteryOptimizations: raw['ignoringBatteryOptimizations'] == true,
      isHyperOsOrMiui: family == AndroidOemFamily.xiaomi || fallbackXiaomi,
      oemFamily: family,
      manufacturer: raw['manufacturer']?.toString() ?? '',
      brand: raw['brand']?.toString() ?? '',
      sdkInt: raw['sdkInt'] is num ? (raw['sdkInt'] as num).toInt() : 0,
    );
  }
}

class BackgroundKeepAliveService {
  BackgroundKeepAliveService({
    MethodChannel? channelOverride,
    bool? useNativeChannel,
    this.onPromptIntroConsent,
    this.onPromptOemGuide,
    this.isForegroundCheck,
  })  : _channel = channelOverride ?? channel,
        _useNative = useNativeChannel ?? Platform.isAndroid;

  static const MethodChannel channel = MethodChannel('com.anylisten.android/keepalive');
  static const String _promptedSettingKey = 'notif_perm_prompted_v1';
  static const String onboardingSettingKey = 'keepalive_onboarding_v1';

  static final BackgroundKeepAliveService instance = BackgroundKeepAliveService();

  final MethodChannel _channel;
  final bool _useNative;
  bool _promptInFlight = false;

  /// Optional pre-flight consent dialog shown BEFORE firing any system permission dialogs,
  /// explaining what permissions will be requested and why. Returns `true` if the user
  /// agreed to proceed, `false` to skip onboarding without popping system dialogs.
  Future<bool> Function(BackgroundKeepAliveStatus status)? onPromptIntroConsent;

  /// Optional UI hook presented as Step 3 of automatic chained onboarding on OEM ROMs
  /// (Xiaomi/HyperOS, Huawei/HarmonyOS, Honor/MagicOS, OPPO/OnePlus/Realme, vivo/iQOO,
  /// Samsung/One UI, Meizu/Flyme, ASUS). Returns `true` if the user tapped "前往设置".
  Future<bool> Function(BackgroundKeepAliveStatus status)? onPromptOemGuide;

  /// Optional foreground predicate so locked-screen / Bluetooth background starts do not
  /// consume the one-time interactive onboarding while no UI is visible.
  bool Function()? isForegroundCheck;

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

  Future<NotificationPermissionOutcome> requestNotificationPermission() async {
    if (!_useNative) return NotificationPermissionOutcome.granted;
    try {
      final raw = await _channel.invokeMethod<dynamic>('requestNotificationPermission');
      if (raw == true || raw == 'granted') return NotificationPermissionOutcome.granted;
      if (raw == 'permanently_denied') return NotificationPermissionOutcome.permanentlyDenied;
      if (raw == 'unsupported') return NotificationPermissionOutcome.unsupported;
      return NotificationPermissionOutcome.denied;
    } catch (_) {
      return NotificationPermissionOutcome.denied;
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

  Future<bool> requestIgnoreBatteryOptimizations({
    bool openSettingsIfGranted = true,
  }) async {
    if (!_useNative) return false;
    try {
      final ok = await _channel.invokeMethod<bool>(
        'requestIgnoreBatteryOptimizations',
        <String, dynamic>{'openSettingsIfGranted': openSettingsIfGranted},
      );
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

  /// Explicitly stops Android's foreground media service and releases AudioService's
  /// PARTIAL_WAKE_LOCK when playback stops or the 30-minute pause timeout expires.
  Future<void> releaseForegroundService() async {
    if (!_useNative) return;
    try {
      await _channel.invokeMethod<bool>('releaseForegroundService');
    } catch (_) {}
  }

  /// Requests Android 13+ notification permission at most once per install.
  Future<void> promptNotificationOnceIfNeeded(MobileDatabase db) async {
    if (!_useNative || _promptInFlight) return;
    if (db.getSetting(_promptedSettingKey) == '1') return;
    _promptInFlight = true;
    try {
      final status = await getStatus();
      if (!status.supported) return;
      db.setSetting(_promptedSettingKey, '1');
      if (status.sdkInt >= 33 && !status.notificationGranted) {
        await requestNotificationPermission();
      }
    } catch (_) {
      // Never block playback if permission request fails
    } finally {
      _promptInFlight = false;
    }
  }

  /// Runs the automatic chained keep-alive onboarding at most once per install while in
  /// foreground:
  ///   0. Pre-flight consent dialog explaining why these permissions are needed (if registered)
  ///   1. System notification permission dialog (Android 13+, if not yet granted)
  ///   2. System "ignore battery optimizations" dialog (awaiting user choice, if not whitelisted)
  ///   3. Multi-OEM battery policy guide (for Xiaomi/Huawei/Honor/OPPO/vivo/Samsung/Meizu/ASUS)
  Future<void> runAutoOnboardingOnceIfNeeded(MobileDatabase db) async {
    if (!_useNative || _promptInFlight) return;
    if (db.getSetting(onboardingSettingKey) == '1') return;
    if (isForegroundCheck != null && !isForegroundCheck!()) return;

    _promptInFlight = true;
    try {
      var status = await getStatus();
      if (!status.supported) return;

      final needsNotif = status.sdkInt >= 33 && !status.notificationGranted;
      final needsBattery = !status.ignoringBatteryOptimizations;
      final needsOem = status.hasOemBatterySettings;

      // Mark prompted once we actually evaluate in foreground so we never nag repeatedly.
      db.setSetting(onboardingSettingKey, '1');
      db.setSetting(_promptedSettingKey, '1');

      if (!needsNotif && !needsBattery && !needsOem) {
        return;
      }

      // Step 0: Show clear explanation & ask user consent before firing any system dialogs.
      if (onPromptIntroConsent != null) {
        if (isForegroundCheck != null && !isForegroundCheck!()) return;
        final agreed = await onPromptIntroConsent!(status);
        if (!agreed) return;
      }

      // If Step 1 & Step 2 are already granted and only OEM settings remain, jump directly
      // after the user consented in Step 0 instead of showing a second redundant dialog.
      if (!needsNotif && !needsBattery && needsOem) {
        await openOemBatterySettings();
        return;
      }

      // Step 1: Notification permission (Android 13+)
      if (needsNotif) {
        await requestNotificationPermission();
        status = await getStatus();
      }

      // Step 2: System battery optimization whitelist (waits for dialog result)
      if (!status.ignoringBatteryOptimizations) {
        await requestIgnoreBatteryOptimizations(openSettingsIfGranted: false);
        status = await getStatus();
      }

      // Step 3: OEM-specific power policy guide (all major Chinese/global OEM ROMs)
      if (status.hasOemBatterySettings && onPromptOemGuide != null) {
        if (isForegroundCheck == null || isForegroundCheck!()) {
          final shouldOpen = await onPromptOemGuide!(status);
          if (shouldOpen) {
            await openOemBatterySettings();
          }
        }
      }
    } catch (_) {
      // Never block playback if onboarding or platform channel fails
    } finally {
      _promptInFlight = false;
    }
  }
}
