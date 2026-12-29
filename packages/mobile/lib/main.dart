import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'app/app_providers.dart';
import 'app/mobile_app.dart';
import 'core/diagnostics/crash_diagnostics.dart';
import 'core/errors/friendly_error.dart';
import 'theme/journal_theme.dart';
import 'theme/skin_registry.dart';
import 'theme/skin_theme_builder.dart';

Future<void> main() async {
  runZonedGuarded(
    () async {
      WidgetsFlutterBinding.ensureInitialized();
      CrashDiagnosticsService.instance.installGlobalErrorHandlers();
      await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
      SystemChrome.setSystemUIOverlayStyle(
        SkinThemeBuilder.overlayStyle(SkinRegistry.resolve(SkinRegistry.defaultSkinId)),
      );

      runApp(const _BootstrapApp());
    },
    (Object error, StackTrace stack) {
      unawaited(
        CrashDiagnosticsService.instance.recordDartError(
          error,
          stack,
          context: 'runZonedGuarded',
          fatal: true,
        ),
      );
    },
  );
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
    } catch (e, st) {
      unawaited(
        CrashDiagnosticsService.instance.recordDartError(
          e,
          st,
          context: 'bootstrap',
          fatal: true,
        ),
      );
      if (!mounted) return;
      setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = _services;
    if (services != null) {
      return ProviderScope(
        overrides: [
          mobileServicesProvider.overrideWithValue(services),
        ],
        child: const AnyListenMobileApp(),
      );
    }

    return MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: JournalTheme.light(),
      home: Builder(
        builder: (context) {
          final cs = Theme.of(context).colorScheme;
          return Scaffold(
            backgroundColor: cs.surface,
            body: Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      'Any Listen',
                      style: JournalTheme.displaySerif(
                        fontSize: 28,
                        color: cs.primary,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      _error != null
                          ? FriendlyError.message(
                              _error,
                              fallback: '引擎初始化失败，请点击重试',
                            )
                          : '正在初始化本地音乐引擎…',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 13, color: cs.onSurfaceVariant),
                    ),
                    const SizedBox(height: 16),
                    if (_error != null)
                      FilledButton(onPressed: _init, child: const Text('重试'))
                    else
                      SizedBox(
                        width: 24,
                        height: 24,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.2,
                          color: cs.primary,
                        ),
                      ),
                  ],
                ),
              ),
            ),
          );
        },
      ),
    );
  }
}
