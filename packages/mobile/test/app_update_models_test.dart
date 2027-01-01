import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:koda_mobile/core/update/app_update_installer.dart';
import 'package:koda_mobile/core/update/app_update_models.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('AppUpdateManifest.tryParse', () {
    Map<String, dynamic> validPayload({
      String? url,
      String? sha256,
      int? sizeBytes,
      int? versionCode,
      String? versionName,
    }) =>
        {
          'schemaVersion': 1,
          'versionName': versionName ?? '1.4.0',
          'versionCode': versionCode ?? 140,
          'releaseNotes': '修复 QQ 搜索与酷狗封面加载',
          'publishedAt': '2027-01-01T08:00:00Z',
          'apk': {
            'url': url ??
                'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda-v1.4.0-b140-arm64.apk',
            'sha256': sha256 ?? ('A' * 64),
            'sizeBytes': sizeBytes ?? 52428800,
          },
        };

    test('parses valid OSS manifest and normalizes sha256 to lowercase', () {
      final manifest = AppUpdateManifest.tryParse(validPayload());
      expect(manifest, isNotNull);
      expect(manifest!.schemaVersion, 1);
      expect(manifest.versionName, '1.4.0');
      expect(manifest.versionCode, 140);
      expect(manifest.releaseNotes, '修复 QQ 搜索与酷狗封面加载');
      expect(manifest.apk.sha256, 'a' * 64);
      expect(manifest.apk.sizeBytes, 52428800);
      expect(manifest.isNewerThan(130), isTrue);
      expect(manifest.isNewerThan(140), isFalse);
      expect(manifest.isNewerThan(141), isFalse);
    });

    test('round-trips through toJson', () {
      final original = AppUpdateManifest.tryParse(validPayload())!;
      final reparsed = AppUpdateManifest.tryParse(original.toJson());
      expect(reparsed, isNotNull);
      expect(reparsed!.versionCode, original.versionCode);
      expect(reparsed.apk.url, original.apk.url);
      expect(reparsed.apk.sha256, original.apk.sha256);
    });

    test('rejects non-HTTPS download URL by default', () {
      final manifest = AppUpdateManifest.tryParse(
        validPayload(
          url:
              'http://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda.apk',
        ),
      );
      expect(manifest, isNull);
    });

    test('rejects disallowed host or path prefix', () {
      expect(
        AppUpdateManifest.tryParse(
          validPayload(
            url: 'https://evil.example.com/koda-releases/android/koda.apk',
          ),
        ),
        isNull,
      );
      expect(
        AppUpdateManifest.tryParse(
          validPayload(
            url: 'https://shaolongfei.oss-cn-beijing.aliyuncs.com/other/koda.apk',
          ),
        ),
        isNull,
      );
    });

    test('rejects malformed sha256, non-positive sizeBytes, or invalid versionCode', () {
      expect(
        AppUpdateManifest.tryParse(validPayload(sha256: 'not-hex')),
        isNull,
      );
      expect(
        AppUpdateManifest.tryParse(validPayload(sizeBytes: 0)),
        isNull,
      );
      expect(
        AppUpdateManifest.tryParse(validPayload(versionCode: 0)),
        isNull,
      );
      expect(
        AppUpdateManifest.tryParse(validPayload(versionName: '   ')),
        isNull,
      );
    });
  });

  group('MethodChannelAppUpdateInstaller', () {
    const channel = MethodChannel('app.koda.android/app_updater');
    final recordedCalls = <MethodCall>[];

    setUp(() {
      recordedCalls.clear();
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, (call) async {
        recordedCalls.add(call);
        switch (call.method) {
          case 'canRequestPackageInstalls':
            return true;
          case 'openInstallPermissionSettings':
            return null;
          case 'installApk':
            return true;
          case 'openExternalUrl':
            return true;
          case 'getFreeDiskBytes':
            return 1024 * 1024 * 500;
          default:
            return null;
        }
      });
    });

    tearDown(() {
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(channel, null);
    });

    test('invokes expected channel methods and arguments', () async {
      final installer = MethodChannelAppUpdateInstaller(
        useNativeChannel: true,
      );

      expect(await installer.canRequestPackageInstalls(), isTrue);
      await installer.openInstallPermissionSettings();
      expect(await installer.installApk('/data/files/updates/koda.apk'), isTrue);
      expect(
        await installer.openExternalUrl(
          'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda.apk',
        ),
        isTrue,
      );
      expect(await installer.getFreeDiskBytes('/data/files/updates'), 524288000);

      expect(
        recordedCalls.map((c) => c.method).toList(),
        [
          'canRequestPackageInstalls',
          'openInstallPermissionSettings',
          'installApk',
          'openExternalUrl',
          'getFreeDiskBytes',
        ],
      );
      expect(
        recordedCalls[2].arguments,
        {'filePath': '/data/files/updates/koda.apk'},
      );
      expect(
        recordedCalls[3].arguments,
        {
          'url':
              'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda.apk',
        },
      );
      expect(
        recordedCalls[4].arguments,
        {'path': '/data/files/updates'},
      );
    });
  });

  group('AppChangelogFeed.tryParse & version comparison', () {
    test('parses valid feed, sorts by numeric semver descending, and ignores malformed entries', () {
      final feed = AppChangelogFeed.tryParse({
        'schemaVersion': 1,
        'entries': [
          {
            'version': '1.2.0',
            'date': '2026-12-29',
            'summary': '换肤系统',
            'highlights': ['17 套皮肤', '  ', 'JamesDSP 音效'],
          },
          {
            'version': '',
            'date': '2026-01-01',
            'summary': 'invalid empty version',
            'highlights': ['x'],
          },
          {
            'version': '1.10.0',
            'date': '2027-03-01',
            'summary': '第十版',
            'highlights': ['大版本更新'],
          },
          {
            'version': '1.3.0',
            'date': '2026-12-31',
            'summary': '离线下载',
            'highlights': ['支持离线保存'],
          },
        ],
      });

      expect(feed, isNotNull);
      expect(feed!.entries.map((e) => e.version).toList(), [
        '1.10.0',
        '1.3.0',
        '1.2.0',
      ]);
      expect(feed.entries.last.highlights, ['17 套皮肤', 'JamesDSP 音效']);
      expect(normalizeVersionLabel('v1.3.0+130'), '1.3.0');
      expect(compareSemanticVersionsDesc('1.10.0', '1.3.0'), lessThan(0));
    });

    test('rejects wrong schemaVersion or empty valid entries', () {
      expect(
        AppChangelogFeed.tryParse({'schemaVersion': 2, 'entries': []}),
        isNull,
      );
      expect(
        AppChangelogFeed.tryParse({'schemaVersion': 1, 'entries': []}),
        isNull,
      );
    });
  });
}
