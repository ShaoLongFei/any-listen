import 'package:flutter/material.dart';

import '../../core/player/background_keepalive.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';

/// Displays a pre-flight explanation and consent dialog on app entry BEFORE triggering any
/// Android system permission dialogs.
///
/// Returns `true` if the user agreed to start the guided configuration flow.
Future<bool> showKeepAliveIntroConsentDialog(
  BuildContext context,
  BackgroundKeepAliveStatus status,
) async {
  final tokens = context.skinTokens;
  final needsNotif = status.sdkInt >= 33 && !status.notificationGranted;
  final needsBattery = !status.ignoringBatteryOptimizations;
  final onlyOemLeft = !needsNotif && !needsBattery && status.hasOemBatterySettings;

  final items = <({IconData icon, String title, String desc})>[
    if (needsNotif)
      (
        icon: Icons.notifications_active_outlined,
        title: '媒体通知权限',
        desc: '用于显示锁屏和通知栏播控，并维持正规媒体前台服务',
      ),
    if (needsBattery)
      (
        icon: Icons.battery_saver_rounded,
        title: '忽略系统电池优化',
        desc: '防止息屏或后台切歌时被系统限制网络或冻结进程',
      ),
    if (status.hasOemBatterySettings)
      (
        icon: Icons.shield_outlined,
        title: status.oemPolicyTitle,
        desc: status.oemPolicySubtitle,
      ),
  ];

  final result = await showDialog<bool>(
    context: context,
    barrierDismissible: false,
    builder: (ctx) {
      return AlertDialog(
        title: Row(
          children: [
            Icon(Icons.music_note_rounded, color: tokens.accent, size: 22),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                '开启后台听歌防中断',
                style: JournalTheme.displaySerif(fontSize: 18),
              ),
            ),
          ],
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                '为避免切到后台或息屏后音乐被系统中断，建议依次完成以下配置：',
                style: TextStyle(fontSize: 13, height: 1.45, color: tokens.ink),
              ),
              const SizedBox(height: 12),
              for (var i = 0; i < items.length; i++) ...[
                _IntroItemTile(
                  index: i + 1,
                  icon: items[i].icon,
                  title: items[i].title,
                  desc: items[i].desc,
                  tokens: tokens,
                ),
                if (i != items.length - 1) const SizedBox(height: 8),
              ],
              const SizedBox(height: 12),
              Text(
                '仅在播放期间保持前台服务，暂停 30 分钟后自动释放省电；歌单与榜单正在后台为您同步加载。',
                style: TextStyle(fontSize: 11.5, height: 1.45, color: tokens.subtle),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('暂不开启'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text(onlyOemLeft ? '同意并前往设置' : '同意并开始配置'),
          ),
        ],
      );
    },
  );
  return result == true;
}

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

class _IntroItemTile extends StatelessWidget {
  const _IntroItemTile({
    required this.index,
    required this.icon,
    required this.title,
    required this.desc,
    required this.tokens,
  });

  final int index;
  final IconData icon;
  final String title;
  final String desc;
  final AppSkinTokens tokens;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
      decoration: BoxDecoration(
        color: tokens.washSoft,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: tokens.line),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.only(top: 1),
            child: Icon(icon, size: 17, color: tokens.accent),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '$index. $title',
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: tokens.ink,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  desc,
                  style: TextStyle(fontSize: 12, height: 1.35, color: tokens.muted),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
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
