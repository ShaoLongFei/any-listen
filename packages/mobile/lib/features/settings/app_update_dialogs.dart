import 'package:flutter/material.dart';

import '../../core/update/app_update_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';

String formatUpdateSize(int bytes) {
  if (bytes >= 1024 * 1024 * 1024) {
    return '${(bytes / (1024 * 1024 * 1024)).toStringAsFixed(2)} GB';
  }
  if (bytes >= 1024 * 1024) {
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }
  if (bytes >= 1024) {
    return '${(bytes / 1024).toStringAsFixed(1)} KB';
  }
  return '$bytes B';
}

/// Shown ONLY after a silent background download completes and passes SHA-256 verification.
Future<void> showSilentUpdateReadyDialog(
  BuildContext context,
  AppUpdateManifest manifest, {
  required VoidCallback onInstall,
  required VoidCallback onSkip,
  required VoidCallback onDefer,
}) async {
  final tokens = context.skinTokens;
  final notes = manifest.releaseNotes.trim().isNotEmpty
      ? manifest.releaseNotes.trim()
      : '包含性能优化与稳定性修复。';

  final action = await showDialog<String>(
    context: context,
    barrierDismissible: true,
    builder: (ctx) => AlertDialog(
      title: Row(
        children: [
          Icon(Icons.system_update_rounded, color: tokens.accent, size: 22),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '发现新版本 v${manifest.versionName}',
              style: JournalTheme.displaySerif(fontSize: 18),
            ),
          ),
        ],
      ),
      content: ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: 280),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                '安装包已后台下载并校验完成（${formatUpdateSize(manifest.apk.sizeBytes)}），是否立即更新？',
                style: TextStyle(fontSize: 13, color: tokens.muted),
              ),
              const SizedBox(height: 12),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: tokens.washSoft,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: tokens.line),
                ),
                child: Text(
                  notes,
                  style: TextStyle(
                    fontSize: 13,
                    height: 1.5,
                    color: tokens.ink,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop('skip'),
          child: Text('跳过此版本', style: TextStyle(color: tokens.muted)),
        ),
        TextButton(
          onPressed: () => Navigator.of(ctx).pop('defer'),
          child: const Text('稍后再说'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(ctx).pop('install'),
          child: const Text('立即更新'),
        ),
      ],
    ),
  );

  if (action == 'install') {
    onInstall();
  } else if (action == 'skip') {
    onSkip();
  } else {
    onDefer();
  }
}

/// One-time guidance when Android requires enabling "Install unknown apps" for Koda.
/// Returns `true` if user agreed to open system settings, `false` if cancelled.
Future<bool> showInstallPermissionGuideDialog(
  BuildContext context, {
  required VoidCallback onOpenSettings,
}) async {
  final tokens = context.skinTokens;
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Row(
        children: [
          Icon(Icons.verified_user_outlined, color: tokens.accent, size: 22),
          const SizedBox(width: 8),
          const Expanded(child: Text('需要开启安装权限')),
        ],
      ),
      content: const Text(
        '首次通过应用内更新需要允许「Koda」安装应用。请在接下来的系统页面打开开关，返回 Koda 后会自动继续安装。',
        style: TextStyle(fontSize: 13.5, height: 1.5),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(ctx).pop(false),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(ctx).pop(true),
          child: const Text('去授权'),
        ),
      ],
    ),
  );

  if (confirmed == true) {
    onOpenSettings();
    return true;
  }
  return false;
}
