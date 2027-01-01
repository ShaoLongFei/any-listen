import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:crypto/crypto.dart' as crypto;
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:path/path.dart' as p;

import '../diagnostics/crash_diagnostics.dart';
import '../net/network_probe.dart';
import '../storage/mobile_database.dart';
import 'app_update_installer.dart';
import 'app_update_models.dart';

class AppUpdateService {
  AppUpdateService({
    required this.db,
    required this.updatesDir,
    required this.installer,
    required Future<CrashBuildInfo> Function() getBuildInfo,
    required NetworkTransport Function() getTransport,
    Dio? dio,
    this.manifestUrl = kDefaultAndroidUpdateManifestUrl,
    this.allowedHost = kDefaultAllowedUpdateHost,
    this.allowedPathPrefix = kDefaultAllowedUpdatePathPrefix,
    this.allowHttpForTesting = false,
    this.checkThrottle = const Duration(hours: 12),
    this.maxNetworkRetries = 2,
    this.maxShaMismatchRetries = 2,
    this.retryBackoffs = const [Duration(seconds: 5), Duration(seconds: 15)],
    this.shaMismatchBackoff = const Duration(seconds: 1),
    Future<String?> Function()? loadBundledChangelogRaw,
    this.onLog,
  })  : _getBuildInfo = getBuildInfo,
        _getTransport = getTransport,
        _loadBundledChangelogRaw = loadBundledChangelogRaw,
        _dio = dio ??
            Dio(
              BaseOptions(
                connectTimeout: const Duration(seconds: 10),
                receiveTimeout: const Duration(seconds: 30),
                sendTimeout: const Duration(seconds: 10),
                followRedirects: true,
                maxRedirects: 5,
              ),
            ) {
    final autoEnabled = db.getSetting(_kSettingAutoDownload) != '0';
    state = ValueNotifier<AppUpdateSnapshot>(
      AppUpdateSnapshot(autoDownloadEnabled: autoEnabled),
    );
  }

  static const String _kSettingAutoDownload = 'app_update_auto_download';
  static const String _kSettingLastCheckMs = 'app_update_last_check_ms';
  static const String _kSettingSkippedVersion = 'app_update_skipped_version_code';
  static const String _kSettingManifestCache = 'app_update_manifest_cache';
  static const String _kSettingChangelogCache = 'app_update_changelog_cache';
  static const String _kBundledChangelogAsset = 'assets/releases/changelog.json';
  static const int _kMinFreeSpaceMarginBytes = 80 * 1024 * 1024; // 80 MiB
  static final RegExp _versionCodeInFileRe =
      RegExp(r'-b(\d+)-arm64\.apk(?:\.part)?$');

  final MobileDatabase db;
  final Directory updatesDir;
  final AppUpdateInstaller installer;
  final Future<CrashBuildInfo> Function() _getBuildInfo;
  final NetworkTransport Function() _getTransport;
  final Dio _dio;
  final String manifestUrl;
  final String allowedHost;
  final String allowedPathPrefix;
  final bool allowHttpForTesting;
  final Duration checkThrottle;
  final int maxNetworkRetries;
  final int maxShaMismatchRetries;
  final List<Duration> retryBackoffs;
  final Duration shaMismatchBackoff;
  final Future<String?> Function()? _loadBundledChangelogRaw;
  final void Function(String level, String message)? onLog;

  late final ValueNotifier<AppUpdateSnapshot> state;

  bool Function()? isForegroundCheck;
  Future<void> Function(AppUpdateManifest manifest, String apkPath)?
      onSilentReadyToPrompt;

  /// Returns `true` if the user agreed to open system settings for install permission,
  /// or `false` if the user cancelled so pending auto-install on resume is cleared.
  Future<bool> Function(AppUpdateManifest manifest)? onInstallPermissionRequired;

  Future<_DownloadCompletion?>? _activeDownloadFuture;
  Future<void>? _activeManualCheckFuture;
  CancelToken? _activeCancelToken;
  bool _userCancelled = false;
  AppUpdateMode _activeMode = AppUpdateMode.silent;
  bool _checkingSilentManifest = false;
  bool _disposed = false;

  int? _promptedVersionCodeThisSession;
  AppUpdateManifest? _pendingSilentPromptManifest;
  String? _pendingSilentPromptApkPath;

  AppUpdateManifest? _pendingManualInstallManifest;
  String? _pendingManualInstallApkPath;

  AppUpdateManifest? _pendingPermissionManifest;
  String? _pendingPermissionApkPath;

  bool get autoDownloadEnabled => db.getSetting(_kSettingAutoDownload) != '0';

  int? get skippedVersionCode =>
      int.tryParse(db.getSetting(_kSettingSkippedVersion) ?? '');

  void setAutoDownloadEnabled(bool enabled) {
    db.setSetting(_kSettingAutoDownload, enabled ? '1' : '0');
    _emit(state.value.copyWith(autoDownloadEnabled: enabled));
  }

  void skipVersion(int versionCode) {
    db.setSetting(_kSettingSkippedVersion, versionCode.toString());
    if (_pendingSilentPromptManifest?.versionCode == versionCode) {
      _pendingSilentPromptManifest = null;
      _pendingSilentPromptApkPath = null;
    }
    _promptedVersionCodeThisSession = versionCode;
  }

  void deferPromptForSession() {
    final code = state.value.manifest?.versionCode ??
        _pendingSilentPromptManifest?.versionCode;
    if (code != null) {
      _promptedVersionCodeThisSession = code;
    }
    _pendingSilentPromptManifest = null;
    _pendingSilentPromptApkPath = null;
  }

  File apkFileFor(AppUpdateManifest manifest) {
    final safeVersion =
        manifest.versionName.replaceAll(RegExp(r'[^0-9A-Za-z._-]'), '_');
    return File(
      p.join(
        updatesDir.path,
        'koda-v$safeVersion-b${manifest.versionCode}-arm64.apk',
      ),
    );
  }

