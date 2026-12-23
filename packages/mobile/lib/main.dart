import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/app_providers.dart';
import 'app/mobile_app.dart';
import 'theme/journal_theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.dark,
      statusBarBrightness: Brightness.light,
      systemNavigationBarColor: Colors.transparent,
      systemNavigationBarIconBrightness: Brightness.dark,
    ),
  );

  runApp(const _BootstrapApp());
}

class _BootstrapApp extends StatefulWidget {
  const _BootstrapApp();

  @override
  State<_BootstrapApp> createState() => _BootstrapAppState();
}

class _BootstrapAppState extends State<_BootstrapApp> {
  MobileAppServices? _services;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _init();
  }

  Future<void> _init() async {
    setState(() => _error = null);
    try {
      final services = await MobileAppServices.bootstrap();
      if (!mounted) return;
      setState(() => _services = services);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = _services;
    return AnimatedSwitcher(
      duration: const Duration(milliseconds: 220),
      switchInCurve: Curves.easeOutCubic,
      switchOutCurve: Curves.easeInCubic,
      child: services != null
          ? ProviderScope(
              key: const ValueKey('app-ready'),
              overrides: [
                mobileServicesProvider.overrideWithValue(services),
              ],
              child: const AnyListenMobileApp(),
            )
          : MaterialApp(
              key: const ValueKey('app-booting'),
              debugShowCheckedModeBanner: false,
              theme: JournalTheme.light(),
              home: Scaffold(
                backgroundColor: JournalColors.paper,
                body: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Container(
                          width: 68,
                          height: 68,
                          decoration: BoxDecoration(
                            gradient: const LinearGradient(
                              begin: Alignment.topLeft,
                              end: Alignment.bottomRight,
                              colors: [
                                JournalColors.accent,
                                JournalColors.accentActive,
                              ],
                            ),
                            borderRadius: BorderRadius.circular(20),
                            boxShadow: [
                              BoxShadow(
                                color: JournalColors.accent.withValues(alpha: 0.22),
                                blurRadius: 20,
                                offset: const Offset(0, 8),
                              ),
                            ],
                          ),
                          child: const Icon(
                            Icons.album_rounded,
                            color: Colors.white,
                            size: 36,
                          ),
                        ),
                        const SizedBox(height: 18),
                        Text(
                          'Any Listen',
                          style: JournalTheme.displaySerif(
                            fontSize: 26,
                            color: JournalColors.accent,
                          ),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          _error != null ? '引擎初始化失败：$_error' : '正在准备本地音乐引擎…',
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontSize: 13, color: JournalColors.muted),
                        ),
                        const SizedBox(height: 18),
                        if (_error != null)
                          FilledButton(onPressed: _init, child: const Text('重试'))
                        else
                          const SizedBox(
                            width: 22,
                            height: 22,
                            child: CircularProgressIndicator(
                              strokeWidth: 2.2,
                              color: JournalColors.accent,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
    );
  }
}
