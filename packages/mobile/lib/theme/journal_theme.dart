import 'package:flutter/material.dart';

/// Material Design 3 (Material You) tonal color system seeded from Any Listen's
/// warm burgundy brand accent (`#883449`), replacing harsh 1px borders with
/// M3 surface-container elevation tones and expressive rounded shapes.
class JournalColors {
  const JournalColors._();

  // Brand Seed & Accent
  static const Color seed = Color(0xFF883449);
  static const Color accent = Color(0xFF8E334B);
  static const Color accentHover = Color(0xFF75263B);
  static const Color accentActive = Color(0xFF5D1B2D);
  static const Color accentInk = Color(0xFFFFFFFF);

  // M3 Tonal Surface Ladder (warm neutral tinted by burgundy seed)
  static const Color paper = Color(0xFFFFF8F6); // surface
  static const Color surface = Color(0xFFFFFFFF); // surfaceContainerLowest
  static const Color surfaceSubtle = Color(0xFFFDF1EE); // surfaceContainerLow
  static const Color side = Color(0xFFF7EBE8); // surfaceContainer
  static const Color washSoft = Color(0xFFF1E5E2); // surfaceContainerHigh
  static const Color washHover = Color(0xFFEBE0DD); // surfaceContainerHighest
  static const Color wash = Color(0xFFFFD9DF); // primaryContainer
  static const Color washActive = Color(0xFFF4C5CE);

  // M3 Neutral Ink & Outline
  static const Color ink = Color(0xFF22191B); // onSurface
  static const Color muted = Color(0xFF524346); // onSurfaceVariant
  static const Color subtle = Color(0xFF847376); // outline
  static const Color line = Color(0xFFD7C1C4); // outlineVariant
  static const Color lineStrong = Color(0xFFBBA5A9);

  // Semantic Status (M3 tonal pairs)
  static const Color success = Color(0xFF3E6846);
  static const Color successWash = Color(0xFFDCEFD9);
  static const Color warning = Color(0xFF7D5700);
  static const Color warningWash = Color(0xFFFFDEA8);
  static const Color error = Color(0xFFBA1A1A);
  static const Color errorWash = Color(0xFFFFDAD6);
}

class JournalTheme {
  const JournalTheme._();

  static const List<String> serifFallback = [
    'PingFang SC',
    'Noto Sans CJK SC',
    'Roboto',
    'sans-serif',
  ];

  static const List<String> sansFallback = [
    'PingFang SC',
    'Noto Sans CJK SC',
    'Roboto',
    'sans-serif',
  ];

  /// M3 expressive headline/title text style (clean geometric-humanist sans).
  static TextStyle displaySerif({
    double fontSize = 22,
    FontWeight fontWeight = FontWeight.w700,
    Color color = JournalColors.ink,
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
    Color color = JournalColors.muted,
  }) {
    return TextStyle(
      fontFamilyFallback: const ['Roboto Mono', 'SFMono-Regular', 'monospace'],
      fontSize: fontSize,
      fontWeight: fontWeight,
      color: color,
      fontFeatures: const [FontFeature.tabularFigures()],
    );
  }

