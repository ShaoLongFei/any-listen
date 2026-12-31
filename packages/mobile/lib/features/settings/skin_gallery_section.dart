import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_registry.dart';

class SkinGallerySection extends ConsumerWidget {
  const SkinGallerySection({
    super.key,
    this.showHeader = true,
  });

  final bool showHeader;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final activeId = ref.watch(activeSkinIdProvider);
    final tokens = context.skinTokens;
    final styleSkins = SkinRegistry.styleSkins;
    final ipSkins = SkinRegistry.ipSkins;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (showHeader)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text(
              '外观与皮肤',
              style: JournalTheme.displaySerif(fontSize: 17, color: tokens.ink),
            ),
          ),
        _GroupLabel(title: '质感风格', count: styleSkins.length),
        const SizedBox(height: 8),
        _SkinCardGrid(
          skins: styleSkins,
          activeId: activeId,
          onSelect: (id) => ref.read(activeSkinIdProvider.notifier).select(id),
        ),
        if (ipSkins.isNotEmpty) ...[
          const SizedBox(height: 16),
          _GroupLabel(title: 'IP 联名', count: ipSkins.length),
          const SizedBox(height: 8),
          _SkinCardGrid(
            skins: ipSkins,
            activeId: activeId,
            onSelect: (id) => ref.read(activeSkinIdProvider.notifier).select(id),
          ),
        ],
      ],
    );
  }
}

/// Compact square thumbnail preview for a skin (IP artwork or style swatch).
class SkinPreviewThumbnail extends StatelessWidget {
  const SkinPreviewThumbnail({
    super.key,
    required this.skin,
    this.size = 42,
    this.borderRadius = 11,
  });

  final AppSkinSpec skin;
  final double size;
  final double borderRadius;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final radius = BorderRadius.circular(borderRadius);

    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        borderRadius: radius,
        border: Border.all(
          color: tokens.line.withValues(alpha: 0.85),
          width: 1,
        ),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular((borderRadius - 1).clamp(0, borderRadius)),
        child: skin.hasBackdrop && skin.thumbAsset != null
            ? _IpThumbPreview(skin: skin)
            : _CompactStyleSwatch(skin: skin),
      ),
    );
  }
}

class _CompactStyleSwatch extends StatelessWidget {
  const _CompactStyleSwatch({required this.skin});

  final AppSkinSpec skin;

