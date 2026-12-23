import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'app_skin.dart';

class SkinThemeBuilder {
  const SkinThemeBuilder._();

  static const List<String> sansFallback = [
    'PingFang SC',
    'Noto Sans CJK SC',
    'Roboto',
    'sans-serif',
  ];

  static const List<String> serifFallback = [
    'Songti SC',
    'Noto Serif CJK SC',
    'Georgia',
    'PingFang SC',
    'serif',
  ];

  static SystemUiOverlayStyle overlayStyle(AppSkinSpec spec) {
    final isDark = spec.isDark;
    return SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: isDark ? Brightness.light : Brightness.dark,
      statusBarBrightness: isDark ? Brightness.dark : Brightness.light,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarIconBrightness: isDark ? Brightness.light : Brightness.dark,
    );
  }

  static ThemeData buildTheme(AppSkinSpec spec) {
    final tokens = AppSkinTokens.fromSpec(spec);
    final seeded = ColorScheme.fromSeed(
      seedColor: spec.seed,
      brightness: spec.brightness,
    );

    final colorScheme = seeded.copyWith(
      primary: spec.accent,
      onPrimary: spec.accentInk,
      primaryContainer: spec.wash,
      onPrimaryContainer: spec.ink,
      secondaryContainer: spec.wash,
      onSecondaryContainer: spec.ink,
      surface: spec.paper,
      onSurface: spec.ink,
      surfaceContainerLowest: spec.surface,
      surfaceContainerLow: spec.surfaceSubtle,
      surfaceContainer: spec.side,
      surfaceContainerHigh: spec.washSoft,
      surfaceContainerHighest: spec.washHover,
      onSurfaceVariant: spec.muted,
      outline: spec.subtle,
      outlineVariant: spec.line,
      error: spec.error,
      onError: spec.isDark ? const Color(0xFF1A0909) : Colors.white,
      errorContainer: spec.errorWash,
      onErrorContainer: spec.ink,
    );

    final base = ThemeData(
      useMaterial3: true,
      colorScheme: colorScheme,
      brightness: spec.brightness,
    );

    final displayFamily = spec.useSerifDisplay ? serifFallback : sansFallback;
    final cardBg = tokens.hasBackdrop
        ? spec.surface.withValues(alpha: spec.cardOpacity)
        : colorScheme.surfaceContainerLow;
    final barBg = tokens.hasBackdrop
        ? spec.side.withValues(alpha: spec.barOpacity)
        : colorScheme.surfaceContainer;

    TextStyle displayText(double size, FontWeight weight) => TextStyle(
          fontFamilyFallback: displayFamily,
          fontSize: size,
          fontWeight: weight,
          color: colorScheme.onSurface,
          height: 1.24,
          letterSpacing: -0.15,
        );

    return base.copyWith(
      extensions: <ThemeExtension<dynamic>>[tokens],
      scaffoldBackgroundColor: tokens.hasBackdrop ? Colors.transparent : colorScheme.surface,
      canvasColor: colorScheme.surface,
      dividerColor: colorScheme.outlineVariant.withValues(alpha: 0.55),
      appBarTheme: AppBarTheme(
        backgroundColor: tokens.hasBackdrop
            ? spec.paper.withValues(alpha: spec.barOpacity)
            : colorScheme.surface,
        foregroundColor: colorScheme.onSurface,
        elevation: 0,
        scrolledUnderElevation: tokens.hasBackdrop ? 0 : 2,
        surfaceTintColor: Colors.transparent,
        centerTitle: false,
        systemOverlayStyle: overlayStyle(spec),
        titleTextStyle: TextStyle(
          fontSize: 22,
          fontWeight: FontWeight.w600,
          color: colorScheme.onSurface,
          letterSpacing: -0.2,
          fontFamilyFallback: displayFamily,
        ),
      ),
      cardTheme: CardThemeData(
        color: cardBg,
        elevation: 0,
        margin: EdgeInsets.zero,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(spec.cardRadius),
          side: tokens.hasBackdrop
              ? BorderSide(color: colorScheme.outlineVariant.withValues(alpha: 0.55), width: 0.8)
              : BorderSide.none,
        ),
      ),
      dividerTheme: DividerThemeData(
        color: colorScheme.outlineVariant.withValues(alpha: 0.45),
        thickness: 1,
        space: 1,
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: barBg,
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
        backgroundColor: cardBg,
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
        backgroundColor: spec.surfaceSubtle,
        surfaceTintColor: Colors.transparent,
        showDragHandle: true,
        dragHandleColor: colorScheme.onSurfaceVariant.withValues(alpha: 0.35),
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
        ),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: spec.surface,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(28),
        ),
      ),
      popupMenuTheme: PopupMenuThemeData(
        color: spec.surface,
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
        fillColor: tokens.hasBackdrop
            ? spec.surface.withValues(alpha: 0.86)
            : colorScheme.surfaceContainerHigh,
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
        headlineMedium: displayText(26, FontWeight.w700),
        headlineSmall: displayText(21, FontWeight.w700),
        titleLarge: displayText(19, FontWeight.w700),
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