  static ThemeData light() {
    final seeded = ColorScheme.fromSeed(
      seedColor: JournalColors.seed,
      brightness: Brightness.light,
    );

    final colorScheme = seeded.copyWith(
      primary: JournalColors.accent,
      onPrimary: JournalColors.accentInk,
      primaryContainer: JournalColors.wash,
      onPrimaryContainer: const Color(0xFF3B0718),
      secondary: const Color(0xFF74565C),
      onSecondary: Colors.white,
      secondaryContainer: const Color(0xFFFFD9E0),
      onSecondaryContainer: const Color(0xFF2B151A),
      tertiary: const Color(0xFF7B5733),
      onTertiary: Colors.white,
      tertiaryContainer: const Color(0xFFFFDCBC),
      onTertiaryContainer: const Color(0xFF2D1600),
      surface: JournalColors.paper,
      onSurface: JournalColors.ink,
      surfaceContainerLowest: JournalColors.surface,
      surfaceContainerLow: JournalColors.surfaceSubtle,
      surfaceContainer: JournalColors.side,
      surfaceContainerHigh: JournalColors.washSoft,
      surfaceContainerHighest: JournalColors.washHover,
      onSurfaceVariant: JournalColors.muted,
      outline: JournalColors.subtle,
      outlineVariant: JournalColors.line,
      error: JournalColors.error,
      onError: Colors.white,
      errorContainer: JournalColors.errorWash,
      onErrorContainer: const Color(0xFF410002),
    );

    final base = ThemeData(
      useMaterial3: true,
      colorScheme: colorScheme,
      brightness: Brightness.light,
    );

    return base.copyWith(
      scaffoldBackgroundColor: colorScheme.surface,
      canvasColor: colorScheme.surface,
      dividerColor: colorScheme.outlineVariant.withValues(alpha: 0.55),
      appBarTheme: AppBarTheme(
        backgroundColor: colorScheme.surface,
        foregroundColor: colorScheme.onSurface,
        elevation: 0,
        scrolledUnderElevation: 2,
        surfaceTintColor: colorScheme.surfaceTint,
        centerTitle: false,
        titleTextStyle: TextStyle(
          fontSize: 22,
          fontWeight: FontWeight.w600,
          color: colorScheme.onSurface,
          letterSpacing: -0.2,
          fontFamilyFallback: sansFallback,
        ),
      ),
      cardTheme: CardThemeData(
        color: colorScheme.surfaceContainerLow,
        elevation: 0,
        margin: EdgeInsets.zero,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
        ),
      ),
      dividerTheme: DividerThemeData(
        color: colorScheme.outlineVariant.withValues(alpha: 0.45),
        thickness: 1,
        space: 1,
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: colorScheme.surfaceContainer,
        indicatorColor: colorScheme.secondaryContainer,
        indicatorShape: const StadiumBorder(),
        surfaceTintColor: Colors.transparent,
        elevation: 0,
        height: 70,
        labelBehavior: NavigationDestinationLabelBehavior.alwaysShow,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: 12,
            fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
            letterSpacing: 0.2,
            color: selected ? colorScheme.onSurface : colorScheme.onSurfaceVariant,
          );
        }),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            size: 24,
            color: selected ? colorScheme.onSecondaryContainer : colorScheme.onSurfaceVariant,
          );
        }),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          shape: const StadiumBorder(),
          elevation: 0,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 10),
          textStyle: const TextStyle(
            fontSize: 13.5,
            fontWeight: FontWeight.w600,
            letterSpacing: 0.1,
          ),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          shape: const StadiumBorder(),
          side: BorderSide(color: colorScheme.outlineVariant),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          textStyle: const TextStyle(
            fontSize: 13.5,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          shape: const StadiumBorder(),
          textStyle: const TextStyle(
            fontSize: 13.5,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: ButtonStyle(
          visualDensity: VisualDensity.compact,
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
          side: WidgetStatePropertyAll(
            BorderSide(color: colorScheme.outlineVariant, width: 1),
          ),
          backgroundColor: WidgetStateProperty.resolveWith((states) {
            if (states.contains(WidgetState.selected)) {
              return colorScheme.secondaryContainer;
            }
            return Colors.transparent;
          }),
          foregroundColor: WidgetStateProperty.resolveWith((states) {
            if (states.contains(WidgetState.selected)) {
              return colorScheme.onSecondaryContainer;
            }
            return colorScheme.onSurfaceVariant;
          }),
          textStyle: const WidgetStatePropertyAll(
            TextStyle(fontSize: 12, fontWeight: FontWeight.w600),
          ),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: colorScheme.surfaceContainerLow,
        selectedColor: colorScheme.secondaryContainer,
        checkmarkColor: colorScheme.onSecondaryContainer,
        side: BorderSide(color: colorScheme.outlineVariant.withValues(alpha: 0.7)),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
        labelStyle: TextStyle(
          color: colorScheme.onSurface,
          fontSize: 13,
          fontWeight: FontWeight.w500,
        ),
        secondaryLabelStyle: TextStyle(
          color: colorScheme.onSecondaryContainer,
          fontSize: 13,
          fontWeight: FontWeight.w600,
        ),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: colorScheme.surfaceContainerLow,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        dragHandleColor: colorScheme.onSurfaceVariant.withValues(alpha: 0.35),
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: colorScheme.surfaceContainerHigh,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(28),
        ),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: colorScheme.surfaceContainer,
        surfaceTintColor: Colors.transparent,
        elevation: 3,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
        ),
      ),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: colorScheme.inverseSurface,
        contentTextStyle: TextStyle(
          color: colorScheme.onInverseSurface,
          fontSize: 13.5,
        ),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: colorScheme.surfaceContainerHigh,
        hintStyle: TextStyle(color: colorScheme.onSurfaceVariant, fontSize: 14),
        contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(28),
          borderSide: BorderSide.none,
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(28),
          borderSide: BorderSide.none,
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(28),
          borderSide: BorderSide(color: colorScheme.primary, width: 1.5),
        ),
      ),
      textTheme: base.textTheme.copyWith(
        headlineMedium: displaySerif(fontSize: 26, fontWeight: FontWeight.w700),
        headlineSmall: displaySerif(fontSize: 21, fontWeight: FontWeight.w700),
        titleLarge: displaySerif(fontSize: 19, fontWeight: FontWeight.w700),
        titleMedium: TextStyle(
          fontSize: 15.5,
          fontWeight: FontWeight.w600,
          color: colorScheme.onSurface,
          fontFamilyFallback: sansFallback,
        ),
        bodyLarge: TextStyle(
          fontSize: 15,
          color: colorScheme.onSurface,
          fontFamilyFallback: sansFallback,
        ),
        bodyMedium: TextStyle(
          fontSize: 14,
          color: colorScheme.onSurface,
          fontFamilyFallback: sansFallback,
        ),
        bodySmall: TextStyle(
          fontSize: 12,
          color: colorScheme.onSurfaceVariant,
          fontFamilyFallback: sansFallback,
        ),
        labelLarge: TextStyle(
          fontSize: 13.5,
          fontWeight: FontWeight.w600,
          color: colorScheme.onSurface,
          fontFamilyFallback: sansFallback,
        ),
        labelMedium: TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w500,
          color: colorScheme.onSurfaceVariant,
          fontFamilyFallback: sansFallback,
        ),
      ),
    );
  }
}