  File partFileFor(AppUpdateManifest manifest) =>
      File('${apkFileFor(manifest).path}.part');

  Future<void> runSilentCheckIfNeeded({bool force = false}) async {
    if (_disposed) return;
    // Never race with an active manual check or active download.
    if (_activeManualCheckFuture != null) return;
    if (_activeDownloadFuture != null) {
      await _activeDownloadFuture;
      return;
    }
    if (_checkingSilentManifest) return;

    final buildInfo = await _getBuildInfo();
    if (_disposed || _activeManualCheckFuture != null) return;

    await _cleanupInstalledOrObsoleteFiles(buildInfo.versionCode);

    if (_activeDownloadFuture != null) {
      await _activeDownloadFuture;
      return;
    }

    final cachedManifest = _readCachedManifest();
    final skipped = skippedVersionCode;
    final hasCachedNewer =
        cachedManifest != null && cachedManifest.isNewerThan(buildInfo.versionCode);
    final hasUnpromptedReadyApk = hasCachedNewer &&
        skipped != cachedManifest.versionCode &&
        _promptedVersionCodeThisSession != cachedManifest.versionCode &&
        apkFileFor(cachedManifest).existsSync();
    final hasActionablePart =
        autoDownloadEnabled && _hasActionablePartNewerThan(buildInfo.versionCode, skipped);

    if (_getTransport() == NetworkTransport.offline) {
      if (hasUnpromptedReadyApk &&
          await _verifyFileIntegrity(
            apkFileFor(cachedManifest),
            cachedManifest.apk.sizeBytes,
            cachedManifest.apk.sha256,
          )) {
        final apkPath = apkFileFor(cachedManifest).path;
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.readyToInstall,
            mode: AppUpdateMode.silent,
            manifest: cachedManifest,
            downloadedBytes: cachedManifest.apk.sizeBytes,
            totalBytes: cachedManifest.apk.sizeBytes,
            readyApkPath: apkPath,
            clearErrorKind: true,
            clearErrorMessage: true,
          ),
        );
        await _promptSilentIfForeground(cachedManifest, apkPath);
      }
      return;
    }

    if (!force && !hasActionablePart && !hasUnpromptedReadyApk) {
      final lastCheckMs =
          int.tryParse(db.getSetting(_kSettingLastCheckMs) ?? '') ?? 0;
      final nowMs = DateTime.now().millisecondsSinceEpoch;
      if (lastCheckMs > 0 &&
          nowMs - lastCheckMs < checkThrottle.inMilliseconds) {
        return;
      }
    }

    _checkingSilentManifest = true;
    AppUpdateManifest? manifest;
    try {
      manifest = await _fetchManifest(silent: true);
    } finally {
      _checkingSilentManifest = false;
    }
    if (_disposed || manifest == null || _activeManualCheckFuture != null) {
      return;
    }

    db.setSetting(
      _kSettingLastCheckMs,
      DateTime.now().millisecondsSinceEpoch.toString(),
    );

    if (!manifest.isNewerThan(buildInfo.versionCode)) {
      await _cleanupInstalledOrObsoleteFiles(buildInfo.versionCode);
      return;
    }

    db.setSetting(_kSettingManifestCache, jsonEncode(manifest.toJson()));

    if (skippedVersionCode == manifest.versionCode) {
      return;
    }

    if (_activeDownloadFuture != null) {
      await _activeDownloadFuture;
      return;
    }
    await _cleanupFilesOtherThan(manifest.versionCode);

    final apkFile = apkFileFor(manifest);
    if (apkFile.existsSync() &&
        await _verifyFileIntegrity(
          apkFile,
          manifest.apk.sizeBytes,
          manifest.apk.sha256,
        )) {
      if (_disposed || _activeManualCheckFuture != null) return;
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.readyToInstall,
          mode: AppUpdateMode.silent,
          manifest: manifest,
          downloadedBytes: manifest.apk.sizeBytes,
          totalBytes: manifest.apk.sizeBytes,
          readyApkPath: apkFile.path,
          clearErrorKind: true,
          clearErrorMessage: true,
          clearStatusMessage: true,
        ),
      );
      await _promptSilentIfForeground(manifest, apkFile.path);
      return;
    }

    if (!autoDownloadEnabled) {
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.available,
          mode: AppUpdateMode.silent,
          manifest: manifest,
          totalBytes: manifest.apk.sizeBytes,
          clearErrorKind: true,
          clearErrorMessage: true,
        ),
      );
      return;
    }

    await _startOrJoinDownload(manifest, mode: AppUpdateMode.silent);
  }

  Future<void> checkAndDownloadManually() {
    if (_disposed) return Future.value();

    // Single-flight promotion: if a silent download is already actively streaming,
    // promote it to manual mode seamlessly without duplicating the HTTP stream!
    if (_activeDownloadFuture != null) {
      _activeMode = AppUpdateMode.manual;
      _emit(
        state.value.copyWith(
          mode: AppUpdateMode.manual,
          clearErrorKind: true,
          clearErrorMessage: true,
        ),
      );
      return _activeDownloadFuture!.then((_) {});
    }

    // Deduplicate rapid double-taps on "检查更新".
    if (_activeManualCheckFuture != null) {
      return _activeManualCheckFuture!;
    }

    final future = _runManualCheck();
    _activeManualCheckFuture = future;
    return future.whenComplete(() {
      if (identical(_activeManualCheckFuture, future)) {
        _activeManualCheckFuture = null;
      }
    });
  }

  Future<void> _runManualCheck() async {
    final buildInfo = await _getBuildInfo();
    if (_disposed) return;

    await _cleanupInstalledOrObsoleteFiles(buildInfo.versionCode);

    // Re-check in case a silent download started while awaiting buildInfo.
    if (_activeDownloadFuture != null) {
      _activeMode = AppUpdateMode.manual;
      _emit(
        state.value.copyWith(
          mode: AppUpdateMode.manual,
          clearErrorKind: true,
          clearErrorMessage: true,
        ),
      );
      await _activeDownloadFuture;
      return;
    }

    _emit(
      state.value.copyWith(
        stage: AppUpdateStage.checking,
        mode: AppUpdateMode.manual,
        statusMessage: '正在检查更新…',
        clearErrorKind: true,
        clearErrorMessage: true,
      ),
    );

    final manifest = await _fetchManifest(silent: false);
    if (_disposed || manifest == null) return;

    db.setSetting(
      _kSettingLastCheckMs,
      DateTime.now().millisecondsSinceEpoch.toString(),
    );

    if (!manifest.isNewerThan(buildInfo.versionCode)) {
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.upToDate,
          mode: AppUpdateMode.manual,
          clearManifest: true,
          statusMessage: '当前已是最新版本（v${buildInfo.versionName}）',
          clearErrorKind: true,
          clearErrorMessage: true,
        ),
      );
      return;
    }

    db.setSetting(_kSettingManifestCache, jsonEncode(manifest.toJson()));
    if (_activeDownloadFuture == null) {
      await _cleanupFilesOtherThan(manifest.versionCode);
    }

    // If silent download already verified the APK, install directly without prompting.
    final apkFile = apkFileFor(manifest);
    if (apkFile.existsSync() &&
        await _verifyFileIntegrity(
          apkFile,
          manifest.apk.sizeBytes,
          manifest.apk.sha256,
        )) {
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.readyToInstall,
          mode: AppUpdateMode.manual,
          manifest: manifest,
          downloadedBytes: manifest.apk.sizeBytes,
          totalBytes: manifest.apk.sizeBytes,
          readyApkPath: apkFile.path,
          statusMessage: '安装包已就绪，正在调起安装…',
          clearErrorKind: true,
          clearErrorMessage: true,
        ),
      );
      await triggerInstall(fromManual: true);
      return;
    }

    await _startOrJoinDownload(manifest, mode: AppUpdateMode.manual);
  }

  Future<void> cancelDownload() async {
    _userCancelled = true;
    final token = _activeCancelToken;
    if (token != null && !token.isCancelled) {
      token.cancel('user_cancelled');
    }
    final active = _activeDownloadFuture;
    if (active != null) {
      try {
        await active;
      } catch (_) {}
    }
  }

  Future<bool> triggerInstall({bool fromManual = false}) async {
    if (_disposed) return false;
    final manifest = state.value.manifest;
    final apkPath = state.value.readyApkPath ??
        (manifest != null ? apkFileFor(manifest).path : null);
    if (manifest == null || apkPath == null || !File(apkPath).existsSync()) {
      if (fromManual) {
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.error,
            mode: AppUpdateMode.manual,
            errorKind: AppUpdateErrorKind.installFailed,
            errorMessage: '安装包不存在，请重新下载',
          ),
        );
      }
      return false;
    }

    // Suppress redundant silent prompt for this session once user explicitly triggers install.
    _promptedVersionCodeThisSession = manifest.versionCode;
    _pendingSilentPromptManifest = null;
    _pendingSilentPromptApkPath = null;

    final canInstall = await installer.canRequestPackageInstalls();
    if (_disposed) return false;
    if (!canInstall) {
      _pendingPermissionManifest = manifest;
      _pendingPermissionApkPath = apkPath;
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.readyToInstall,
          statusMessage: '需要开启「允许安装未知应用」权限后继续安装',
          errorKind: AppUpdateErrorKind.permissionRequired,
        ),
      );
      if (onInstallPermissionRequired != null) {
        final proceeded = await onInstallPermissionRequired!(manifest);
        if (!proceeded) {
          _pendingPermissionManifest = null;
          _pendingPermissionApkPath = null;
        }
      } else {
        await installer.openInstallPermissionSettings();
      }
      return false;
    }

    _pendingPermissionManifest = null;
    _pendingPermissionApkPath = null;
    _pendingManualInstallManifest = null;
    _pendingManualInstallApkPath = null;

    _emit(
      state.value.copyWith(
        stage: AppUpdateStage.installing,
        statusMessage: '正在调起系统安装器…',
        clearErrorKind: true,
        clearErrorMessage: true,
      ),
    );

    final launched = await installer.installApk(apkPath);
    if (_disposed) return false;
    if (!launched) {
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.error,
          mode: fromManual ? AppUpdateMode.manual : state.value.mode,
          errorKind: AppUpdateErrorKind.installFailed,
          errorMessage: '无法调起系统安装器，请尝试用浏览器下载安装',
        ),
      );
      return false;
    }

    _emit(
      state.value.copyWith(
        stage: AppUpdateStage.readyToInstall,
        statusMessage: '已调起安装，请按系统提示完成更新',
        clearErrorKind: true,
        clearErrorMessage: true,
      ),
    );
    return true;
  }

  Future<bool> openBrowserDownload() async {
    final url = state.value.manifest?.apk.url;
    if (url == null || url.isEmpty) return false;
    return installer.openExternalUrl(url);
  }

  /// Sibling `changelog.json` URL next to [manifestUrl], verified against the
  /// same HTTPS + allowed-host + path-prefix guard.
  String? get changelogUrl {
    final manifestUri = Uri.tryParse(manifestUrl);
    if (manifestUri == null) return null;
    final resolved = manifestUri.resolve('changelog.json');
    if (!AppUpdateManifest.isAllowedDownloadUrl(
      resolved,
      allowedHost: allowedHost,
      allowedPathPrefix: allowedPathPrefix,
      allowHttpForTesting: allowHttpForTesting,
    )) {
      return null;
    }
    return resolved.toString();
  }

  /// Loads initial changelog history offline-first: merges bundled APK asset
  /// with cached remote feed so newly bundled versions are never hidden by an
  /// older cache while newer remote versions stay visible.
  Future<AppChangelogFeed> loadInitialChangelog() async {
    final bundled = await _loadBundledChangelog();
    final cached = _readCachedChangelog();
    if (bundled == null && cached == null) return AppChangelogFeed.empty;
    if (bundled == null) return cached!;
    if (cached == null) return bundled;

    final merged = <String, AppChangelogEntry>{
      for (final e in bundled.entries) e.version: e,
    };
    final bundledTop = bundled.entries.first.version;
    for (final entry in cached.entries) {
      // Keep cached entries for versions newer than or equal to bundled top,
      // plus any version missing from bundled.
      if (!merged.containsKey(entry.version) ||
          compareSemanticVersionsDesc(entry.version, bundledTop) <= 0) {
        merged[entry.version] = entry;
      }
    }
    final sorted = merged.values.toList()
      ..sort((a, b) => compareSemanticVersionsDesc(a.version, b.version));
    return AppChangelogFeed(
      schemaVersion: 1,
      entries: List<AppChangelogEntry>.unmodifiable(sorted),
    );
  }

  /// Silently refreshes concise version history from OSS `changelog.json`.
  /// Returns the updated feed on success, or `null` on offline/error without
  /// overwriting any valid cached data.
  Future<AppChangelogFeed?> refreshRemoteChangelog() async {
    if (_disposed) return null;
    if (_getTransport() == NetworkTransport.offline) return null;
    final url = changelogUrl;
    if (url == null) return null;

    try {
      final res = await _dio.get<dynamic>(
        url,
        options: Options(
          responseType: ResponseType.plain,
          receiveTimeout: const Duration(seconds: 8),
          sendTimeout: const Duration(seconds: 8),
          headers: const {'Cache-Control': 'no-cache'},
        ),
      );
      if (_disposed) return null;
      if (!AppUpdateManifest.isAllowedDownloadUrl(
        res.realUri,
        allowedHost: allowedHost,
        allowedPathPrefix: allowedPathPrefix,
        allowHttpForTesting: allowHttpForTesting,
      )) {
        onLog?.call(
          'warn',
          '[update] rejected redirected changelog URL: ${res.realUri}',
        );
        return null;
      }
      final bodyStr = res.data?.toString() ?? '';
      final decoded = jsonDecode(bodyStr);
      if (decoded is! Map) return null;
      final feed = AppChangelogFeed.tryParse(Map<String, dynamic>.from(decoded));
      if (feed == null) return null;
      db.setSetting(_kSettingChangelogCache, jsonEncode(feed.toJson()));
      return feed;
    } catch (e) {
      onLog?.call('warn', '[update] fetch changelog.json failed: $e');
      return null;
    }
  }

  Future<AppChangelogFeed?> _loadBundledChangelog() async {
    try {
      final raw = _loadBundledChangelogRaw != null
          ? await _loadBundledChangelogRaw()
          : await rootBundle.loadString(_kBundledChangelogAsset);
      if (raw == null || raw.trim().isEmpty) return null;
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      return AppChangelogFeed.tryParse(Map<String, dynamic>.from(decoded));
    } catch (_) {
      return null;
    }
  }

  AppChangelogFeed? _readCachedChangelog() {
    final raw = db.getSetting(_kSettingChangelogCache);
    if (raw == null || raw.isEmpty) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      return AppChangelogFeed.tryParse(Map<String, dynamic>.from(decoded));
    } catch (_) {
      return null;
    }
  }

  Future<void> onAppResumed() async {
    if (_disposed) return;

    // 1. Resume install if user just returned from granting "Install unknown apps".
    if (_pendingPermissionApkPath != null && _pendingPermissionManifest != null) {
      final canInstall = await installer.canRequestPackageInstalls();
      if (_disposed) return;
      if (canInstall) {
        final manifest = _pendingPermissionManifest!;
        final apkPath = _pendingPermissionApkPath!;
        _pendingPermissionManifest = null;
        _pendingPermissionApkPath = null;
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.readyToInstall,
            manifest: manifest,
            readyApkPath: apkPath,
          ),
        );
        await triggerInstall(fromManual: true);
        return;
      }
      // User returned without enabling permission; keep ready state cleanly without spawning a silent prompt.
      return;
    }

    // 2. If a manual download finished while backgrounded, install directly now.
    if (_pendingManualInstallApkPath != null &&
        _pendingManualInstallManifest != null) {
      final manifest = _pendingManualInstallManifest!;
      final apkPath = _pendingManualInstallApkPath!;
      _pendingManualInstallManifest = null;
      _pendingManualInstallApkPath = null;
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.readyToInstall,
          mode: AppUpdateMode.manual,
          manifest: manifest,
          readyApkPath: apkPath,
        ),
      );
      await triggerInstall(fromManual: true);
      return;
    }

    // 3. If a silent download finished while backgrounded, prompt user now.
    if (_pendingSilentPromptApkPath != null &&
        _pendingSilentPromptManifest != null) {
      final manifest = _pendingSilentPromptManifest!;
      final apkPath = _pendingSilentPromptApkPath!;
      _pendingSilentPromptManifest = null;
      _pendingSilentPromptApkPath = null;
      await _promptSilentIfForeground(manifest, apkPath);
      return;
    }

    // 4. Otherwise run throttled silent check / resume unfinished actionable .part.
    await runSilentCheckIfNeeded();
  }

  Future<AppUpdateManifest?> _fetchManifest({required bool silent}) async {
    try {
      final res = await _dio.get<dynamic>(
        manifestUrl,
        options: Options(
          responseType: ResponseType.plain,
          receiveTimeout: const Duration(seconds: 8),
          sendTimeout: const Duration(seconds: 8),
          headers: const {'Cache-Control': 'no-cache'},
        ),
      );
      if (!AppUpdateManifest.isAllowedDownloadUrl(
        res.realUri,
        allowedHost: allowedHost,
        allowedPathPrefix: allowedPathPrefix,
        allowHttpForTesting: allowHttpForTesting,
      )) {
        onLog?.call(
          'warn',
          '[update] rejected redirected manifest URL: ${res.realUri}',
        );
        if (!silent) {
          _emit(
            state.value.copyWith(
              stage: AppUpdateStage.error,
              mode: AppUpdateMode.manual,
              errorKind: AppUpdateErrorKind.disallowedUrl,
              errorMessage: '更新地址跳转不受信任',
              clearStatusMessage: true,
            ),
          );
        }
        return null;
      }
      final bodyStr = res.data?.toString() ?? '';
      final decoded = jsonDecode(bodyStr);
      if (decoded is! Map) {
        throw const FormatException('Manifest root is not a JSON object');
      }
      final manifest = AppUpdateManifest.tryParse(
        Map<String, dynamic>.from(decoded),
        allowedHost: allowedHost,
        allowedPathPrefix: allowedPathPrefix,
        allowHttpForTesting: allowHttpForTesting,
      );
      if (manifest == null) {
        onLog?.call('warn', '[update] invalid or disallowed manifest payload');
        if (!silent) {
          _emit(
            state.value.copyWith(
              stage: AppUpdateStage.error,
              mode: AppUpdateMode.manual,
              errorKind: AppUpdateErrorKind.manifestInvalid,
              errorMessage: '更新清单格式异常或下载地址不受信任',
              clearStatusMessage: true,
            ),
          );
        }
        return null;
      }
      return manifest;
    } on FormatException catch (e) {
      onLog?.call('warn', '[update] malformed manifest JSON: $e');
      if (!silent) {
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.error,
            mode: AppUpdateMode.manual,
            errorKind: AppUpdateErrorKind.manifestInvalid,
            errorMessage: '更新清单格式异常，请稍后重试',
            clearStatusMessage: true,
          ),
        );
      }
      return null;
    } catch (e) {
      onLog?.call('warn', '[update] fetch manifest failed: $e');
      if (!silent) {
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.error,
            mode: AppUpdateMode.manual,
            errorKind: AppUpdateErrorKind.network,
            errorMessage: '检查更新失败，请检查网络连接后重试',
            clearStatusMessage: true,
          ),
        );
      }
      return null;
    }
  }

  Future<void> _startOrJoinDownload(
    AppUpdateManifest manifest, {
    required AppUpdateMode mode,
  }) async {
    if (_activeDownloadFuture != null) {
      if (mode == AppUpdateMode.manual) {
        _activeMode = AppUpdateMode.manual;
        _emit(state.value.copyWith(mode: AppUpdateMode.manual));
      }
      await _activeDownloadFuture;
      return;
    }

    _activeMode = mode;
    _userCancelled = false;
    final future = _runDownloadLoop(manifest);
    _activeDownloadFuture = future;
    _DownloadCompletion? completion;
    try {
      completion = await future;
    } finally {
      // Release download slot BEFORE showing UI or invoking installer so a concurrent
      // manual check during an open silent confirmation dialog is never blocked!
      if (identical(_activeDownloadFuture, future)) {
        _activeDownloadFuture = null;
        _activeCancelToken = null;
      }
    }

    if (completion == null || _disposed) return;

    if (completion.mode == AppUpdateMode.manual) {
      if (_isForeground) {
        await triggerInstall(fromManual: true);
      } else {
        _pendingManualInstallManifest = completion.manifest;
        _pendingManualInstallApkPath = completion.apkPath;
      }
    } else {
      await _promptSilentIfForeground(completion.manifest, completion.apkPath);
    }
  }

  Future<_DownloadCompletion?> _runDownloadLoop(
    AppUpdateManifest manifest,
  ) async {
    if (!updatesDir.existsSync()) {
      updatesDir.createSync(recursive: true);
    }

    final expectedSize = manifest.apk.sizeBytes;
    final requiredFreeBytes = math.max(
      expectedSize * 2,
      expectedSize + _kMinFreeSpaceMarginBytes,
    );
    final freeBytes = await installer.getFreeDiskBytes(updatesDir.path);
    if (_disposed) return null;
    if (freeBytes != null && freeBytes < requiredFreeBytes) {
      onLog?.call(
        'warn',
        '[update] insufficient disk space: free=$freeBytes required=$requiredFreeBytes',
      );
      if (_activeMode == AppUpdateMode.manual) {
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.error,
            mode: AppUpdateMode.manual,
            manifest: manifest,
            errorKind: AppUpdateErrorKind.insufficientSpace,
            errorMessage: '手机存储空间不足，请清理空间后重试',
            clearStatusMessage: true,
          ),
        );
      } else {
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.available,
            mode: AppUpdateMode.silent,
            manifest: manifest,
          ),
        );
      }
      return null;
    }

    final apkFile = apkFileFor(manifest);
    final partFile = partFileFor(manifest);

    var networkRetries = 0;
    var shaRetries = 0;
    var rangeResets = 0;

    while (!_disposed && !_userCancelled) {
      final cancelToken = CancelToken();
      _activeCancelToken = cancelToken;

      try {
        var existingBytes = 0;
        if (partFile.existsSync()) {
          existingBytes = partFile.lengthSync();
          if (existingBytes > expectedSize) {
            _safeDelete(partFile);
            existingBytes = 0;
          }
        }

        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.downloading,
            mode: _activeMode,
            manifest: manifest,
            downloadedBytes: existingBytes,
            totalBytes: expectedSize,
            retryAttempt: shaRetries,
            clearReadyApkPath: true,
            statusMessage: shaRetries > 0
                ? '校验未通过，正在重新下载（第 $shaRetries 次）…'
                : '正在下载 v${manifest.versionName}…',
            clearErrorKind: true,
            clearErrorMessage: true,
          ),
        );

        if (existingBytes < expectedSize) {
          final outcome = await _streamDownloadAttempt(
            manifest: manifest,
            partFile: partFile,
            resumeOffset: existingBytes,
            cancelToken: cancelToken,
          );
          if (_disposed) return null;

          if (outcome == _StreamAttemptOutcome.cancelled || _userCancelled) {
            _emitPausedOnCancel(manifest, partFile);
            return null;
          }
          if (outcome == _StreamAttemptOutcome.oversizedBody) {
            _safeDelete(partFile);
            if (_activeMode == AppUpdateMode.manual) {
              _emit(
                state.value.copyWith(
                  stage: AppUpdateStage.error,
                  mode: AppUpdateMode.manual,
                  manifest: manifest,
                  downloadedBytes: 0,
                  totalBytes: expectedSize,
                  errorKind: AppUpdateErrorKind.checksumMismatch,
                  errorMessage: '安装包体积与清单不一致，请重试或用浏览器下载',
                  clearStatusMessage: true,
                ),
              );
            } else {
              _emit(
                state.value.copyWith(
                  stage: AppUpdateStage.idle,
                  mode: AppUpdateMode.silent,
                  downloadedBytes: 0,
                  clearStatusMessage: true,
                ),
              );
            }
            return null;
          }
          if (outcome == _StreamAttemptOutcome.rangeResetNeeded) {
            _safeDelete(partFile);
            rangeResets += 1;
            if (rangeResets <= 2) {
              continue;
            }
            _handleTerminalNetworkFailure(manifest, partFile);
            return null;
          }
        }

        if (_userCancelled || _disposed) {
          _emitPausedOnCancel(manifest, partFile);
          return null;
        }

        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.verifying,
            mode: _activeMode,
            manifest: manifest,
            downloadedBytes: expectedSize,
            totalBytes: expectedSize,
            statusMessage: '正在校验安装包完整性…',
            clearErrorKind: true,
            clearErrorMessage: true,
          ),
        );

        final valid = await _verifyFileIntegrity(
          partFile,
          expectedSize,
          manifest.apk.sha256,
        );
        if (_disposed) return null;
        if (_userCancelled) {
          _emitPausedOnCancel(manifest, partFile);
          return null;
        }

        if (!valid) {
          onLog?.call(
            'warn',
            '[update] SHA-256 mismatch for v${manifest.versionName}+${manifest.versionCode}, deleting .part (attempt ${shaRetries + 1})',
          );
          _safeDelete(partFile);
          if (shaRetries < maxShaMismatchRetries) {
            shaRetries += 1;
            _emit(
              state.value.copyWith(
                stage: AppUpdateStage.downloading,
                mode: _activeMode,
                manifest: manifest,
                downloadedBytes: 0,
                totalBytes: expectedSize,
                retryAttempt: shaRetries,
                clearReadyApkPath: true,
                statusMessage: '校验未通过，正在重新下载（第 $shaRetries 次）…',
                clearErrorKind: true,
                clearErrorMessage: true,
              ),
            );
            final okToContinue =
                await _sleepCancellable(shaMismatchBackoff, cancelToken);
            if (!okToContinue || _userCancelled || _disposed) {
              _emitPausedOnCancel(manifest, partFile);
              return null;
            }
            continue;
          }

          if (_activeMode == AppUpdateMode.manual) {
            _emit(
              state.value.copyWith(
                stage: AppUpdateStage.error,
                mode: AppUpdateMode.manual,
                manifest: manifest,
                downloadedBytes: 0,
                totalBytes: expectedSize,
                clearReadyApkPath: true,
                errorKind: AppUpdateErrorKind.checksumMismatch,
                errorMessage: '安装包完整性校验未通过，请重试或用浏览器下载',
                clearStatusMessage: true,
              ),
            );
          } else {
            _emit(
              state.value.copyWith(
                stage: AppUpdateStage.idle,
                mode: AppUpdateMode.silent,
                downloadedBytes: 0,
                clearReadyApkPath: true,
                clearStatusMessage: true,
                clearErrorKind: true,
                clearErrorMessage: true,
              ),
            );
          }
          return null;
        }

        // Validated! Atomically promote .part -> .apk
        _safeDelete(apkFile);
        partFile.renameSync(apkFile.path);
        await _cleanupFilesOtherThan(manifest.versionCode);

        final finalMode = _activeMode;
        _emit(
          state.value.copyWith(
            stage: AppUpdateStage.readyToInstall,
            mode: finalMode,
            manifest: manifest,
            downloadedBytes: expectedSize,
            totalBytes: expectedSize,
            readyApkPath: apkFile.path,
            statusMessage: finalMode == AppUpdateMode.manual
                ? '下载完成，正在调起安装…'
                : '新版本 v${manifest.versionName} 已下载就绪',
            clearErrorKind: true,
            clearErrorMessage: true,
          ),
        );

        return _DownloadCompletion(
          manifest: manifest,
          apkPath: apkFile.path,
          mode: finalMode,
        );
      } on DioException catch (e) {
        if (CancelToken.isCancel(e) || _userCancelled) {
          _emitPausedOnCancel(manifest, partFile);
          return null;
        }
        onLog?.call('warn', '[update] download network error: $e');
        if (networkRetries < maxNetworkRetries) {
          final delay = retryBackoffs[
              math.min(networkRetries, retryBackoffs.length - 1)];
          networkRetries += 1;
          final okToContinue = await _sleepCancellable(delay, cancelToken);
          if (!okToContinue || _userCancelled || _disposed) {
            _emitPausedOnCancel(manifest, partFile);
            return null;
          }
          continue;
        }
        _handleTerminalNetworkFailure(manifest, partFile);
        return null;
      } catch (e) {
        if (cancelToken.isCancelled || _userCancelled) {
          _emitPausedOnCancel(manifest, partFile);
          return null;
        }
        onLog?.call('warn', '[update] download stream error: $e');
        if (networkRetries < maxNetworkRetries) {
          final delay = retryBackoffs[
              math.min(networkRetries, retryBackoffs.length - 1)];
          networkRetries += 1;
          final okToContinue = await _sleepCancellable(delay, cancelToken);
          if (!okToContinue || _userCancelled || _disposed) {
            _emitPausedOnCancel(manifest, partFile);
            return null;
          }
          continue;
        }
        _handleTerminalNetworkFailure(manifest, partFile);
        return null;
      }
    }

    if (_userCancelled && !_disposed) {
      _emitPausedOnCancel(manifest, partFile);
    }
    return null;
  }

  Future<bool> _sleepCancellable(
    Duration duration,
    CancelToken cancelToken,
  ) async {
    if (_disposed || _userCancelled || cancelToken.isCancelled) return false;
    if (duration <= Duration.zero) return true;
    final completer = Completer<bool>();
    final timer = Timer(duration, () {
      if (!completer.isCompleted) completer.complete(true);
    });
    unawaited(
      cancelToken.whenCancel.then((_) {
        timer.cancel();
        if (!completer.isCompleted) completer.complete(false);
      }),
    );
    return completer.future;
  }

  void _emitPausedOnCancel(AppUpdateManifest manifest, File partFile) {
    final keptBytes = partFile.existsSync() ? partFile.lengthSync() : 0;
    _emit(
      state.value.copyWith(
        stage: AppUpdateStage.available,
        mode: _activeMode,
        manifest: manifest,
        downloadedBytes: keptBytes,
        totalBytes: manifest.apk.sizeBytes,
        statusMessage: '已暂停下载，可随时断点续传',
        clearErrorKind: true,
        clearErrorMessage: true,
      ),
    );
  }

  Future<_StreamAttemptOutcome> _streamDownloadAttempt({
    required AppUpdateManifest manifest,
    required File partFile,
    required int resumeOffset,
    required CancelToken cancelToken,
  }) async {
    final headers = <String, dynamic>{};
    if (resumeOffset > 0) {
      headers[HttpHeaders.rangeHeader] = 'bytes=$resumeOffset-';
    }

    final response = await _dio.get<ResponseBody>(
      manifest.apk.url,
      cancelToken: cancelToken,
      options: Options(
        responseType: ResponseType.stream,
        headers: headers,
        receiveTimeout: const Duration(seconds: 60),
        validateStatus: (status) =>
            status != null && (status == 200 || status == 206 || status == 416),
      ),
    );

    final body = response.data;
    final statusCode = response.statusCode ?? 0;

    Future<void> discardBody() async {
      if (body == null) return;
      try {
        await body.stream.listen((_) {}).cancel();
      } catch (_) {}
    }

    if (statusCode == 416) {
      await discardBody();
      return _StreamAttemptOutcome.rangeResetNeeded;
    }

    var appendMode = false;
    var writtenBytes = 0;

    if (statusCode == 206 && resumeOffset > 0) {
      final contentRange =
          response.headers.value(HttpHeaders.contentRangeHeader) ?? '';
      final expectedStart = 'bytes $resumeOffset-';
      final slashIdx = contentRange.lastIndexOf('/');
      final rangeTotal =
          slashIdx > 0 ? int.tryParse(contentRange.substring(slashIdx + 1)) : null;
      final totalOk = rangeTotal == null || rangeTotal == manifest.apk.sizeBytes;
      if (contentRange.startsWith(expectedStart) && totalOk) {
        appendMode = true;
        writtenBytes = resumeOffset;
      } else {
        await discardBody();
        return _StreamAttemptOutcome.rangeResetNeeded;
      }
    } else {
      appendMode = false;
      writtenBytes = 0;
    }

    if (body == null) {
      throw const HttpException('Empty response stream');
    }

    final raf = await partFile.open(
      mode: appendMode ? FileMode.append : FileMode.write,
    );
    var lastEmitBytes = writtenBytes;
    var lastFlushBytes = writtenBytes;
    var outcome = _StreamAttemptOutcome.completed;
    try {
      await for (final chunk in body.stream) {
        if (cancelToken.isCancelled || _userCancelled || _disposed) {
          outcome = _StreamAttemptOutcome.cancelled;
          break;
        }
        if (chunk.isEmpty) continue;
        if (writtenBytes + chunk.length > manifest.apk.sizeBytes) {
          outcome = _StreamAttemptOutcome.oversizedBody;
          break;
        }
        await raf.writeFrom(chunk);
        writtenBytes += chunk.length;
        if (writtenBytes - lastFlushBytes >= 1024 * 1024) {
          await raf.flush();
          lastFlushBytes = writtenBytes;
        }
        if (writtenBytes - lastEmitBytes >= 64 * 1024 ||
            writtenBytes >= manifest.apk.sizeBytes) {
          lastEmitBytes = writtenBytes;
          _emit(
            state.value.copyWith(
              stage: AppUpdateStage.downloading,
              mode: _activeMode,
              manifest: manifest,
              downloadedBytes: writtenBytes,
              totalBytes: manifest.apk.sizeBytes,
            ),
          );
        }
      }
      if (outcome == _StreamAttemptOutcome.completed) {
        await raf.flush();
      }
    } finally {
      try {
        await raf.close();
      } catch (_) {}
    }

    if (outcome != _StreamAttemptOutcome.completed) {
      return outcome;
    }
    if (cancelToken.isCancelled || _userCancelled) {
      return _StreamAttemptOutcome.cancelled;
    }
    if (writtenBytes < manifest.apk.sizeBytes) {
      throw HttpException(
        'Truncated download: received $writtenBytes of ${manifest.apk.sizeBytes} bytes',
      );
    }
    return _StreamAttemptOutcome.completed;
  }

  void _handleTerminalNetworkFailure(
    AppUpdateManifest manifest,
    File partFile,
  ) {
    final keptBytes = partFile.existsSync() ? partFile.lengthSync() : 0;
    if (_activeMode == AppUpdateMode.manual) {
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.error,
          mode: AppUpdateMode.manual,
          manifest: manifest,
          downloadedBytes: keptBytes,
          totalBytes: manifest.apk.sizeBytes,
          errorKind: AppUpdateErrorKind.network,
          errorMessage: '下载中断，网络异常（已保留进度，可点击重试继续）',
          clearStatusMessage: true,
        ),
      );
    } else {
      _emit(
        state.value.copyWith(
          stage: AppUpdateStage.available,
          mode: AppUpdateMode.silent,
          manifest: manifest,
          downloadedBytes: keptBytes,
          totalBytes: manifest.apk.sizeBytes,
          clearStatusMessage: true,
          clearErrorKind: true,
          clearErrorMessage: true,
        ),
      );
    }
  }

  Future<bool> _verifyFileIntegrity(
    File file,
    int expectedSize,
    String expectedSha256,
  ) async {
    if (!file.existsSync()) return false;
    if (file.lengthSync() != expectedSize) return false;
    try {
      final digest = await crypto.sha256.bind(file.openRead()).first;
      return digest.toString().toLowerCase() == expectedSha256.toLowerCase();
    } catch (_) {
      return false;
    }
  }

  Future<void> _promptSilentIfForeground(
    AppUpdateManifest manifest,
    String apkPath,
  ) async {
    if (_disposed) return;
    if (skippedVersionCode == manifest.versionCode) return;
    if (_promptedVersionCodeThisSession == manifest.versionCode) return;

    if (!_isForeground) {
      _pendingSilentPromptManifest = manifest;
      _pendingSilentPromptApkPath = apkPath;
      return;
    }

    _promptedVersionCodeThisSession = manifest.versionCode;
    _pendingSilentPromptManifest = null;
    _pendingSilentPromptApkPath = null;
    await onSilentReadyToPrompt?.call(manifest, apkPath);
  }

  bool get _isForeground => isForegroundCheck?.call() ?? true;

  AppUpdateManifest? _readCachedManifest() {
    final raw = db.getSetting(_kSettingManifestCache);
    if (raw == null || raw.isEmpty) return null;
    try {
      final decoded = jsonDecode(raw);
      if (decoded is! Map) return null;
      return AppUpdateManifest.tryParse(
        Map<String, dynamic>.from(decoded),
        allowedHost: allowedHost,
        allowedPathPrefix: allowedPathPrefix,
        allowHttpForTesting: allowHttpForTesting,
      );
    } catch (_) {
      return null;
    }
  }

  bool _hasActionablePartNewerThan(int currentVersionCode, int? skippedCode) {
    if (!updatesDir.existsSync()) return false;
    try {
      for (final entity in updatesDir.listSync()) {
        if (entity is! File || !entity.path.endsWith('.apk.part')) continue;
        final code = _extractVersionCode(p.basename(entity.path));
        if (code != null &&
            code > currentVersionCode &&
            (skippedCode == null || code != skippedCode)) {
          return true;
        }
      }
    } catch (_) {}
    return false;
  }

  Future<void> _cleanupInstalledOrObsoleteFiles(int currentVersionCode) async {
    if (!updatesDir.existsSync()) return;
    try {
      for (final entity in updatesDir.listSync()) {
        if (entity is! File) continue;
        final name = p.basename(entity.path);
        if (!name.endsWith('.apk') && !name.endsWith('.apk.part')) continue;
        final code = _extractVersionCode(name);
        if (code != null && code <= currentVersionCode) {
          _safeDelete(entity);
        }
      }
    } catch (_) {}
  }

  Future<void> _cleanupFilesOtherThan(int targetVersionCode) async {
    if (!updatesDir.existsSync()) return;
    try {
      for (final entity in updatesDir.listSync()) {
        if (entity is! File) continue;
        final name = p.basename(entity.path);
        if (!name.endsWith('.apk') && !name.endsWith('.apk.part')) continue;
        final code = _extractVersionCode(name);
        if (code != null && code != targetVersionCode) {
          _safeDelete(entity);
        }
      }
    } catch (_) {}
  }

  static int? _extractVersionCode(String fileName) {
    final m = _versionCodeInFileRe.firstMatch(fileName);
    return m == null ? null : int.tryParse(m.group(1)!);
  }

  static void _safeDelete(File file) {
    try {
      if (file.existsSync()) {
        file.deleteSync();
      }
    } catch (_) {}
  }

  void _emit(AppUpdateSnapshot next) {
    if (_disposed) return;
    state.value = next;
  }

  void dispose() {
    _disposed = true;
    _userCancelled = true;
    final token = _activeCancelToken;
    if (token != null && !token.isCancelled) {
      token.cancel('disposed');
    }
    _dio.close(force: true);
    state.dispose();
  }
}

class _DownloadCompletion {
  const _DownloadCompletion({
    required this.manifest,
    required this.apkPath,
    required this.mode,
  });

  final AppUpdateManifest manifest;
  final String apkPath;
  final AppUpdateMode mode;
}

enum _StreamAttemptOutcome {
  completed,
  cancelled,
  rangeResetNeeded,
  oversizedBody,
}
