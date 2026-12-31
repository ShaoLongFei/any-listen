import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';

import 'skin_registry.dart';

enum AppSkinGroup { style, ip }

class SkinNavIcons {
  const SkinNavIcons({
    required this.discover,
    required this.charts,
    required this.songlists,
    required this.favorites,
  });

  final String discover;
  final String charts;
  final String songlists;
  final String favorites;

  List<String> get allPaths => [discover, charts, songlists, favorites];
}

class AppSkinSpec {
  const AppSkinSpec({
    required this.id,
    required this.name,
    this.tagline = '',
    required this.group,
    required this.brightness,
    required this.seed,
    required this.paper,
    required this.surface,
    required this.surfaceSubtle,
    required this.side,
    required this.wash,
    required this.washSoft,
    required this.washHover,
    required this.washActive,
    required this.ink,
    required this.muted,
    required this.subtle,
    required this.line,
    required this.lineStrong,
    required this.accent,
    required this.accentHover,
    required this.accentActive,
    required this.accentInk,
    required this.success,
    required this.successWash,
    required this.warning,
    required this.warningWash,
    required this.error,
    required this.errorWash,
    this.cardRadius = 20,
    this.buttonRadius = 999,
    this.useSerifDisplay = false,
    this.cardOpacity = 1.0,
    this.barOpacity = 1.0,
    this.backdropAsset,
    this.thumbAsset,
    this.navIcons,
    this.previewColors = const [],
    this.accentGradientColors = const [],
    this.ambientGlowTop,
    this.ambientGlowBottom,
    this.backdropScrimTop,
    this.backdropScrimBottom,
    this.playDetailScrimTop,
    this.playDetailScrimBottom,
  });

  final String id;
  final String name;
  final String tagline;
  final AppSkinGroup group;
  final Brightness brightness;
  final Color seed;
  final Color paper;
  final Color surface;
  final Color surfaceSubtle;
  final Color side;
  final Color wash;
  final Color washSoft;
  final Color washHover;
  final Color washActive;
  final Color ink;
  final Color muted;
  final Color subtle;
  final Color line;
  final Color lineStrong;
  final Color accent;
  final Color accentHover;
  final Color accentActive;
  final Color accentInk;
  final Color success;
  final Color successWash;
  final Color warning;
  final Color warningWash;
  final Color error;
  final Color errorWash;
  final double cardRadius;
  final double buttonRadius;
  final bool useSerifDisplay;
  final double cardOpacity;
  final double barOpacity;
  final String? backdropAsset;
  final String? thumbAsset;
  final SkinNavIcons? navIcons;
  final List<Color> previewColors;
  final List<Color> accentGradientColors;
  final Color? ambientGlowTop;
  final Color? ambientGlowBottom;
  final Color? backdropScrimTop;
  final Color? backdropScrimBottom;
  final Color? playDetailScrimTop;
  final Color? playDetailScrimBottom;

  bool get isDark => brightness == Brightness.dark;
  bool get hasBackdrop => group == AppSkinGroup.ip && backdropAsset != null;
  List<Color> get effectiveAccentGradient => accentGradientColors.length >= 2
      ? accentGradientColors
      : [accent, accentHover];
}

class AppSkinTokens extends ThemeExtension<AppSkinTokens> {
  const AppSkinTokens({
    required this.skinId,
    required this.tagline,
    required this.group,
    required this.isDark,
    required this.paper,
    required this.surface,
    required this.surfaceSubtle,
    required this.side,
    required this.wash,
    required this.washSoft,
    required this.washHover,
    required this.washActive,
    required this.ink,
    required this.muted,
    required this.subtle,
    required this.line,
    required this.lineStrong,
    required this.accent,
    required this.accentHover,
    required this.accentActive,
    required this.accentInk,
    required this.success,
    required this.successWash,
    required this.warning,
    required this.warningWash,
    required this.error,
    required this.errorWash,
    required this.cardRadius,
    required this.buttonRadius,
    required this.useSerifDisplay,
    required this.cardOpacity,
    required this.barOpacity,
    required this.backdropAsset,
    required this.thumbAsset,
    this.navIcons,
    required this.previewColors,
    required this.accentGradientColors,
    this.ambientGlowTop,
    this.ambientGlowBottom,
    required this.backdropScrimTop,
    required this.backdropScrimBottom,
    required this.playDetailScrimTop,
    required this.playDetailScrimBottom,
  });

