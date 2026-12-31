import 'package:flutter/material.dart';

import 'skin_registry.dart';
import 'skin_theme_builder.dart';

/// Legacy static B1 color constants kept only as fallback values during migration.
/// Prefer `context.skinTokens` or `Theme.of(context).colorScheme` in all UI code.
class JournalColors {
  const JournalColors._();

  static const Color seed = Color(0xFF883449);
  static const Color accent = Color(0xFF8E334B);
  static const Color accentHover = Color(0xFF75263B);
  static const Color accentActive = Color(0xFF5D1B2D);
  static const Color accentInk = Color(0xFFFFFFFF);

  static const Color paper = Color(0xFFFFF8F6);
  static const Color surface = Color(0xFFFFFFFF);
  static const Color surfaceSubtle = Color(0xFFFDF1EE);
  static const Color side = Color(0xFFF7EBE8);
  static const Color washSoft = Color(0xFFF1E5E2);
  static const Color washHover = Color(0xFFEBE0DD);
  static const Color wash = Color(0xFFFFD9DF);
  static const Color washActive = Color(0xFFF4C5CE);

  static const Color ink = Color(0xFF22191B);
  static const Color muted = Color(0xFF524346);
  static const Color subtle = Color(0xFF847376);
  static const Color line = Color(0xFFD7C1C4);
  static const Color lineStrong = Color(0xFFBBA5A9);

  static const Color success = Color(0xFF3E6846);
  static const Color successWash = Color(0xFFDCEFD9);
  static const Color warning = Color(0xFF7D5700);
  static const Color warningWash = Color(0xFFFFDEA8);
  static const Color error = Color(0xFFBA1A1A);
  static const Color errorWash = Color(0xFFFFDAD6);
}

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
