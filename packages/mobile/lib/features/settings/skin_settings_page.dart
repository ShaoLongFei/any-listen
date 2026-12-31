import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../../theme/skin_registry.dart';
import 'skin_gallery_section.dart';

class SkinSettingsPage extends ConsumerWidget {
  const SkinSettingsPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final activeSkin = ref.watch(activeSkinProvider);
    final isDefault = activeSkin.id == SkinRegistry.defaultSkinId;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          title: const Text('外观与皮肤'),
          actions: [
            if (!isDefault)
              TextButton(
                onPressed: () => ref
                    .read(activeSkinIdProvider.notifier)
                    .select(SkinRegistry.defaultSkinId),
                child: const Text('恢复默认'),
              ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            _ActiveSkinOverviewCard(skin: activeSkin),
            const SizedBox(height: 20),
            const SkinGallerySection(showHeader: false),
          ],
        ),
      ),
    );
  }
}

class _ActiveSkinOverviewCard extends StatelessWidget {
  const _ActiveSkinOverviewCard({required this.skin});

  final AppSkinSpec skin;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final groupLabel = skin.group == AppSkinGroup.ip ? 'IP 联名' : '质感风格';
    final modeLabel = skin.isDark ? '深色模式' : '浅色模式';
    final navIcons = skin.navIcons;

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                SkinPreviewThumbnail(skin: skin, size: 54, borderRadius: 14),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '当前皮肤',
                        style: TextStyle(fontSize: 11.5, color: tokens.subtle),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        skin.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: JournalTheme.displaySerif(
                          fontSize: 17,
                          color: tokens.ink,
                        ),
                      ),
                      if (skin.tagline.isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(
                          skin.tagline,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12, color: tokens.muted),
                        ),
                      ],
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        children: [
                          _SkinMetaChip(label: groupLabel, color: tokens.accent),
                          _SkinMetaChip(label: modeLabel, color: tokens.muted),
                          if (navIcons != null)
                            _SkinMetaChip(label: '专属导航图标', color: tokens.success),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
            if (navIcons != null) ...[
              const Divider(height: 22),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceAround,
                children: [
                  _NavStickerPreview(assetPath: navIcons.discover, label: '发现'),
                  _NavStickerPreview(assetPath: navIcons.charts, label: '榜单'),
                  _NavStickerPreview(assetPath: navIcons.songlists, label: '歌单'),
                  _NavStickerPreview(assetPath: navIcons.favorites, label: '收藏'),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _SkinMetaChip extends StatelessWidget {
  const _SkinMetaChip({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: color.withValues(alpha: 0.28)),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w600,
          color: color,
        ),
      ),
    );
  }
}

class _NavStickerPreview extends StatelessWidget {
  const _NavStickerPreview({required this.assetPath, required this.label});

  final String assetPath;
  final String label;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Image.asset(
          assetPath,
          width: 26,
          height: 26,
          fit: BoxFit.contain,
          filterQuality: FilterQuality.medium,
          errorBuilder: (_, _, _) => Icon(
            Icons.auto_awesome_rounded,
            size: 20,
            color: tokens.subtle,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          label,
          style: TextStyle(fontSize: 11, color: tokens.muted),
        ),
      ],
    );
  }
}
