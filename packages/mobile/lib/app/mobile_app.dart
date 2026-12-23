import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../features/charts/charts_screen.dart';
import '../features/discover/discover_screen.dart';
import '../features/library/library_screen.dart';
import '../features/player_sheet/mini_player_bar.dart';
import '../features/songlists/songlists_screen.dart';
import '../theme/skin_background_shell.dart';
import '../theme/skin_theme_builder.dart';
import 'app_providers.dart';

final GoRouter _router = GoRouter(
  initialLocation: '/discover',
  routes: [
    StatefulShellRoute.indexedStack(
      builder: (context, state, navigationShell) {
        return _MobileShellScaffold(navigationShell: navigationShell);
      },
      branches: [
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/discover',
              builder: (_, _) => const DiscoverScreen(),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/charts',
              builder: (_, _) => const ChartsScreen(),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/songlists',
              builder: (_, _) => const SonglistsScreen(),
            ),
          ],
        ),
        StatefulShellBranch(
          routes: [
            GoRoute(
              path: '/favorites',
              builder: (_, _) => const LibraryScreen(),
            ),
          ],
        ),
      ],
    ),
  ],
);

class AnyListenMobileApp extends ConsumerWidget {
  const AnyListenMobileApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final skin = ref.watch(activeSkinProvider);
    final overlay = SkinThemeBuilder.overlayStyle(skin);
    SystemChrome.setSystemUIOverlayStyle(overlay);

    return MaterialApp.router(
      title: 'Any Listen',
      debugShowCheckedModeBanner: false,
      theme: SkinThemeBuilder.buildTheme(skin),
      routerConfig: _router,
      builder: (context, child) {
        final mq = MediaQuery.of(context);
        // Ensure system status bar & display cutout insets are always preserved
        // even on Android 15/16 edge-to-edge OEM ROMs.
        final topPadding = mq.padding.top > 0 ? mq.padding.top : mq.viewPadding.top;
        final bottomPadding = mq.padding.bottom > 0 ? mq.padding.bottom : mq.viewPadding.bottom;
        return AnnotatedRegion<SystemUiOverlayStyle>(
          value: overlay,
          child: MediaQuery(
            data: mq.copyWith(
              padding: mq.padding.copyWith(top: topPadding, bottom: bottomPadding),
            ),
            child: child ?? const SizedBox.shrink(),
          ),
        );
      },
    );
  }
}

class _MobileShellScaffold extends StatelessWidget {
  const _MobileShellScaffold({required this.navigationShell});

  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context) {
    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        body: navigationShell,
        bottomNavigationBar: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const MiniPlayerBar(),
            NavigationBar(
              selectedIndex: navigationShell.currentIndex,
              onDestinationSelected: (index) {
                navigationShell.goBranch(
                  index,
                  initialLocation: index == navigationShell.currentIndex,
                );
              },
              destinations: const [
                NavigationDestination(
                  icon: Icon(Icons.explore_outlined),
                  selectedIcon: Icon(Icons.explore_rounded),
                  label: '发现',
                ),
                NavigationDestination(
                  icon: Icon(Icons.leaderboard_outlined),
                  selectedIcon: Icon(Icons.leaderboard_rounded),
                  label: '榜单',
                ),
                NavigationDestination(
                  icon: Icon(Icons.queue_music_outlined),
                  selectedIcon: Icon(Icons.queue_music_rounded),
                  label: '歌单',
                ),
                NavigationDestination(
                  icon: Icon(Icons.favorite_outline_rounded),
                  selectedIcon: Icon(Icons.favorite_rounded),
                  label: '收藏',
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
