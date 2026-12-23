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
      home: Scaffold(
        backgroundColor: JournalColors.paper,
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
                    color: JournalColors.accent,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  _error != null ? '引擎初始化失败：$_error' : '正在初始化本地音乐引擎…',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 13, color: JournalColors.muted),
                ),
                const SizedBox(height: 16),
                if (_error != null)
                  FilledButton(onPressed: _init, child: const Text('重试'))
                else
                  const SizedBox(
                    width: 24,
                    height: 24,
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
    );
  }
}
