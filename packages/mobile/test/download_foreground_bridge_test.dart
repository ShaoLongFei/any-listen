import 'package:any_listen_mobile/core/download/download_foreground_bridge.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const channel = MethodChannel(DownloadForegroundBridge.channelName);
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(channel, null);
  });

  test(
    'Review Focus #1: invokes native startOrUpdate/stop/getFreeDiskBytes, handles pause callback, and swallows PlatformException safely',
    () async {
      final calls = <MethodCall>[];
      var throwSecurityException = false;
      var throwMissingPlugin = false;

      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        if (throwMissingPlugin) {
          throw MissingPluginException('missing handler');
        }
        if (throwSecurityException) {
          throw PlatformException(
            code: 'SECURITY_EXCEPTION',
            message: 'POST_NOTIFICATIONS denied',
          );
        }
        if (call.method == 'getFreeDiskBytes') {
          return 512 * 1024 * 1024;
        }
        return null;
      });

      final bridge = DownloadForegroundBridge(isAndroidOverride: true);
      addTearDown(bridge.dispose);

      // 1. Verify startOrUpdate passes exact progress map
      await bridge.startOrUpdate(
        activeCount: 2,
        completedCount: 3,
        totalCount: 5,
        percent: 64,
        currentTitle: 'Test Track',
      );
      expect(calls, hasLength(1));
      expect(calls.single.method, 'startOrUpdate');
      expect(calls.single.arguments, <String, dynamic>{
        'activeCount': 2,
        'completedCount': 3,
        'totalCount': 5,
        'percent': 64,
        'currentTitle': 'Test Track',
      });

      // Clamp out-of-range percent
      calls.clear();
      await bridge.startOrUpdate(
        activeCount: 1,
        completedCount: 0,
        totalCount: 1,
        percent: 140,
        currentTitle: 'Clamp High',
      );
      expect((calls.single.arguments as Map)['percent'], 100);

      calls.clear();
      await bridge.startOrUpdate(
        activeCount: 1,
        completedCount: 0,
        totalCount: 1,
        percent: -5,
        currentTitle: 'Clamp Low',
      );
      expect((calls.single.arguments as Map)['percent'], 0);

      // 2. Verify stop invoked when activeCount == 0
      calls.clear();
      await bridge.startOrUpdate(
        activeCount: 0,
        completedCount: 5,
        totalCount: 5,
        percent: 100,
        currentTitle: 'Done',
      );
      expect(calls, hasLength(1));
      expect(calls.single.method, 'stop');

      // Explicit stop()
      calls.clear();
      await bridge.stop();
      expect(calls, hasLength(1));
      expect(calls.single.method, 'stop');

      // 3. Verify getFreeDiskBytes passes path and returns int bytes
      calls.clear();
      final freeBytes = await bridge.getFreeDiskBytes('/data/user/0/app/files');
      expect(freeBytes, 512 * 1024 * 1024);
      expect(calls.single.method, 'getFreeDiskBytes');
      expect(calls.single.arguments, <String, dynamic>{
        'path': '/data/user/0/app/files',
      });

      // 4. Verify Native -> Dart onPauseAllRequested callback
      var pauseAllInvoked = 0;
      bridge.setPauseAllHandler(() {
        pauseAllInvoked += 1;
      });
      await messenger.handlePlatformMessage(
        DownloadForegroundBridge.channelName,
        const StandardMethodCodec().encodeMethodCall(
          const MethodCall('onPauseAllRequested'),
        ),
        (_) {},
      );
      expect(pauseAllInvoked, 1);

      // 5. Simulate native SecurityException/PlatformException -> bridge does not throw
      throwSecurityException = true;
      await expectLater(
        bridge.startOrUpdate(
          activeCount: 1,
          completedCount: 0,
          totalCount: 1,
          percent: 10,
          currentTitle: 'Blocked Notif',
        ),
        completes,
      );
      await expectLater(bridge.stop(), completes);
      expect(await bridge.getFreeDiskBytes('/tmp'), isNull);

      // 6. Simulate MissingPluginException -> bridge does not throw
      throwSecurityException = false;
      throwMissingPlugin = true;
      await expectLater(
        bridge.startOrUpdate(
          activeCount: 1,
          completedCount: 0,
          totalCount: 1,
          percent: 20,
          currentTitle: 'Missing Plugin',
        ),
        completes,
      );
      await expectLater(bridge.stop(), completes);
      expect(await bridge.getFreeDiskBytes('/tmp'), isNull);
    },
  );

  test('non-Android platform is a safe no-op with zero channel calls', () async {
    final calls = <MethodCall>[];
    messenger.setMockMethodCallHandler(channel, (call) async {
      calls.add(call);
      return 123456;
    });

    final bridge = DownloadForegroundBridge(isAndroidOverride: false);
    addTearDown(bridge.dispose);

    var pauseAllInvoked = 0;
    bridge.setPauseAllHandler(() {
      pauseAllInvoked += 1;
    });

    await bridge.startOrUpdate(
      activeCount: 2,
      completedCount: 0,
      totalCount: 2,
      percent: 50,
      currentTitle: 'Ignored',
    );
    await bridge.stop();
    final freeBytes = await bridge.getFreeDiskBytes('/tmp');

    expect(calls, isEmpty);
    expect(freeBytes, isNull);
    expect(pauseAllInvoked, 0);
  });

  test('getFreeDiskBytes rejects negative native value as null', () async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      if (call.method == 'getFreeDiskBytes') return -1;
      return null;
    });

    final bridge = DownloadForegroundBridge(isAndroidOverride: true);
    addTearDown(bridge.dispose);

    expect(await bridge.getFreeDiskBytes('/tmp'), isNull);
  });
}
