import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../search/search_screen.dart';
import '../settings/settings_screen.dart';

/// Material Design 3 top app bar:
/// - Top-left: tonal settings icon button
/// - Center: M3 filled stadium SearchBar pill (on Discover) or M3 title
/// - Top-right: tonal platform switcher pill (`网易云 ▾`)
class MobileTopHeader extends ConsumerWidget implements PreferredSizeWidget {
  const MobileTopHeader({
    super.key,
    this.title,
    this.showSearchBar = false,
    this.showPlatformSelector = true,
    this.extraAction,
  });

  final String? title;
  final bool showSearchBar;
  final bool showPlatformSelector;
  final Widget? extraAction;

  @override
  Size get preferredSize => const Size.fromHeight(68);

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final platform = ref.watch(selectedPlatformProvider);
    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;

    return Container(
      color: tokens.hasBackdrop ? tokens.paper.withValues(alpha: tokens.barOpacity) : cs.surface,
      padding: const EdgeInsets.only(top: 6),
      child: AppBar(
        backgroundColor: Colors.transparent,
        toolbarHeight: 62,
        automaticallyImplyLeading: false,
        titleSpacing: 6,
        leadingWidth: 56,
        leading: Center(
          child: IconButton.filledTonal(
            style: IconButton.styleFrom(
              backgroundColor: cs.surfaceContainerHigh,
              foregroundColor: cs.onSurfaceVariant,
              minimumSize: const Size(40, 40),
            ),
            icon: const Icon(Icons.tune_rounded, size: 20),
            tooltip: '设置',
            onPressed: () => Navigator.of(context, rootNavigator: true).push(
              PageRouteBuilder<void>(
                transitionDuration: const Duration(milliseconds: 260),
                reverseTransitionDuration: const Duration(milliseconds: 220),
                pageBuilder: (_, _, _) => const SettingsScreen(),
                transitionsBuilder: (_, animation, _, child) {
                  final slide = Tween<Offset>(
                    begin: const Offset(-1.0, 0.0),
                    end: Offset.zero,
                  ).animate(
                    CurvedAnimation(
                      parent: animation,
                      curve: Curves.easeOutCubic,
                      reverseCurve: Curves.easeInCubic,
                    ),
                  );
                  return SlideTransition(position: slide, child: child);
                },
              ),
            ),
          ),
        ),
        title: showSearchBar
            ? Material(
                color: cs.surfaceContainerHigh,
                borderRadius: BorderRadius.circular(28),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(builder: (_) => const SearchScreen()),
                  ),
                  child: SizedBox(
                    height: 44,
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Row(
                        children: [
                          Icon(Icons.search_rounded, size: 20, color: cs.onSurfaceVariant),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              '搜索歌曲、歌手或专辑',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w400,
                                color: cs.onSurfaceVariant,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              )
            : Text(
                title ?? '',
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w700,
                  color: cs.onSurface,
                  letterSpacing: -0.2,
                ),
              ),
        actions: [
          if (extraAction != null) extraAction!,
          if (showPlatformSelector)
            Padding(
              padding: const EdgeInsets.only(right: 12, left: 6),
              child: PopupMenuButton<MusicPlatform>(
                initialValue: platform,
                onSelected: (p) => ref.read(selectedPlatformProvider.notifier).select(p),
                itemBuilder: (_) => MusicPlatform.values
                    .map(
                      (p) => PopupMenuItem<MusicPlatform>(
                        value: p,
                        child: Row(
                          children: [
                            Icon(
                              p == platform ? Icons.check_rounded : Icons.music_note_outlined,
                              size: 18,
                              color: p == platform ? cs.primary : cs.onSurfaceVariant,
                            ),
                            const SizedBox(width: 10),
                            Text(
                              p.label,
                              style: TextStyle(
                                fontWeight: p == platform ? FontWeight.w700 : FontWeight.w500,
                                color: p == platform ? cs.primary : cs.onSurface,
                              ),
                            ),
                          ],
                        ),
                      ),
                    )
                    .toList(),
                child: Container(
                  height: 36,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  decoration: BoxDecoration(
                    color: cs.secondaryContainer,
                    borderRadius: BorderRadius.circular(18),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        platform.label,
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: cs.onSecondaryContainer,
                        ),
                      ),
                      const SizedBox(width: 2),
                      Icon(
                        Icons.keyboard_arrow_down_rounded,
                        size: 18,
                        color: cs.onSecondaryContainer,
                      ),
                    ],
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}
