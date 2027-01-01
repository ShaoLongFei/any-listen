const String kDefaultAndroidUpdateManifestUrl = String.fromEnvironment(
  'APP_UPDATE_MANIFEST_URL',
  defaultValue:
      'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/latest.json',
);

const String kDefaultAllowedUpdateHost =
    'shaolongfei.oss-cn-beijing.aliyuncs.com';

const String kDefaultAllowedUpdatePathPrefix = '/koda-releases/';

enum AppUpdateStage {
  idle,
  checking,
  upToDate,
  available,
  downloading,
  verifying,
  readyToInstall,
  installing,
  error,
}

enum AppUpdateMode {
  silent,
  manual,
}

enum AppUpdateErrorKind {
  network,
  manifestInvalid,
  disallowedUrl,
  insufficientSpace,
  checksumMismatch,
  permissionRequired,
  installFailed,
  unknown,
}

class AppUpdateApkInfo {
  const AppUpdateApkInfo({
    required this.url,
    required this.sha256,
    required this.sizeBytes,
  });

  final String url;
  final String sha256;
  final int sizeBytes;

  Map<String, dynamic> toJson() => {
        'url': url,
        'sha256': sha256,
        'sizeBytes': sizeBytes,
      };
}

class AppUpdateManifest {
  const AppUpdateManifest({
    required this.schemaVersion,
    required this.versionName,
    required this.versionCode,
    required this.releaseNotes,
    required this.publishedAt,
    required this.apk,
  });

  final int schemaVersion;
  final String versionName;
  final int versionCode;
  final String releaseNotes;
  final String publishedAt;
  final AppUpdateApkInfo apk;

  static final RegExp _sha256Pattern = RegExp(r'^[0-9a-f]{64}$');

  bool isNewerThan(int currentVersionCode) => versionCode > currentVersionCode;

  Map<String, dynamic> toJson() => {
        'schemaVersion': schemaVersion,
        'versionName': versionName,
        'versionCode': versionCode,
        'releaseNotes': releaseNotes,
        'publishedAt': publishedAt,
        'apk': apk.toJson(),
      };

  static bool isAllowedDownloadUrl(
    Uri uri, {
    String allowedHost = kDefaultAllowedUpdateHost,
    String allowedPathPrefix = kDefaultAllowedUpdatePathPrefix,
    bool allowHttpForTesting = false,
  }) {
    final scheme = uri.scheme.toLowerCase();
    if (scheme != 'https' && !(allowHttpForTesting && scheme == 'http')) {
      return false;
    }
    if (uri.host.toLowerCase() != allowedHost.toLowerCase()) {
      return false;
    }
    if (!uri.path.startsWith(allowedPathPrefix)) {
      return false;
    }
    return true;
  }

  static AppUpdateManifest? tryParse(
    Map<String, dynamic>? raw, {
    String allowedHost = kDefaultAllowedUpdateHost,
    String allowedPathPrefix = kDefaultAllowedUpdatePathPrefix,
    bool allowHttpForTesting = false,
  }) {
    if (raw == null) return null;

    final schemaVersion = _asInt(raw['schemaVersion']);
    if (schemaVersion != 1) return null;

    final versionName = raw['versionName']?.toString().trim() ?? '';
    final versionCode = _asInt(raw['versionCode']);
    if (versionName.isEmpty || versionCode == null || versionCode <= 0) {
      return null;
    }

    final apkRaw = raw['apk'];
    if (apkRaw is! Map) return null;
    final apkMap = Map<String, dynamic>.from(apkRaw);

    final urlStr = apkMap['url']?.toString().trim() ?? '';
    final uri = Uri.tryParse(urlStr);
    if (uri == null ||
        !isAllowedDownloadUrl(
          uri,
          allowedHost: allowedHost,
          allowedPathPrefix: allowedPathPrefix,
          allowHttpForTesting: allowHttpForTesting,
        )) {
      return null;
    }

    final sha256 = (apkMap['sha256']?.toString().trim() ?? '').toLowerCase();
    if (!_sha256Pattern.hasMatch(sha256)) return null;

    final sizeBytes = _asInt(apkMap['sizeBytes']);
    if (sizeBytes == null || sizeBytes <= 0) return null;

    return AppUpdateManifest(
      schemaVersion: schemaVersion!,
      versionName: versionName,
      versionCode: versionCode,
      releaseNotes: raw['releaseNotes']?.toString().trim() ?? '',
      publishedAt: raw['publishedAt']?.toString().trim() ?? '',
      apk: AppUpdateApkInfo(
        url: urlStr,
        sha256: sha256,
        sizeBytes: sizeBytes,
      ),
    );
  }

