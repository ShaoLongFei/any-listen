import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

/// In-memory [HttpClientAdapter] for Flutter widget tests.
///
/// Pair with [FakeTestDio] and [fakeJsonResponse] / [fakeStringResponse] /
/// [fakeBytesResponse] so Dio requests execute strictly on microtasks instead
/// of `Timer.run(...)` (which deadlocks inside `testWidgets`'s frozen
/// `FakeAsync` zone).
class FakeDioAdapter implements HttpClientAdapter {
  FakeDioAdapter(this._onFetch);

  final Future<ResponseBody> Function(RequestOptions options) _onFetch;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) =>
      _onFetch(options);

  @override
  void close({bool force = false}) {}
}

/// A `FakeAsync`-safe [Dio] implementation for Flutter `testWidgets` tests.
///
/// Stock `DioMixin.fetch` starts every request with `Future(() => ...)`
/// (which schedules a `Timer.run(...)`), and `ResponseBody.fromString` wraps
/// bytes in `Stream.value(...)` (another `Timer.run(...)`). Inside Flutter's
/// `FakeAsync` zone, awaiting any `Timer.run(...)` before `tester.pump()`
/// deadlocks permanently. [FakeTestDio] dispatches directly to
/// [httpClientAdapter] and [transformer] using microtasks so widget tests
/// complete deterministically without needing `tester.runAsync` hacks.
class FakeTestDio with DioMixin implements Dio {
  FakeTestDio(
    Future<ResponseBody> Function(RequestOptions options) onFetch, {
    BaseOptions? baseOptions,
  }) {
    options = baseOptions ?? BaseOptions();
    httpClientAdapter = FakeDioAdapter(onFetch);
  }

  @override
  Future<Response<T>> fetch<T>(RequestOptions requestOptions) async {
    final cancelToken = requestOptions.cancelToken;
    if (cancelToken?.cancelError != null) {
      throw cancelToken!.cancelError!;
    }
    try {
      final responseBody = await httpClientAdapter.fetch(
        requestOptions,
        null,
        cancelToken?.whenCancel,
      );
      if (cancelToken?.cancelError != null) {
        throw cancelToken!.cancelError!;
      }

      final headers = Headers.fromMap(
        responseBody.headers,
        preserveHeaderCase: requestOptions.preserveHeaderCase,
      );
      responseBody.headers = headers.map;

      final statusOk = requestOptions.validateStatus(responseBody.statusCode);
      dynamic data;
      if (statusOk || requestOptions.receiveDataWhenStatusError == true) {
        data = await transformer.transformResponse(
          requestOptions,
          responseBody,
        );
      }

      if (cancelToken?.cancelError != null) {
        throw cancelToken!.cancelError!;
      }

      final response = Response<T>(
        data: data as T?,
        headers: headers,
        requestOptions: requestOptions,
        redirects: responseBody.redirects ?? <RedirectRecord>[],
        isRedirect: responseBody.isRedirect,
        statusCode: responseBody.statusCode,
        statusMessage: responseBody.statusMessage,
        extra: responseBody.extra,
      );

      if (!statusOk) {
        throw DioException.badResponse(
          statusCode: responseBody.statusCode,
          requestOptions: requestOptions,
          response: response,
        );
      }
      return response;
    } on DioException {
      rethrow;
    } catch (e, st) {
      throw DioException(
        requestOptions: requestOptions,
        error: e,
        stackTrace: st,
      );
    }
  }
}

/// Emits [bytes] and closes via [scheduleMicrotask] instead of `Timer.run`,
/// making Dio responses deterministic and deadlock-free inside `FakeAsync`.
Stream<Uint8List> fakeMicrotaskBytesStream(Uint8List bytes) {
  final controller = StreamController<Uint8List>();
  controller.onListen = () {
    scheduleMicrotask(() {
      if (!controller.isClosed) {
        controller.add(bytes);
        controller.close();
      }
    });
  };
  return controller.stream;
}

ResponseBody fakeBytesResponse(
  List<int> bytes,
  int statusCode, {
  Map<String, List<String>>? headers,
  bool isRedirect = false,
  List<RedirectRecord>? redirects,
}) {
  final data = bytes is Uint8List ? bytes : Uint8List.fromList(bytes);
  return ResponseBody(
    fakeMicrotaskBytesStream(data),
    statusCode,
    headers: headers ?? const {},
    isRedirect: isRedirect,
    redirects: redirects,
  );
}

ResponseBody fakeStringResponse(
  String text,
  int statusCode, {
  Map<String, List<String>>? headers,
  bool isRedirect = false,
  List<RedirectRecord>? redirects,
}) {
  return fakeBytesResponse(
    utf8.encode(text),
    statusCode,
    headers: headers,
    isRedirect: isRedirect,
    redirects: redirects,
  );
}

ResponseBody fakeJsonResponse(
  Object? body,
  int statusCode, {
  Map<String, List<String>>? headers,
  bool isRedirect = false,
  List<RedirectRecord>? redirects,
}) {
  final mergedHeaders = <String, List<String>>{
    Headers.contentTypeHeader: ['application/json'],
    ...?headers,
  };
  return fakeStringResponse(
    jsonEncode(body),
    statusCode,
    headers: mergedHeaders,
    isRedirect: isRedirect,
    redirects: redirects,
  );
}

/// Condition-based waiter for widget tests whose code under test performs real
/// OS I/O (e.g. `dart:io` `File.open` / `openRead`) outside `FakeAsync`.
Future<void> pumpUntil(
  WidgetTester tester,
  bool Function() condition, {
  Duration timeout = const Duration(seconds: 5),
  Duration pollInterval = const Duration(milliseconds: 10),
  String? reason,
}) async {
  final deadline = DateTime.now().add(timeout);
  while (!condition()) {
    if (DateTime.now().isAfter(deadline)) {
      fail(reason ?? 'Condition not met within $timeout');
    }
    await tester.runAsync(() => Future<void>.delayed(pollInterval));
    await tester.pump();
  }
}
