import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/diagnostics/crash_diagnostics.dart';
import '../../core/update/app_update_models.dart';
import '../../core/update/app_update_service.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import 'app_update_dialogs.dart';
import 'release_notes_sheet.dart';
import 'version_history_page.dart';

/// Non-blocking inline update card in Settings.
/// Manual checks render download progress inline here so users can freely keep
/// browsing and playing music while the APK downloads in the background.
class AppUpdateCard extends StatelessWidget {
  const AppUpdateCard({
    super.key,
    required this.service,
    this.buildInfo,
  });

  final AppUpdateService service;
  final CrashBuildInfo? buildInfo;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    return ValueListenableBuilder<AppUpdateSnapshot>(
      valueListenable: service.state,
      builder: (context, snap, _) {
        final isManualActive = snap.mode == AppUpdateMode.manual &&
            (snap.stage == AppUpdateStage.checking ||
                snap.stage == AppUpdateStage.downloading ||
                snap.stage == AppUpdateStage.verifying ||
                snap.stage == AppUpdateStage.installing);

        final showManualError =
            snap.mode == AppUpdateMode.manual && snap.stage == AppUpdateStage.error;

        final showReadyAction = snap.stage == AppUpdateStage.readyToInstall &&
            snap.manifest != null &&
            snap.readyApkPath != null;

        final hasNextVersionNotes = snap.manifest != null &&
            snap.stage != AppUpdateStage.upToDate;

        final currentVer = buildInfo != null
            ? '当前版本 v${buildInfo!.versionName} (${buildInfo!.versionCode})'
            : '从阿里云 OSS 检查 Android 新版本';

        final subtitleText = _buildSubtitle(snap, currentVer);

        return Card(
          clipBehavior: Clip.antiAlias,
          child: Column(
            children: [
              ListTile(
                leading: Icon(
                  showReadyAction
                      ? Icons.system_update_rounded
                      : Icons.update_rounded,
                  color: (showReadyAction || snap.manifest != null)
                      ? tokens.accent
                      : tokens.muted,
                ),
                title: Row(
                  children: [
                    const Text('检查更新'),
                    if (snap.manifest != null &&
                        snap.stage != AppUpdateStage.upToDate) ...[
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 7,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: tokens.accent.withValues(alpha: 0.14),
                          borderRadius: BorderRadius.circular(6),
                        ),
                        child: Text(
                          'v${snap.manifest!.versionName}',
                          style: JournalTheme.monoMeta(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: tokens.accent,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
                subtitle: Text(
                  subtitleText,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12),
                ),
                trailing: isManualActive
                    ? SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: tokens.accent,
                        ),
                      )
                    : showReadyAction
                        ? FilledButton.tonal(
                            onPressed: () {
                              unawaited(
                                service.triggerInstall(fromManual: true),
                              );
                            },
                            child: const Text('安装'),
                          )
                        : const Icon(Icons.chevron_right_rounded),
                onTap: isManualActive
                    ? null
                    : () {
                        unawaited(service.checkAndDownloadManually());
                      },
              ),
              if (hasNextVersionNotes)
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: InkWell(
                      key: const Key('app_update_preview_notes_btn'),
                      borderRadius: BorderRadius.circular(8),
                      onTap: () {
                        unawaited(
                          showNextVersionPreviewSheet(
                            context,
                            service: service,
                          ),
                        );
                      },
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 6,
                          vertical: 4,
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(
                              Icons.article_outlined,
                              size: 14,
                              color: tokens.accent,
                            ),
                            const SizedBox(width: 5),
                            Text(
                              '查看 v${snap.manifest!.versionName} 更新日志',
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: tokens.accent,
                              ),
                            ),
                            const SizedBox(width: 2),
                            Icon(
                              Icons.chevron_right_rounded,
                              size: 15,
                              color: tokens.accent,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              if (isManualActive && snap.stage != AppUpdateStage.checking)
                _buildInlineProgressSection(context, snap),
              if (showManualError) _buildInlineErrorSection(context, snap),
              const Divider(height: 1),
              SwitchListTile(
                secondary: Icon(
                  Icons.cloud_download_outlined,
                  color: tokens.muted,
                ),
                title: const Text('自动静默下载更新'),
                subtitle: const Text(
                  '发现新版本时后台静默下载，校验完成后再询问是否更新',
                  style: TextStyle(fontSize: 12),
                ),
                value: snap.autoDownloadEnabled,
                onChanged: service.setAutoDownloadEnabled,
              ),
              const Divider(height: 1),
              ListTile(
                key: const Key('app_update_version_history_tile'),
                leading: Icon(
                  Icons.history_rounded,
                  color: tokens.muted,
                ),
                title: const Text('版本历程'),
                subtitle: const Text(
                  '查看 Koda 的版本成长记录',
                  style: TextStyle(fontSize: 12),
                ),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () {
                  unawaited(
                    Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => VersionHistoryPage(
                          service: service,
                          currentVersionName: buildInfo?.versionName,
                        ),
                      ),
                    ),
                  );
                },
              ),
            ],
          ),
        );
      },
    );
  }

  String _buildSubtitle(AppUpdateSnapshot snap, String fallback) {
    switch (snap.stage) {
      case AppUpdateStage.checking:
        return snap.statusMessage ?? '正在检查更新…';
      case AppUpdateStage.upToDate:
        return snap.statusMessage ?? '当前已是最新版本';
      case AppUpdateStage.downloading:
        if (snap.mode == AppUpdateMode.manual) {
          return '后台下载中，可随时离开此页面继续使用';
        }
        return fallback;
      case AppUpdateStage.verifying:
        return snap.mode == AppUpdateMode.manual
            ? (snap.statusMessage ?? '正在校验安装包完整性…')
            : fallback;
      case AppUpdateStage.readyToInstall:
        final v = snap.manifest?.versionName ?? '';
        return snap.statusMessage ??
            (v.isNotEmpty ? '新版本 v$v 已下载并校验完成，点击立即安装' : fallback);
      case AppUpdateStage.installing:
        return snap.statusMessage ?? '正在调起系统安装器…';
      case AppUpdateStage.available:
        if (snap.manifest != null) {
          if (snap.downloadedBytes > 0) {
            return '发现新版本 v${snap.manifest!.versionName}（已下载 ${formatUpdateSize(snap.downloadedBytes)}，点击继续）';
          }
          return '发现新版本 v${snap.manifest!.versionName}，点击立即下载并安装';
        }
        return fallback;
      case AppUpdateStage.error:
        if (snap.mode == AppUpdateMode.manual) {
          return snap.errorMessage ?? '更新失败，请重试';
        }
        return fallback;
      case AppUpdateStage.idle:
        return fallback;
    }
  }

  Widget _buildInlineProgressSection(
    BuildContext context,
    AppUpdateSnapshot snap,
  ) {
    final tokens = context.skinTokens;
    final progress =
        snap.stage == AppUpdateStage.downloading ? snap.progress : null;
    final percentText = progress != null
        ? '${(progress * 100).round()}%'
        : (snap.stage == AppUpdateStage.verifying ? '校验中' : '');
    final sizeText = snap.totalBytes > 0
        ? '${formatUpdateSize(snap.downloadedBytes)} / ${formatUpdateSize(snap.totalBytes)}'
        : '';

    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: progress,
              minHeight: 6,
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: Text(
                  snap.statusMessage ?? '正在下载…',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11.5, color: tokens.muted),
                ),
              ),
              if (sizeText.isNotEmpty) ...[
                const SizedBox(width: 8),
                Text(
                  percentText.isNotEmpty ? '$sizeText · $percentText' : sizeText,
                  style: JournalTheme.monoMeta(
                    fontSize: 11,
                    color: tokens.subtle,
                  ),
                ),
              ],
              if (snap.stage == AppUpdateStage.downloading) ...[
                const SizedBox(width: 4),
                TextButton(
                  style: TextButton.styleFrom(
                    padding: const EdgeInsets.symmetric(horizontal: 8),
                    minimumSize: const Size(0, 28),
                    tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                  onPressed: () {
                    unawaited(service.cancelDownload());
                  },
                  child: const Text('取消', style: TextStyle(fontSize: 12)),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildInlineErrorSection(
    BuildContext context,
    AppUpdateSnapshot snap,
  ) {
    final tokens = context.skinTokens;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: tokens.error.withValues(alpha: 0.08),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: tokens.error.withValues(alpha: 0.28)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              snap.errorMessage ?? '更新失败，请检查网络后重试',
              style: TextStyle(fontSize: 12, color: tokens.error),
            ),
            const SizedBox(height: 8),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                if (snap.manifest != null)
                  TextButton(
                    onPressed: () {
                      unawaited(service.openBrowserDownload());
                    },
                    child: const Text('浏览器下载'),
                  ),
                const SizedBox(width: 8),
                FilledButton.tonal(
                  onPressed: () {
                    unawaited(service.checkAndDownloadManually());
                  },
                  child: const Text('重试'),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