  static int? _asInt(dynamic value) {
    if (value is int) return value;
    if (value is num) return value.toInt();
    if (value is String) return int.tryParse(value.trim());
    return null;
  }
}

class AppUpdateSnapshot {
  const AppUpdateSnapshot({
    this.stage = AppUpdateStage.idle,
    this.mode = AppUpdateMode.silent,
    this.manifest,
    this.downloadedBytes = 0,
    this.totalBytes = 0,
    this.retryAttempt = 0,
    this.statusMessage,
    this.errorKind,
    this.errorMessage,
    this.readyApkPath,
    this.autoDownloadEnabled = true,
  });

  final AppUpdateStage stage;
  final AppUpdateMode mode;
  final AppUpdateManifest? manifest;
  final int downloadedBytes;
  final int totalBytes;
  final int retryAttempt;
  final String? statusMessage;
  final AppUpdateErrorKind? errorKind;
  final String? errorMessage;
  final String? readyApkPath;
  final bool autoDownloadEnabled;

  double? get progress {
    if (totalBytes <= 0) return null;
    return (downloadedBytes / totalBytes).clamp(0.0, 1.0);
  }

  bool get isBusy =>
      stage == AppUpdateStage.checking ||
      stage == AppUpdateStage.downloading ||
      stage == AppUpdateStage.verifying ||
      stage == AppUpdateStage.installing;

  AppUpdateSnapshot copyWith({
    AppUpdateStage? stage,
    AppUpdateMode? mode,
    AppUpdateManifest? manifest,
    bool clearManifest = false,
    int? downloadedBytes,
    int? totalBytes,
    int? retryAttempt,
    String? statusMessage,
    bool clearStatusMessage = false,
    AppUpdateErrorKind? errorKind,
    bool clearErrorKind = false,
    String? errorMessage,
    bool clearErrorMessage = false,
    String? readyApkPath,
    bool clearReadyApkPath = false,
    bool? autoDownloadEnabled,
  }) {
    return AppUpdateSnapshot(
      stage: stage ?? this.stage,
      mode: mode ?? this.mode,
      manifest: clearManifest ? null : (manifest ?? this.manifest),
      downloadedBytes: downloadedBytes ?? this.downloadedBytes,
      totalBytes: totalBytes ?? this.totalBytes,
      retryAttempt: retryAttempt ?? this.retryAttempt,
      statusMessage:
          clearStatusMessage ? null : (statusMessage ?? this.statusMessage),
      errorKind: clearErrorKind ? null : (errorKind ?? this.errorKind),
      errorMessage:
          clearErrorMessage ? null : (errorMessage ?? this.errorMessage),
      readyApkPath:
          clearReadyApkPath ? null : (readyApkPath ?? this.readyApkPath),
      autoDownloadEnabled: autoDownloadEnabled ?? this.autoDownloadEnabled,
    );
  }
}

/// Normalizes version strings like `v1.3.0+130` -> `1.3.0`.
String normalizeVersionLabel(String raw) {
  var s = raw.trim();
  if (s.startsWith('v') || s.startsWith('V')) {
    s = s.substring(1).trim();
  }
  final plusIdx = s.indexOf('+');
  if (plusIdx >= 0) {
    s = s.substring(0, plusIdx).trim();
  }
  return s;
}