  @override
  Widget build(BuildContext context) {
    final hasGradient = skin.previewColors.length >= 2;
    return Container(
      decoration: BoxDecoration(
        color: hasGradient ? null : skin.paper,
        gradient: hasGradient
            ? LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: skin.previewColors,
              )
            : null,
      ),
      padding: const EdgeInsets.all(5),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 11,
                height: 4,
                decoration: BoxDecoration(
                  color: skin.accent,
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
              const Spacer(),
              Container(
                width: 6,
                height: 6,
                decoration: BoxDecoration(
                  color: skin.wash,
                  shape: BoxShape.circle,
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Expanded(
            child: Container(
              width: double.infinity,
              decoration: BoxDecoration(
                color: skin.surface,
                borderRadius: BorderRadius.circular(4),
                border: Border.all(
                  color: skin.line.withValues(alpha: 0.65),
                  width: 0.6,
                ),
              ),
              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 3),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    width: 16,
                    height: 3,
                    decoration: BoxDecoration(
                      color: skin.ink.withValues(alpha: 0.72),
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                  const SizedBox(height: 2.5),
                  Container(
                    width: 10,
                    height: 2.5,
                    decoration: BoxDecoration(
                      color: skin.muted.withValues(alpha: 0.55),
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _GroupLabel extends StatelessWidget {
  const _GroupLabel({required this.title, required this.count});

  final String title;
  final int count;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    return Row(
      children: [
        Text(
          title,
          style: TextStyle(
            fontSize: 12.5,
            fontWeight: FontWeight.w600,
            color: tokens.muted,
          ),
        ),
        const SizedBox(width: 6),
        Text(
          '$count',
          style: JournalTheme.monoMeta(fontSize: 11, color: tokens.subtle),
        ),
      ],
    );
  }
}

class _SkinCardGrid extends StatelessWidget {
  const _SkinCardGrid({
    required this.skins,
    required this.activeId,
    required this.onSelect,
  });

  final List<AppSkinSpec> skins;
  final String activeId;
  final ValueChanged<String> onSelect;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        const columns = 3;
        const spacing = 10.0;
        final itemWidth = (constraints.maxWidth - spacing * (columns - 1)) / columns;
        final itemHeight = itemWidth / 0.82;
        return Wrap(
          spacing: spacing,
          runSpacing: spacing,
          children: skins
              .map(
                (skin) => SizedBox(
                  width: itemWidth,
                  height: itemHeight,
                  child: _SkinPreviewCard(
                    skin: skin,
                    selected: skin.id == activeId,
                    onTap: () => onSelect(skin.id),
                  ),
                ),
              )
              .toList(growable: false),
        );
      },
    );
  }
}

class _SkinPreviewCard extends StatelessWidget {
  const _SkinPreviewCard({
    required this.skin,
    required this.selected,
    required this.onTap,
  });

  final AppSkinSpec skin;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final radius = BorderRadius.circular(14);

    return Material(
      color: tokens.elevatedCardColor,
      borderRadius: radius,
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Container(
          decoration: BoxDecoration(
            borderRadius: radius,
            border: Border.all(
              color: selected ? tokens.accent : tokens.line.withValues(alpha: 0.75),
              width: selected ? 2.2 : 1,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    if (skin.hasBackdrop && skin.thumbAsset != null)
                      _IpThumbPreview(skin: skin)
                    else
                      _StyleSwatchPreview(skin: skin),
                    if (selected)
                      Positioned(
                        top: 6,
                        right: 6,
                        child: Container(
                          width: 20,
                          height: 20,
                          decoration: BoxDecoration(
                            color: tokens.accent,
                            shape: BoxShape.circle,
                            boxShadow: const [
                              BoxShadow(
                                color: Color(0x40000000),
                                blurRadius: 4,
                                offset: Offset(0, 1),
                              ),
                            ],
                          ),
                          child: Icon(
                            Icons.check_rounded,
                            size: 13,
                            color: tokens.accentInk,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 6),
                decoration: BoxDecoration(
                  border: Border(
                    top: BorderSide(color: tokens.line.withValues(alpha: 0.55), width: 0.8),
                  ),
                ),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        skin.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 11.5,
                          fontWeight: selected ? FontWeight.w700 : FontWeight.w600,
                          color: selected ? tokens.accent : tokens.ink,
                        ),
                      ),
                    ),
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        color: skin.accent,
                        shape: BoxShape.circle,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StyleSwatchPreview extends StatelessWidget {
  const _StyleSwatchPreview({required this.skin});

  final AppSkinSpec skin;

  @override
  Widget build(BuildContext context) {
    final hasGradient = skin.previewColors.length >= 2;
    final accentGrad = skin.effectiveAccentGradient;
    return Container(
      decoration: BoxDecoration(
        color: hasGradient ? null : skin.paper,
        gradient: hasGradient
            ? LinearGradient(
                begin: Alignment.topLeft,
                end: Alignment.bottomRight,
                colors: skin.previewColors,
              )
            : null,
      ),
      padding: const EdgeInsets.all(7),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text(
                'Aa',
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  height: 1.0,
                  color: skin.ink.withValues(alpha: 0.9),
                  fontFamilyFallback: skin.useSerifDisplay
                      ? JournalTheme.serifFallback
                      : JournalTheme.sansFallback,
                ),
              ),
              const Spacer(),
              Container(
                width: 14,
                height: 5,
                decoration: BoxDecoration(
                  gradient: LinearGradient(colors: accentGrad),
                  borderRadius: BorderRadius.circular(99),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Expanded(
            child: Container(
              width: double.infinity,
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: skin.surface.withValues(alpha: skin.isDark ? 0.86 : 0.92),
                borderRadius: BorderRadius.circular((skin.cardRadius * 0.45).clamp(4, 12)),
                border: Border.all(color: skin.line.withValues(alpha: 0.7), width: 0.8),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Container(
                    width: 44,
                    height: 4.5,
                    decoration: BoxDecoration(
                      color: skin.ink.withValues(alpha: 0.75),
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                  const SizedBox(height: 4.5),
                  Container(
                    width: 28,
                    height: 3.5,
                    decoration: BoxDecoration(
                      color: skin.muted.withValues(alpha: 0.6),
                      borderRadius: BorderRadius.circular(99),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 5),
          Container(
            height: 11,
            padding: const EdgeInsets.symmetric(horizontal: 4),
            decoration: BoxDecoration(
              color: skin.side.withValues(alpha: 0.9),
              borderRadius: BorderRadius.circular(5),
              border: Border.all(color: skin.line.withValues(alpha: 0.55), width: 0.6),
            ),
            child: Row(
              children: [
                Container(
                  width: 6,
                  height: 6,
                  decoration: BoxDecoration(
                    gradient: LinearGradient(colors: accentGrad),
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 4),
                Expanded(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(99),
                    child: SizedBox(
                      height: 2.5,
                      child: Stack(
                        children: [
                          ColoredBox(
                            color: skin.line.withValues(alpha: 0.7),
                            child: const SizedBox.expand(),
                          ),
                          FractionallySizedBox(
                            widthFactor: 0.64,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(colors: accentGrad),
                              ),
                              child: const SizedBox.expand(),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _IpThumbPreview extends StatelessWidget {
  const _IpThumbPreview({required this.skin});

  final AppSkinSpec skin;

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: skin.previewColors.length >= 2
                  ? skin.previewColors
                  : [skin.paper, skin.side],
            ),
          ),
        ),
        Image.asset(
          skin.thumbAsset!,
          fit: BoxFit.cover,
          alignment: Alignment.bottomCenter,
          errorBuilder: (_, _, _) => const SizedBox.shrink(),
        ),
      ],
    );
  }
}