  factory AppSkinTokens.fromSpec(AppSkinSpec spec) {
    return AppSkinTokens(
      skinId: spec.id,
      tagline: spec.tagline,
      group: spec.group,
      isDark: spec.isDark,
      paper: spec.paper,
      surface: spec.surface,
      surfaceSubtle: spec.surfaceSubtle,
      side: spec.side,
      wash: spec.wash,
      washSoft: spec.washSoft,
      washHover: spec.washHover,
      washActive: spec.washActive,
      ink: spec.ink,
      muted: spec.muted,
      subtle: spec.subtle,
      line: spec.line,
      lineStrong: spec.lineStrong,
      accent: spec.accent,
      accentHover: spec.accentHover,
      accentActive: spec.accentActive,
      accentInk: spec.accentInk,
      success: spec.success,
      successWash: spec.successWash,
      warning: spec.warning,
      warningWash: spec.warningWash,
      error: spec.error,
      errorWash: spec.errorWash,
      cardRadius: spec.cardRadius,
      buttonRadius: spec.buttonRadius,
      useSerifDisplay: spec.useSerifDisplay,
      cardOpacity: spec.cardOpacity,
      barOpacity: spec.barOpacity,
      backdropAsset: spec.backdropAsset,
      thumbAsset: spec.thumbAsset,
      navIcons: spec.navIcons,
      previewColors: spec.previewColors.isNotEmpty
          ? spec.previewColors
          : [spec.paper, spec.side, spec.wash],
      accentGradientColors: spec.effectiveAccentGradient,
      ambientGlowTop: spec.ambientGlowTop,
      ambientGlowBottom: spec.ambientGlowBottom,
      backdropScrimTop: spec.backdropScrimTop ?? spec.paper.withValues(alpha: 0.72),
      backdropScrimBottom: spec.backdropScrimBottom ?? spec.paper.withValues(alpha: 0.34),
      playDetailScrimTop: spec.playDetailScrimTop ?? spec.paper.withValues(alpha: 0.78),
      playDetailScrimBottom: spec.playDetailScrimBottom ?? spec.paper.withValues(alpha: 0.86),
    );
  }

  final String skinId;
  final String tagline;
  final AppSkinGroup group;
  final bool isDark;
  final Color paper;
  final Color surface;
  final Color surfaceSubtle;
  final Color side;
  final Color wash;
  final Color washSoft;
  final Color washHover;
  final Color washActive;
  final Color ink;
  final Color muted;
  final Color subtle;
  final Color line;
  final Color lineStrong;
  final Color accent;
  final Color accentHover;
  final Color accentActive;
  final Color accentInk;
  final Color success;
  final Color successWash;
  final Color warning;
  final Color warningWash;
  final Color error;
  final Color errorWash;
  final double cardRadius;
  final double buttonRadius;
  final bool useSerifDisplay;
  final double cardOpacity;
  final double barOpacity;
  final String? backdropAsset;
  final String? thumbAsset;
  final SkinNavIcons? navIcons;
  final List<Color> previewColors;
  final List<Color> accentGradientColors;
  final Color? ambientGlowTop;
  final Color? ambientGlowBottom;
  final Color backdropScrimTop;
  final Color backdropScrimBottom;
  final Color playDetailScrimTop;
  final Color playDetailScrimBottom;

  bool get hasBackdrop => group == AppSkinGroup.ip && backdropAsset != null;
  bool get hasAmbientGlow => ambientGlowTop != null || ambientGlowBottom != null;

  Color get elevatedCardColor => hasBackdrop
      ? surface.withValues(alpha: cardOpacity)
      : surfaceSubtle;

  Color get chromeBarColor => hasBackdrop
      ? side.withValues(alpha: barOpacity)
      : side;

