import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/player/background_keepalive.dart';
import '../core/update/app_update_service.dart';
import '../features/charts/charts_screen.dart';
import '../features/discover/discover_screen.dart';
import '../features/library/library_screen.dart';
import '../features/player_sheet/mini_player_bar.dart';
import '../features/settings/app_update_dialogs.dart';
import '../features/settings/keepalive_oem_guide_dialog.dart';
import '../features/songlists/songlists_screen.dart';
import '../theme/app_skin.dart';
import '../theme/skin_background_shell.dart';
import '../theme/skin_theme_builder.dart';
import 'app_providers.dart';

final GlobalKey<NavigatorState> rootNavigatorKey = GlobalKey<NavigatorState>();

final GoRouter _router = GoRouter(
  navigatorKey: rootNavigatorKey,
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

class AnyListenMobileApp extends ConsumerStatefulWidget {
  const AnyListenMobileApp({super.key});

  @override
  ConsumerState<AnyListenMobileApp> createState() => _AnyListenMobileAppState();
}

class _AnyListenMobileAppState extends ConsumerState<AnyListenMobileApp>
    with WidgetsBindingObserver {
  BackgroundKeepAliveService? _keepAlive;
  AppUpdateService? _appUpdate;
  Timer? _silentUpdateTimer;
  bool _silentUpdateDialogOpen = false;
  bool _installPermissionDialogOpen = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    final services = ref.read(mobileServicesProvider);
    final keepAlive = services.keepAlive;
    _keepAlive = keepAlive;
    bool isForeground() {
      final state = WidgetsBinding.instance.lifecycleState;
      return state == null || state == AppLifecycleState.resumed;
    }

    keepAlive.isForegroundCheck = isForeground;
    keepAlive.onPromptIntroConsent = (status) async {
      final navCtx = rootNavigatorKey.currentContext;
      if (navCtx == null || !navCtx.mounted) return false;
      return showKeepAliveIntroConsentDialog(navCtx, status);
    };
    keepAlive.onPromptOemGuide = (status) async {
      final navCtx = rootNavigatorKey.currentContext;
      if (navCtx == null || !navCtx.mounted) return false;
      return showKeepAliveOemGuideDialog(navCtx, status);
    };

    final appUpdate = services.appUpdate;
    _appUpdate = appUpdate;
    appUpdate.isForegroundCheck = isForeground;
    appUpdate.onSilentReadyToPrompt = (manifest, _) async {
      if (_silentUpdateDialogOpen) return;
      final navCtx = rootNavigatorKey.currentContext;
      if (navCtx == null || !navCtx.mounted) return;
      _silentUpdateDialogOpen = true;
      try {
        await showSilentUpdateReadyDialog(
          navCtx,
          manifest,
          onInstall: () => unawaited(appUpdate.triggerInstall()),
          onSkip: () => appUpdate.skipVersion(manifest.versionCode),
          onDefer: () => appUpdate.deferPromptForSession(),
        );
      } finally {
        _silentUpdateDialogOpen = false;
      }
    };
    appUpdate.onInstallPermissionRequired = (_) async {
      if (_installPermissionDialogOpen) return false;
      final navCtx = rootNavigatorKey.currentContext;
      if (navCtx == null || !navCtx.mounted) {
        await appUpdate.installer.openInstallPermissionSettings();
        return true;
      }
      _installPermissionDialogOpen = true;
      try {
        return await showInstallPermissionGuideDialog(
          navCtx,
          onOpenSettings: () =>
              unawaited(appUpdate.installer.openInstallPermissionSettings()),
        );
      } finally {
        _installPermissionDialogOpen = false;
      }
    };

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(keepAlive.runAutoOnboardingOnceIfNeeded(services.db));
      _silentUpdateTimer = Timer(const Duration(seconds: 4), () {
        if (!mounted) return;
        unawaited(appUpdate.runSilentCheckIfNeeded());
      });
    });
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && mounted) {
      final services = ref.read(mobileServicesProvider);
      unawaited(services.keepAlive.runAutoOnboardingOnceIfNeeded(services.db));
      unawaited(services.networkProbe.probeIfStale());
      unawaited(services.appUpdate.onAppResumed());
    }
  }

  @override
  void dispose() {
    _silentUpdateTimer?.cancel();
    _silentUpdateTimer = null;
    WidgetsBinding.instance.removeObserver(this);
    _keepAlive?.onPromptIntroConsent = null;
    _keepAlive?.onPromptOemGuide = null;
    _keepAlive?.isForegroundCheck = null;
    _appUpdate?.onSilentReadyToPrompt = null;
    _appUpdate?.onInstallPermissionRequired = null;
    _appUpdate?.isForegroundCheck = null;
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final skin = ref.watch(activeSkinProvider);
    final overlay = SkinThemeBuilder.overlayStyle(skin);
    SystemChrome.setSystemUIOverlayStyle(overlay);

    return MaterialApp.router(
      title: 'Koda',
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
    final navIcons = context.skinTokens.navIcons;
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
              destinations: [
                NavigationDestination(
                  icon: _SkinNavIcon(
                    assetPath: navIcons?.discover,
                    fallback: Icons.explore_outlined,
                    selected: false,
                  ),
                  selectedIcon: _SkinNavIcon(
                    assetPath: navIcons?.discover,
                    fallback: Icons.explore_rounded,
                    selected: true,
                  ),
                  label: '发现',
                ),
                NavigationDestination(
                  icon: _SkinNavIcon(
                    assetPath: navIcons?.charts,
                    fallback: Icons.leaderboard_outlined,
                    selected: false,
                  ),
                  selectedIcon: _SkinNavIcon(
                    assetPath: navIcons?.charts,
                    fallback: Icons.leaderboard_rounded,
                    selected: true,
                  ),
                  label: '榜单',
                ),
                NavigationDestination(
                  icon: _SkinNavIcon(
                    assetPath: navIcons?.songlists,
                    fallback: Icons.queue_music_outlined,
                    selected: false,
                  ),
                  selectedIcon: _SkinNavIcon(
                    assetPath: navIcons?.songlists,
                    fallback: Icons.queue_music_rounded,
                    selected: true,
                  ),
                  label: '歌单',
                ),
                NavigationDestination(
                  icon: _SkinNavIcon(
                    assetPath: navIcons?.favorites,
                    fallback: Icons.favorite_outline_rounded,
                    selected: false,
                  ),
                  selectedIcon: _SkinNavIcon(
                    assetPath: navIcons?.favorites,
                    fallback: Icons.favorite_rounded,
                    selected: true,
                  ),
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

class _SkinNavIcon extends StatelessWidget {
  const _SkinNavIcon({
    required this.assetPath,
    required this.fallback,
    required this.selected,
  });

  final String? assetPath;
  final IconData fallback;
  final bool selected;

  @override
  Widget build(BuildContext context) {
    final path = assetPath;
    if (path == null) {
      return Icon(fallback);
    }
    return AnimatedScale(
      scale: selected ? 1.12 : 0.94,
      duration: const Duration(milliseconds: 180),
      curve: Curves.easeOutBack,
      child: AnimatedOpacity(
        opacity: selected ? 1.0 : 0.78,
        duration: const Duration(milliseconds: 160),
        child: Image.asset(
          path,
          width: 28,
          height: 28,
          fit: BoxFit.contain,
          filterQuality: FilterQuality.medium,
          gaplessPlayback: true,
        ),
      ),
    );
  }
}
