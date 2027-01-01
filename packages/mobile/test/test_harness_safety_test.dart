import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers/fake_dio_adapter.dart';

void main() {
  test('pure unit test keeps HttpOverrides unset for local HttpServer tests',
      () {
    expect(HttpOverrides.current, isNull);
  });

  testWidgets(
    'testWidgets uses relative defaultTestTimeout so dart_test.yaml and --timeout apply',
    (tester) async {
      final binding = TestWidgetsFlutterBinding.instance;
      expect(
        binding.defaultTestTimeout.duration,
        isNull,
        reason:
            'Absolute 10-minute defaultTestTimeout overrides dart_test.yaml and CLI --timeout',
      );
      final merged =
          const Timeout(Duration(seconds: 8)).merge(binding.defaultTestTimeout);
      expect(merged.duration, const Duration(seconds: 8));
      expect(HttpOverrides.current, isNotNull);
    },
  );

  testWidgets(
    'FakeTestDio + fakeJsonResponse completes Dio.get with receiveTimeout directly inside FakeAsync without runAsync',
    (tester) async {
      final dio = FakeTestDio(
        (_) async => fakeJsonResponse({'ok': true, 'version': '1.4.0'}, 200),
        baseOptions: BaseOptions(
          receiveTimeout: const Duration(seconds: 8),
          sendTimeout: const Duration(seconds: 8),
        ),
      );
      addTearDown(() => dio.close(force: true));

      final res = await dio.get<String>(
        'https://example.test/latest.json',
        options: Options(responseType: ResponseType.plain),
      );
      expect(res.statusCode, 200);
      expect(res.data, contains('"version":"1.4.0"'));
    },
  );
}
