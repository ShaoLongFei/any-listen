import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:crypto/crypto.dart' as crypto;
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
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
    this.onLog,
  })  : _getBuildInfo = getBuildInfo,
        _getTransport = getTransport,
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
  static const int _kMinFreeSpaceMarginBytes = 80 * 1024 * 1024; // 80 MiB
  static final RegExp _versionCodeInFileRe = RegExp(r'-b(\d+)-');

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
  final void Function(String level, String message)? onLog;

  late final ValueNotifier<AppUpdateSnapshot> state;

  bool Function()? isForegroundCheck;
  Future<void> Function(AppUpdateManifest manifest, String apkPath)?
      onSilentReadyToPrompt;
  Future<void> Function(AppUpdateManifest manifest)?
      onInstallPermissionRequired;

  Future<void>? _activeDownloadFuture;
  CancelToken? _activeCancelToken;
  AppUpdateMode _activeMode = AppUpdateMode.silent;
  bool _checkingManifest = false;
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

  File apkFileFor(AppUpdateManifest manifest) => File(
        p.join(
          updatesDir.path,
          'koda-v${manifest.versionName}-b${manifest.versionCode}-arm64.apk',
        ),
      );

  File partFileFor(AppUpdateManifest manifest) =>
      File('${apkFileFor(manifest).path}.part');

  Future<void> runSilentCheckIfNeeded({bool force = false}) async {
    if (_disposed) return;
    final buildInfo = await _getBuildInfo();
    if (_disposed) return;

    await _cleanupInstalledOrObsoleteFiles(buildInfo.versionCode);

    // If a download is already running, let it finish.
    if (_activeDownloadFuture != null) {
      await _activeDownloadFuture;
      return;
    }

    // Check if we already have a verified APK cached offline for a newer manifest.
    final cachedManifest = _readCachedManifest();
    final hasCachedNewer =
        cachedManifest != null && cachedManifest.isNewerThan(buildInfo.versionCode);
    final hasUnfinishedPart = _hasAnyPartFileNewerThan(buildInfo.versionCode);
    final hasReadyApk = hasCachedNewer && apkFileFor(cachedManifest).existsSync();

    if (_getTransport() == NetworkTransport.offline) {
      // Offline: if an APK was already verified earlier, we can still prompt once.
      if (hasReadyApk &&
          skippedVersionCode != cachedManifest.versionCode &&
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

    if (!force && !hasUnfinishedPart && !hasReadyApk) {
      final lastCheckMs =
          int.tryParse(db.getSetting(_kSettingLastCheckMs) ?? '') ?? 0;
      final nowMs = DateTime.now().millisecondsSinceEpoch;
      if (lastCheckMs > 0 &&
          nowMs - lastCheckMs < checkThrottle.inMilliseconds) {
        return;
      }
    }

    final manifest = await _fetchManifest(silent: true);
    if (_disposed || manifest == null) return;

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

    await _cleanupFilesOtherThan(manifest.versionCode);

    // Check if already downloaded and valid.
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

  Future<void> checkAndDownloadManually() async {
    if (_disposed) return;

    // Single-flight promotion: if a silent download is already running, promote
    // it to manual mode seamlessly without duplicating the HTTP stream!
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

    final buildInfo = await _getBuildInfo();
    if (_disposed) return;

    await _cleanupInstalledOrObsoleteFiles(buildInfo.versionCode);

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
    await _cleanupFilesOtherThan(manifest.versionCode);

    // If silent download already verified the APK, install directly without re-downloading or prompting.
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
        await onInstallPermissionRequired!(manifest);
      } else {
        await installer.openInstallPermissionSettings();
      }
      return false;
    }

    _pendingPermissionManifest = null;
    _pendingPermissionApkPath = null;
    _pendingManualInstallManifest = null;
    _pendingManualInstallApkPath = null;
    _pendingSilentPromptManifest = null;
    _pendingSilentPromptApkPath = null;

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

    // Return to readyToInstall so user can tap install again if they dismiss Android's installer sheet.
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

    // 4. Otherwise trigger normal throttled silent check / resume unfinished .part.
    await runSilentCheckIfNeeded();
  }

  Future<AppUpdateManifest?> _fetchManifest({required bool silent}) async {
    if (_checkingManifest && silent) return null;
    _checkingManifest = true;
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
    } finally {
      _checkingManifest = false;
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
    final future = _runDownloadLoop(manifest);
    _activeDownloadFuture = future;
    try {
      await future;
    } finally {
      if (identical(_activeDownloadFuture, future)) {
        _activeDownloadFuture = null;
        _activeCancelToken = null;
      }
    }
  }

  Future<void> _runDownloadLoop(AppUpdateManifest manifest) async {
    if (!updatesDir.existsSync()) {
      updatesDir.createSync(recursive: true);
    }

    final expectedSize = manifest.apk.sizeBytes;
    final requiredFreeBytes = math.max(
      expectedSize * 2,
      expectedSize + _kMinFreeSpaceMarginBytes,
    );
    final freeBytes = await installer.getFreeDiskBytes(updatesDir.path);
    if (_disposed) return;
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
      return;
    }

    final apkFile = apkFileFor(manifest);
    final partFile = partFileFor(manifest);

    var networkRetries = 0;
    var shaRetries = 0;
    var rangeResets = 0;

    while (!_disposed) {
      final cancelToken = CancelToken();
      _activeCancelToken = cancelToken;

      try {
        // Ensure .part is never larger than expectedSize before requesting Range.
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
          if (_disposed) return;

          if (outcome == _StreamAttemptOutcome.rangeResetNeeded) {
            _safeDelete(partFile);
            rangeResets += 1;
            if (rangeResets <= 2) {
              continue;
            }
            throw const HttpException('Repeated HTTP 416 / invalid Content-Range');
          }
          if (outcome == _StreamAttemptOutcome.cancelled) {
            // Preserve .part so next retry resumes cleanly!
            final keptBytes = partFile.existsSync() ? partFile.lengthSync() : 0;
            _emit(
              state.value.copyWith(
                stage: AppUpdateStage.available,
                mode: _activeMode,
                manifest: manifest,
                downloadedBytes: keptBytes,
                totalBytes: expectedSize,
                statusMessage: '已暂停下载，可随时断点续传',
                clearErrorKind: true,
                clearErrorMessage: true,
              ),
            );
            return;
          }
        }

        // Verify exact size + streaming SHA-256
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
        if (_disposed) return;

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
                statusMessage: '校验未通过，正在重新下载（第 $shaRetries 次）…',
                clearErrorKind: true,
                clearErrorMessage: true,
              ),
            );
            await Future<void>.delayed(shaMismatchBackoff);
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
                clearStatusMessage: true,
                clearErrorKind: true,
                clearErrorMessage: true,
              ),
            );
          }
          return;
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

        if (finalMode == AppUpdateMode.manual) {
          if (_isForeground) {
            await triggerInstall(fromManual: true);
          } else {
            _pendingManualInstallManifest = manifest;
            _pendingManualInstallApkPath = apkFile.path;
          }
        } else {
          await _promptSilentIfForeground(manifest, apkFile.path);
        }
        return;
      } on DioException catch (e) {
        if (CancelToken.isCancel(e)) {
          final keptBytes = partFile.existsSync() ? partFile.lengthSync() : 0;
          _emit(
            state.value.copyWith(
              stage: AppUpdateStage.available,
              mode: _activeMode,
              manifest: manifest,
              downloadedBytes: keptBytes,
              totalBytes: expectedSize,
              statusMessage: '已暂停下载，可随时断点续传',
              clearErrorKind: true,
              clearErrorMessage: true,
            ),
          );
          return;
        }
        onLog?.call('warn', '[update] download network error: $e');
        if (networkRetries < maxNetworkRetries) {
          final delay = retryBackoffs[
              math.min(networkRetries, retryBackoffs.length - 1)];
          networkRetries += 1;
          await Future<void>.delayed(delay);
          continue;
        }
        _handleTerminalNetworkFailure(manifest, partFile);
        return;
      } catch (e) {
        if (cancelToken.isCancelled) {
          final keptBytes = partFile.existsSync() ? partFile.lengthSync() : 0;
          _emit(
            state.value.copyWith(
              stage: AppUpdateStage.available,
              mode: _activeMode,
              manifest: manifest,
              downloadedBytes: keptBytes,
              totalBytes: expectedSize,
              statusMessage: '已暂停下载，可随时断点续传',
              clearErrorKind: true,
              clearErrorMessage: true,
            ),
          );
          return;
        }
        onLog?.call('warn', '[update] download stream error: $e');
        if (networkRetries < maxNetworkRetries) {
          final delay = retryBackoffs[
              math.min(networkRetries, retryBackoffs.length - 1)];
          networkRetries += 1;
          await Future<void>.delayed(delay);
          continue;
        }
        _handleTerminalNetworkFailure(manifest, partFile);
        return;
      }
    }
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

    final statusCode = response.statusCode ?? 0;
    if (statusCode == 416) {
      return _StreamAttemptOutcome.rangeResetNeeded;
    }

    var appendMode = false;
    var writtenBytes = 0;

    if (statusCode == 206 && resumeOffset > 0) {
      final contentRange =
          response.headers.value(HttpHeaders.contentRangeHeader) ?? '';
      if (contentRange.startsWith('bytes $resumeOffset-')) {
        appendMode = true;
        writtenBytes = resumeOffset;
      } else {
        return _StreamAttemptOutcome.rangeResetNeeded;
      }
    } else {
      appendMode = false;
      writtenBytes = 0;
    }

    final body = response.data;
    if (body == null) {
      throw const HttpException('Empty response stream');
    }

    final raf = partFile.openSync(
      mode: appendMode ? FileMode.append : FileMode.write,
    );
    var lastEmitBytes = writtenBytes;
    var lastFlushBytes = writtenBytes;
    try {
      await for (final chunk in body.stream) {
        if (cancelToken.isCancelled || _disposed) {
          return _StreamAttemptOutcome.cancelled;
        }
        if (chunk.isEmpty) continue;
        raf.writeFromSync(chunk);
        writtenBytes += chunk.length;
        if (writtenBytes - lastFlushBytes >= 256 * 1024) {
          raf.flushSync();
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
      raf.flushSync();
    } finally {
      try {
        raf.closeSync();
      } catch (_) {}
    }

    if (cancelToken.isCancelled) {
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
      // Silent failure: keep .part on disk for next launch/resume, never disturb user.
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

  bool _hasAnyPartFileNewerThan(int currentVersionCode) {
    if (!updatesDir.existsSync()) return false;
    try {
      for (final entity in updatesDir.listSync()) {
        if (entity is! File || !entity.path.endsWith('.apk.part')) continue;
        final code = _extractVersionCode(p.basename(entity.path));
        if (code != null && code > currentVersionCode) return true;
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
    final token = _activeCancelToken;
    if (token != null && !token.isCancelled) {
      token.cancel('disposed');
    }
    _dio.close(force: true);
    state.dispose();
  }
}

enum _StreamAttemptOutcome {
  completed,
  cancelled,
  rangeResetNeeded,
}
