import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';

/// Project-wide Flutter test harness configuration automatically loaded by
/// `flutter test` for every file under `test/`.
///
/// Solves two recurring hang traps:
/// 1. `AutomatedTestWidgetsFlutterBinding.defaultTestTimeout` defaults to an
///    absolute `Timeout(Duration(minutes: 10))`, which in `package:test`
///    overrides BOTH `dart_test.yaml` and CLI `flutter test --timeout=...`.
///    Changing it to `const Timeout.factor(1)` lets `dart_test.yaml` (`30s`)
///    and CLI `--timeout` (e.g. `--timeout=10s` or `--timeout=none`) work on
///    `testWidgets` as expected.
/// 2. Pure Dart unit tests (`test(...)`) that bind local `HttpServer` loopback
///    sockets must not have `HttpOverrides.global` hijacked just because the
///    binding was initialized here; Flutter's default mock `HttpOverrides` is
///    therefore activated only during `testWidgets` execution (`runTest` /
///    `postTest`) and left untouched for pure unit tests.
class _KodaTestWidgetsFlutterBinding extends AutomatedTestWidgetsFlutterBinding {
  HttpOverrides? _flutterMockHttpOverrides;
  HttpOverrides? _savedHttpOverridesForWidgetTest;

  @override
  void initInstances() {
    final previousOverrides = HttpOverrides.current;
    super.initInstances();
    defaultTestTimeout = const Timeout.factor(1);
    _flutterMockHttpOverrides = HttpOverrides.current;
    HttpOverrides.global = previousOverrides;
  }

  @override
  Future<void> runTest(
    Future<void> Function() testBody,
    VoidCallback invariantTester, {
    String description = '',
  }) {
    _savedHttpOverridesForWidgetTest = HttpOverrides.current;
    if (_savedHttpOverridesForWidgetTest == null &&
        _flutterMockHttpOverrides != null) {
      HttpOverrides.global = _flutterMockHttpOverrides;
    }
    return super.runTest(
      testBody,
      invariantTester,
      description: description,
    );
  }

  @override
  void postTest() {
    try {
      super.postTest();
    } finally {
      if (identical(HttpOverrides.current, _flutterMockHttpOverrides)) {
        HttpOverrides.global = _savedHttpOverridesForWidgetTest;
      }
      _savedHttpOverridesForWidgetTest = null;
    }
  }
}

void _ensureKodaTestBinding() {
  try {
    final existing = TestWidgetsFlutterBinding.instance;
    if (existing is AutomatedTestWidgetsFlutterBinding) {
      existing.defaultTestTimeout = const Timeout.factor(1);
    }
  } catch (_) {
    _KodaTestWidgetsFlutterBinding();
  }
}

Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  _ensureKodaTestBinding();
  await testMain();
}
