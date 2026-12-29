import 'package:flutter/material.dart';

import '../../core/player/background_keepalive.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';

/// Displays a concise OEM-specific keep-alive confirmation dialog as Step 3 of the
/// automatic chained onboarding flow (after notification & battery whitelist dialogs).
///
/// Returns `true` if the user chose to jump directly to their OEM battery settings page.
Future<bool> showKeepAliveOemGuideDialog(
  BuildContext context,
  BackgroundKeepAliveStatus status,
) async {
  final tokens = context.skinTokens;
  final result = await showDialog<bool>(
    context: context,
    builder: (ctx) {
      return AlertDialog(
        title: Row(
          children: [
            Icon(Icons.shield_outlined, color: tokens.accent, size: 22),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                '完成后台播放保活',
                style: JournalTheme.displaySerif(fontSize: 18),
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _StepRow(
              label: '媒体通知权限',
              done: status.notificationGranted,
              tokens: tokens,
            ),
            const SizedBox(height: 6),
            _StepRow(
              label: '忽略系统电池优化',
              done: status.ignoringBatteryOptimizations,
              tokens: tokens,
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
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    '最后一步 · ${status.oemPolicyTitle}',
                    style: TextStyle(
                      fontSize: 13.5,
                      fontWeight: FontWeight.w700,
                      color: tokens.ink,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    status.oemPolicySubtitle,
                    style: TextStyle(
                      fontSize: 12.5,
                      height: 1.4,
                      color: tokens.muted,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 10),
            Text(
              '暂停 30 分钟后会自动释放前台服务以省电，后续也可在「设置 → 后台播放保活」随时调整。',
              style: TextStyle(fontSize: 11.5, height: 1.4, color: tokens.subtle),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('稍后再说'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('前往设置'),
          ),
        ],
      );
    },
  );
  return result == true;
}

class _StepRow extends StatelessWidget {
  const _StepRow({
    required this.label,
    required this.done,
    required this.tokens,
  });

  final String label;
  final bool done;
  final AppSkinTokens tokens;

  @override
  Widget build(BuildContext context) {
    final color = done ? tokens.success : tokens.warning;
    return Row(
      children: [
        Icon(
          done ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded,
          size: 16,
          color: color,
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
            label,
            style: TextStyle(fontSize: 13, color: tokens.ink),
          ),
        ),
        Text(
          done ? '已开启' : '未开启',
          style: TextStyle(
            fontSize: 12,
            fontWeight: FontWeight.w600,
            color: color,
          ),
        ),
      ],
    );
  }
}