  @override
  AppSkinTokens copyWith({
    String? skinId,
    String? tagline,
    AppSkinGroup? group,
    bool? isDark,
    Color? paper,
    Color? surface,
    Color? surfaceSubtle,
    Color? side,
    Color? wash,
    Color? washSoft,
    Color? washHover,
    Color? washActive,
    Color? ink,
    Color? muted,
    Color? subtle,
    Color? line,
    Color? lineStrong,
    Color? accent,
    Color? accentHover,
    Color? accentActive,
    Color? accentInk,
    Color? success,
    Color? successWash,
    Color? warning,
    Color? warningWash,
    Color? error,
    Color? errorWash,
    double? cardRadius,
    double? buttonRadius,
    bool? useSerifDisplay,
    double? cardOpacity,
    double? barOpacity,
    String? backdropAsset,
    String? thumbAsset,
    SkinNavIcons? navIcons,
    List<Color>? previewColors,
    List<Color>? accentGradientColors,
    Color? ambientGlowTop,
    Color? ambientGlowBottom,
    Color? backdropScrimTop,
    Color? backdropScrimBottom,
    Color? playDetailScrimTop,
    Color? playDetailScrimBottom,
  }) {
    return AppSkinTokens(
      skinId: skinId ?? this.skinId,
      tagline: tagline ?? this.tagline,
      group: group ?? this.group,
      isDark: isDark ?? this.isDark,
      paper: paper ?? this.paper,
      surface: surface ?? this.surface,
      surfaceSubtle: surfaceSubtle ?? this.surfaceSubtle,
      side: side ?? this.side,
      wash: wash ?? this.wash,
      washSoft: washSoft ?? this.washSoft,
      washHover: washHover ?? this.washHover,
      washActive: washActive ?? this.washActive,
      ink: ink ?? this.ink,
      muted: muted ?? this.muted,
      subtle: subtle ?? this.subtle,
      line: line ?? this.line,
      lineStrong: lineStrong ?? this.lineStrong,
      accent: accent ?? this.accent,
      accentHover: accentHover ?? this.accentHover,
      accentActive: accentActive ?? this.accentActive,
      accentInk: accentInk ?? this.accentInk,
      success: success ?? this.success,
      successWash: successWash ?? this.successWash,
      warning: warning ?? this.warning,
      warningWash: warningWash ?? this.warningWash,
      error: error ?? this.error,
      errorWash: errorWash ?? this.errorWash,
      cardRadius: cardRadius ?? this.cardRadius,
      buttonRadius: buttonRadius ?? this.buttonRadius,
      useSerifDisplay: useSerifDisplay ?? this.useSerifDisplay,
      cardOpacity: cardOpacity ?? this.cardOpacity,
      barOpacity: barOpacity ?? this.barOpacity,
      backdropAsset: backdropAsset ?? this.backdropAsset,
      thumbAsset: thumbAsset ?? this.thumbAsset,
      navIcons: navIcons ?? this.navIcons,
      previewColors: previewColors ?? this.previewColors,
      accentGradientColors: accentGradientColors ?? this.accentGradientColors,
      ambientGlowTop: ambientGlowTop ?? this.ambientGlowTop,
      ambientGlowBottom: ambientGlowBottom ?? this.ambientGlowBottom,
      backdropScrimTop: backdropScrimTop ?? this.backdropScrimTop,
      backdropScrimBottom: backdropScrimBottom ?? this.backdropScrimBottom,
      playDetailScrimTop: playDetailScrimTop ?? this.playDetailScrimTop,
      playDetailScrimBottom: playDetailScrimBottom ?? this.playDetailScrimBottom,
    );
  }

