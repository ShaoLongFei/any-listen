import 'package:flutter/material.dart';

import 'app_skin.dart';

/// Wraps mobile pages with the active skin's full-screen background.
///
/// For pure style skins this paints the solid skin paper color (or subtle
/// gradient on PlayDetail). For IP illustration skins it renders the portrait
/// artwork behind a soft vertical readability scrim — keeping list scrolling
/// at 60fps without per-item BackdropFilter overhead.
class SkinBackgroundShell extends StatelessWidget {
  const SkinBackgroundShell({
    super.key,
    required this.child,
    this.isPlayDetail = false,
  });

  final Widget child;
  final bool isPlayDetail;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final cs = Theme.of(context).colorScheme;

    if (!tokens.hasBackdrop) {
      final isKodaAurora =
          tokens.skinId == 'koda_aurora_night' || tokens.skinId == 'koda_aurora';
      if (isKodaAurora) {
        final topGlow = tokens.isDark
            ? const Color(0x26FF7882)
            : const Color(0x1AE13279);
        final midGlow = tokens.isDark
            ? const Color(0x1FE13279)
            : const Color(0x12FF7882);
        final bottomGlow = tokens.isDark
            ? const Color(0x265B34E8)
            : const Color(0x145B34E8);
        return DecoratedBox(
          decoration: BoxDecoration(
            color: tokens.paper,
            gradient: LinearGradient(
              begin: Alignment.topRight,
              end: Alignment.bottomLeft,
              colors: isPlayDetail
                  ? [
                      Color.alphaBlend(topGlow, tokens.paper),
                      Color.alphaBlend(midGlow, tokens.paper),
                      Color.alphaBlend(bottomGlow, tokens.paper),
                    ]
                  : [
                      Color.alphaBlend(topGlow.withValues(alpha: topGlow.a * 0.55), tokens.paper),
                      tokens.paper,
                      Color.alphaBlend(bottomGlow.withValues(alpha: bottomGlow.a * 0.55), tokens.paper),
                    ],
              stops: const [0.0, 0.48, 1.0],
            ),
          ),
          child: child,
        );
      }
      if (!isPlayDetail) {
        return ColoredBox(color: tokens.paper, child: child);
      }
      return DecoratedBox(
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [
              cs.primaryContainer.withValues(alpha: 0.42),
              cs.surface,
              cs.surfaceContainerLow,
            ],
            stops: const [0.0, 0.42, 1.0],
          ),
        ),
        child: child,
      );
    }

    final scrimTop = isPlayDetail ? tokens.playDetailScrimTop : tokens.backdropScrimTop;
    final scrimBottom = isPlayDetail ? tokens.playDetailScrimBottom : tokens.backdropScrimBottom;
    final scrimMid = isPlayDetail
        ? Color.lerp(scrimTop, scrimBottom, 0.45)!
        : Color.lerp(scrimTop, scrimBottom, 0.52)!;

    return Stack(
      fit: StackFit.expand,
      children: [
        DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: tokens.previewColors.length >= 2
                  ? tokens.previewColors
                  : [tokens.paper, tokens.side],
            ),
          ),
        ),
        Image.asset(
          tokens.backdropAsset!,
          fit: BoxFit.cover,
          alignment: Alignment.bottomCenter,
          gaplessPlayback: true,
          errorBuilder: (_, _, _) => const SizedBox.shrink(),
        ),
        DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topCenter,
              end: Alignment.bottomCenter,
              colors: [scrimTop, scrimMid, scrimBottom],
              stops: const [0.0, 0.56, 1.0],
            ),
          ),
        ),
        child,
      ],
    );
  }
}
