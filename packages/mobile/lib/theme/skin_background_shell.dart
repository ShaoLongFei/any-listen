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
      if (tokens.hasAmbientGlow) {
        final rawTop = tokens.ambientGlowTop ?? tokens.accent.withValues(alpha: 0.14);
        final rawBottom = tokens.ambientGlowBottom ?? tokens.wash.withValues(alpha: 0.18);
        final intensity = isPlayDetail ? 1.0 : 0.52;
        final topColor = Color.alphaBlend(
          rawTop.withValues(alpha: (rawTop.a * intensity).clamp(0.0, 1.0)),
          tokens.paper,
        );
        final midColor = isPlayDetail
            ? Color.alphaBlend(
                tokens.accent.withValues(alpha: tokens.isDark ? 0.08 : 0.05),
                tokens.paper,
              )
            : tokens.paper;
        final bottomColor = Color.alphaBlend(
          rawBottom.withValues(alpha: (rawBottom.a * intensity).clamp(0.0, 1.0)),
          tokens.paper,
        );
        return DecoratedBox(
          decoration: BoxDecoration(
            color: tokens.paper,
            gradient: LinearGradient(
              begin: Alignment.topRight,
              end: Alignment.bottomLeft,
              colors: [topColor, midColor, bottomColor],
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
