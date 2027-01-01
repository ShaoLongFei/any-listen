import 'package:flutter/material.dart';

import 'skin_registry.dart';
import 'skin_theme_builder.dart';

class JournalTheme {
  const JournalTheme._();

  static const List<String> serifFallback = SkinThemeBuilder.serifFallback;
  static const List<String> sansFallback = SkinThemeBuilder.sansFallback;

  static TextStyle displaySerif({
    double fontSize = 22,
    FontWeight fontWeight = FontWeight.w700,
    Color? color,
    double height = 1.24,
    double letterSpacing = -0.15,
  }) {
    return TextStyle(
      fontFamilyFallback: sansFallback,
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      height: height,
      letterSpacing: letterSpacing,
    );
  }

  static TextStyle monoMeta({
    double fontSize = 12,
    FontWeight fontWeight = FontWeight.w500,
    Color? color,
  }) {
    return TextStyle(
      fontFamilyFallback: const ['Roboto Mono', 'SFMono-Regular', 'monospace'],
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
  }

  static ThemeData defaultTheme() {
    return SkinThemeBuilder.buildTheme(SkinRegistry.resolve(SkinRegistry.defaultSkinId));
  }

  /// Legacy alias kept for compatibility; delegates to [defaultTheme].
  static ThemeData light() => defaultTheme();
}