  @override
  AppSkinTokens lerp(ThemeExtension<AppSkinTokens>? other, double t) {
    if (other is! AppSkinTokens) return this;
    return AppSkinTokens(
      skinId: t < 0.5 ? skinId : other.skinId,
      tagline: t < 0.5 ? tagline : other.tagline,
      group: t < 0.5 ? group : other.group,
      isDark: t < 0.5 ? isDark : other.isDark,
      paper: Color.lerp(paper, other.paper, t) ?? other.paper,
      surface: Color.lerp(surface, other.surface, t) ?? other.surface,
      surfaceSubtle: Color.lerp(surfaceSubtle, other.surfaceSubtle, t) ?? other.surfaceSubtle,
      side: Color.lerp(side, other.side, t) ?? other.side,
      wash: Color.lerp(wash, other.wash, t) ?? other.wash,
      washSoft: Color.lerp(washSoft, other.washSoft, t) ?? other.washSoft,
      washHover: Color.lerp(washHover, other.washHover, t) ?? other.washHover,
      washActive: Color.lerp(washActive, other.washActive, t) ?? other.washActive,
      ink: Color.lerp(ink, other.ink, t) ?? other.ink,
      muted: Color.lerp(muted, other.muted, t) ?? other.muted,
      subtle: Color.lerp(subtle, other.subtle, t) ?? other.subtle,
      line: Color.lerp(line, other.line, t) ?? other.line,
      lineStrong: Color.lerp(lineStrong, other.lineStrong, t) ?? other.lineStrong,
      accent: Color.lerp(accent, other.accent, t) ?? other.accent,
      accentHover: Color.lerp(accentHover, other.accentHover, t) ?? other.accentHover,
      accentActive: Color.lerp(accentActive, other.accentActive, t) ?? other.accentActive,
      accentInk: Color.lerp(accentInk, other.accentInk, t) ?? other.accentInk,
      success: Color.lerp(success, other.success, t) ?? other.success,
      successWash: Color.lerp(successWash, other.successWash, t) ?? other.successWash,
      warning: Color.lerp(warning, other.warning, t) ?? other.warning,
      warningWash: Color.lerp(warningWash, other.warningWash, t) ?? other.warningWash,
      error: Color.lerp(error, other.error, t) ?? other.error,
      errorWash: Color.lerp(errorWash, other.errorWash, t) ?? other.errorWash,
      cardRadius: lerpDouble(cardRadius, other.cardRadius, t) ?? other.cardRadius,
      buttonRadius: lerpDouble(buttonRadius, other.buttonRadius, t) ?? other.buttonRadius,
      useSerifDisplay: t < 0.5 ? useSerifDisplay : other.useSerifDisplay,
      cardOpacity: lerpDouble(cardOpacity, other.cardOpacity, t) ?? other.cardOpacity,
      barOpacity: lerpDouble(barOpacity, other.barOpacity, t) ?? other.barOpacity,
      backdropAsset: t < 0.5 ? backdropAsset : other.backdropAsset,
      thumbAsset: t < 0.5 ? thumbAsset : other.thumbAsset,
      navIcons: t < 0.5 ? navIcons : other.navIcons,
      previewColors: t < 0.5 ? previewColors : other.previewColors,
      accentGradientColors: t < 0.5 ? accentGradientColors : other.accentGradientColors,
      ambientGlowTop: Color.lerp(ambientGlowTop, other.ambientGlowTop, t),
      ambientGlowBottom: Color.lerp(ambientGlowBottom, other.ambientGlowBottom, t),
      backdropScrimTop: Color.lerp(backdropScrimTop, other.backdropScrimTop, t) ?? other.backdropScrimTop,
      backdropScrimBottom: Color.lerp(backdropScrimBottom, other.backdropScrimBottom, t) ?? other.backdropScrimBottom,
      playDetailScrimTop: Color.lerp(playDetailScrimTop, other.playDetailScrimTop, t) ?? other.playDetailScrimTop,
      playDetailScrimBottom: Color.lerp(playDetailScrimBottom, other.playDetailScrimBottom, t) ?? other.playDetailScrimBottom,
    );
  }
}

extension AppSkinContextX on BuildContext {
  AppSkinTokens get skinTokens =>
      Theme.of(this).extension<AppSkinTokens>() ??
      AppSkinTokens.fromSpec(SkinRegistry.resolve(SkinRegistry.defaultSkinId));
}
