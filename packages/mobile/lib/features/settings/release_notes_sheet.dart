import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/update/app_update_models.dart';
import '../../core/update/app_update_service.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import 'app_update_dialogs.dart';
import 'release_notes_markdown.dart';

/// Concise bottom sheet previewing the next available release notes on mobile.
Future<void> showNextVersionPreviewSheet(
  BuildContext context, {
  required AppUpdateService service,
}) async {
  final initialManifest = service.state.value.manifest;
  if (initialManifest == null) return;

  await showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    showDragHandle: true,
    builder: (ctx) => _NextVersionPreviewSheetBody(
      service: service,
      fallbackManifest: initialManifest,
    ),
  );
}

class _NextVersionPreviewSheetBody extends StatelessWidget {
  const _NextVersionPreviewSheetBody({
    required this.service,
    required this.fallbackManifest,
  });

  final AppUpdateService service;
  final AppUpdateManifest fallbackManifest;

  String _formatDateBadge(String publishedAt) {
    final trimmed = publishedAt.trim();
    if (trimmed.length >= 10 && RegExp(r'^\d{4}-\d{2}-\d{2}').hasMatch(trimmed)) {
      return trimmed.substring(0, 10);
    }
    return '';
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final maxHeight = MediaQuery.sizeOf(context).height * 0.72;

    return ValueListenableBuilder<AppUpdateSnapshot>(
      valueListenable: service.state,
      builder: (context, snap, _) {
        final manifest = snap.manifest ?? fallbackManifest;
        final dateBadge = _formatDateBadge(manifest.publishedAt);
        final notes = manifest.releaseNotes.trim().isNotEmpty
            ? manifest.releaseNotes.trim()
            : '包含性能优化与稳定性修复。';

        final isReady = snap.stage == AppUpdateStage.readyToInstall &&
            snap.readyApkPath != null;
        final isDownloading = snap.mode == AppUpdateMode.manual &&
            (snap.stage == AppUpdateStage.downloading ||
                snap.stage == AppUpdateStage.verifying ||
                snap.stage == AppUpdateStage.installing);

        return ConstrainedBox(
          constraints: BoxConstraints(maxHeight: maxHeight),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Icon(
                      Icons.new_releases_outlined,
                      color: tokens.accent,
                      size: 22,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        '新版本 v${manifest.versionName}',
                        style: JournalTheme.displaySerif(
                          fontSize: 19,
                          color: tokens.ink,
                        ),
                      ),
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: tokens.accent.withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(
                        formatUpdateSize(manifest.apk.sizeBytes),
                        style: JournalTheme.monoMeta(
                          fontSize: 11,
                          fontWeight: FontWeight.w600,
                          color: tokens.accent,
                        ),
                      ),
                    ),
                  ],
                ),
                if (dateBadge.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    '发布日期 $dateBadge · Build ${manifest.versionCode}',
                    style: JournalTheme.monoMeta(
                      fontSize: 11.5,
                      color: tokens.subtle,
                    ),
                  ),
                ],
                const SizedBox(height: 14),
                Flexible(
                  child: SingleChildScrollView(
                    child: Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: tokens.washSoft,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: tokens.line),
                      ),
                      child: ReleaseNotesMarkdown(markdown: notes),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                if (isDownloading) ...[
                  ClipRRect(
                    borderRadius: BorderRadius.circular(4),
                    child: LinearProgressIndicator(
                      value: snap.stage == AppUpdateStage.downloading
                          ? snap.progress
                          : null,
                      minHeight: 6,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          snap.statusMessage ?? '后台下载中…',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12, color: tokens.muted),
                        ),
                      ),
                      TextButton(
                        onPressed: () => Navigator.of(context).pop(),
                        child: const Text('收起，继续后台下载'),
                      ),
                    ],
                  ),
                ] else
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: () => Navigator.of(context).pop(),
                          child: const Text('稍后再看'),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        flex: 2,
                        child: FilledButton(
                          onPressed: () {
                            Navigator.of(context).pop();
                            if (isReady) {
                              unawaited(
                                service.triggerInstall(fromManual: true),
                              );
                            } else {
                              unawaited(service.checkAndDownloadManually());
                            }
                          },
                          child: Text(isReady ? '立即安装' : '下载并安装'),
                        ),
                      ),
                    ],
                  ),
              ],
            ),
          ),
        );
      },
    );
  }
}