/// Compares semantic versions in descending order (newer version comes first).
int compareSemanticVersionsDesc(String a, String b) {
  List<int> parseCore(String v) {
    final clean = normalizeVersionLabel(v);
    final dashIdx = clean.indexOf('-');
    final core = dashIdx >= 0 ? clean.substring(0, dashIdx) : clean;
    final parts = core.split('.');
    return List<int>.generate(
      3,
      (i) => i < parts.length ? (int.tryParse(parts[i]) ?? 0) : 0,
    );
  }

  String parsePre(String v) {
    final clean = normalizeVersionLabel(v);
    final dashIdx = clean.indexOf('-');
    return dashIdx >= 0 ? clean.substring(dashIdx + 1) : '';
  }

  final ca = parseCore(a);
  final cb = parseCore(b);
  for (var i = 0; i < 3; i++) {
    if (ca[i] != cb[i]) return cb[i].compareTo(ca[i]);
  }
  final pa = parsePre(a);
  final pb = parsePre(b);
  if (pa.isEmpty && pb.isNotEmpty) return -1;
  if (pa.isNotEmpty && pb.isEmpty) return 1;
  return pb.compareTo(pa);
}

class AppChangelogEntry {
  const AppChangelogEntry({
    required this.version,
    required this.date,
    required this.summary,
    required this.highlights,
  });

  final String version;
  final String date;
  final String summary;
  final List<String> highlights;

  Map<String, dynamic> toJson() => {
        'version': version,
        'date': date,
        'summary': summary,
        'highlights': highlights,
      };

  static AppChangelogEntry? tryParse(Map<String, dynamic>? raw) {
    if (raw == null) return null;
    final version = normalizeVersionLabel(raw['version']?.toString() ?? '');
    if (version.isEmpty) return null;
    final date = raw['date']?.toString().trim() ?? '';
    final summary = raw['summary']?.toString().trim() ?? '';
    final rawHighlights = raw['highlights'];
    final highlights = <String>[];
    if (rawHighlights is List) {
      for (final item in rawHighlights) {
        final text = item?.toString().trim() ?? '';
        if (text.isNotEmpty) {
          highlights.add(text);
        }
      }
    }
    if (summary.isEmpty && highlights.isEmpty) return null;
    return AppChangelogEntry(
      version: version,
      date: date,
      summary: summary,
      highlights: List<String>.unmodifiable(highlights),
    );
  }
}

class AppChangelogFeed {
  const AppChangelogFeed({
    required this.schemaVersion,
    required this.entries,
  });

  static const AppChangelogFeed empty = AppChangelogFeed(
    schemaVersion: 1,
    entries: [],
  );

  final int schemaVersion;
  final List<AppChangelogEntry> entries;

  Map<String, dynamic> toJson() => {
        'schemaVersion': schemaVersion,
        'entries': entries.map((e) => e.toJson()).toList(growable: false),
      };

  static AppChangelogFeed? tryParse(Map<String, dynamic>? raw) {
    if (raw == null) return null;
    final schemaVersion = raw['schemaVersion'] is int
        ? raw['schemaVersion'] as int
        : int.tryParse(raw['schemaVersion']?.toString().trim() ?? '');
    if (schemaVersion != 1) return null;

    final rawEntries = raw['entries'];
    if (rawEntries is! List) return null;

    final byVersion = <String, AppChangelogEntry>{};
    for (final item in rawEntries) {
      if (item is! Map) continue;
      final parsed = AppChangelogEntry.tryParse(Map<String, dynamic>.from(item));
      if (parsed != null) {
        byVersion[parsed.version] = parsed;
      }
    }
    if (byVersion.isEmpty) return null;

    final sorted = byVersion.values.toList()
      ..sort((a, b) => compareSemanticVersionsDesc(a.version, b.version));
    return AppChangelogFeed(
      schemaVersion: schemaVersion!,
      entries: List<AppChangelogEntry>.unmodifiable(sorted),
    );
  }
}
