/// Pure cover URL normalization, known-broken URL filtering, CDN fallback
/// variant generation, and anti-hotlink header mapping.
/// Mirrors `packages/shared/common/coverUrl.ts` so Web, Desktop, and Mobile
/// follow the same cover resolution policy.
class CoverUrlUtils {
  CoverUrlUtils._();

  static const String browserUserAgent =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 '
      '(KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

  static const List<String> _httpsUpgradeHostSuffixes = <String>[
    'music.126.net',
    '126.net',
    'gtimg.cn',
    'qq.com',
    'kugou.com',
    'kuwo.cn',
    'migu.cn',
    'hdslb.com',
  ];

  static final RegExp _qqEmptyMidRe = RegExp(
    r'/T00[12]R\d+x\d+M0000?(?:\.[a-z0-9]+)?(?:\?.*)?$',
    caseSensitive: false,
  );
  static final RegExp _invalidPathSegmentRe = RegExp(
    r'(?:^|/)(?:no_?pic|undefined|null)(?:\.[a-z0-9]+)?(?:/|$|\?)',
    caseSensitive: false,
  );
  static final RegExp _kugouEmptyStdmusicRe = RegExp(
    r'kugou\.com/stdmusic/(?:\d+/)?(?:\?.*)?$',
    caseSensitive: false,
  );
  static final RegExp _kuwoEmptyAlbumcoverRe = RegExp(
    r'kuwo\.cn/star/albumcover/(?:\d+/)?(?:\?.*)?$',
    caseSensitive: false,
  );
  static final RegExp _sizePlaceholderRe = RegExp(
    r'\{size\}|%7bsize%7d',
    caseSensitive: false,
  );
  static final RegExp _qqSizeTokenRe = RegExp(
    r'T00([12])R\d+x\d+M000',
    caseSensitive: false,
  );
  static final RegExp _kugouSizeSegmentRe = RegExp(
    r'/stdmusic/\d+/',
    caseSensitive: false,
  );
  static final RegExp _kuwoSizeSegmentRe = RegExp(
    r'/(albumcover|starheads)/\d+/',
    caseSensitive: false,
  );

  static bool _shouldUpgradeToHttps(String hostname) {
    final lower = hostname.toLowerCase();
    for (final suffix in _httpsUpgradeHostSuffixes) {
      if (lower == suffix || lower.endsWith('.$suffix')) return true;
    }
    return false;
  }

  static bool isKnownInvalidUrl(String? raw) {
    if (raw == null) return true;
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return true;

    final lower = trimmed.toLowerCase();
    if (lower == 'no_pic' ||
        lower == 'nopic' ||
        lower == 'undefined' ||
        lower == 'null') {
      return true;
    }
    if (_qqEmptyMidRe.hasMatch(trimmed)) return true;
    if (_kugouEmptyStdmusicRe.hasMatch(trimmed)) return true;
    if (_kuwoEmptyAlbumcoverRe.hasMatch(trimmed)) return true;

    final withScheme = trimmed.startsWith('//') ? 'https:$trimmed' : trimmed;
    final uri = Uri.tryParse(withScheme);
    if (uri == null) return true;
    if (uri.scheme != 'http' && uri.scheme != 'https') return true;
    if (uri.host.isEmpty) return true;
    if (_invalidPathSegmentRe.hasMatch(uri.path)) return true;
    return false;
  }

  static String? normalizeUrl(String? raw, {int thumbnailSize = 400}) {
    if (raw == null) return null;
    var trimmed = raw.trim();
    if (trimmed.isEmpty) return null;

    if (trimmed.contains('{size}') ||
        trimmed.toLowerCase().contains('%7bsize%7d')) {
      trimmed = trimmed.replaceAll(_sizePlaceholderRe, '$thumbnailSize');
    }

    if (isKnownInvalidUrl(trimmed)) return null;

    if (trimmed.startsWith('//')) {
      trimmed = 'https:$trimmed';
    }

    final uri = Uri.tryParse(trimmed);
    if (uri == null || (uri.scheme != 'http' && uri.scheme != 'https')) {
      return null;
    }

    if (uri.scheme == 'http' && _shouldUpgradeToHttps(uri.host)) {
      trimmed = uri.replace(scheme: 'https').toString();
    }

    // NetEase CDN supports ?param=400y400 for crisp, fast-loading thumbnails
    if (trimmed.toLowerCase().contains('music.126.net') &&
        !trimmed.contains('?')) {
      trimmed = '$trimmed?param=${thumbnailSize}y$thumbnailSize';
    }

    return trimmed;
  }

  /// Generates ordered fallback variants for a single cover URL.
  static List<String> buildUrlVariants(
    String? raw, {
    int thumbnailSize = 400,
  }) {
    final primary = normalizeUrl(raw, thumbnailSize: thumbnailSize);
    if (primary == null) return const <String>[];

    final variants = <String>[primary];
    void pushUnique(String? candidate) {
      if (candidate == null || candidate.isEmpty) return;
      if (!variants.contains(candidate)) {
        variants.add(candidate);
      }
    }

    final uri = Uri.tryParse(primary);
    if (uri == null) return variants;
    final host = uri.host.toLowerCase();

    // NetEase: if thumbnail ?param=... fails, try un-parameterized original
    if (host.contains('music.126.net') && uri.hasQuery) {
      pushUnique(uri.replace(query: '').toString().replaceFirst(RegExp(r'\?$'), ''));
    }

    // QQ Music: T002R500x500M000xxx -> 300x300 -> 150x150
    if ((host.contains('gtimg.cn') || host.contains('qq.com')) &&
        _qqSizeTokenRe.hasMatch(uri.path)) {
      for (final size in const [300, 150]) {
        pushUnique(
          primary.replaceFirstMapped(
            _qqSizeTokenRe,
            (m) => 'T00${m.group(1)}R${size}x${size}M000',
          ),
        );
      }
    }

    // Kugou: /stdmusic/{size}/ -> 400 -> 240 -> 150 -> original without size segment
    if (host.contains('kugou.com') && _kugouSizeSegmentRe.hasMatch(uri.path)) {
      for (final size in const [400, 240, 150]) {
        pushUnique(primary.replaceFirst(_kugouSizeSegmentRe, '/stdmusic/$size/'));
      }
      pushUnique(primary.replaceFirst(_kugouSizeSegmentRe, '/stdmusic/'));
    }

    // Kuwo: /albumcover/{size}/ or /starheads/{size}/ -> 300 -> 120
    if (host.contains('kuwo.cn') && _kuwoSizeSegmentRe.hasMatch(uri.path)) {
      for (final size in const [300, 120]) {
        pushUnique(
          primary.replaceFirstMapped(
            _kuwoSizeSegmentRe,
            (m) => '/${m.group(1)}/$size/',
          ),
        );
      }
    }

    // Original http:// fallback if auto-upgraded to https://
    if (raw != null &&
        raw.trim().toLowerCase().startsWith('http://') &&
        primary.startsWith('https://')) {
      final httpPrimary = 'http://${primary.substring(8)}';
      pushUnique(httpPrimary);
    }

    return variants;
  }

  /// Merges primary + fallback cover URLs: tries every source's primary URL first,
  /// then degraded variants across sources.
  static List<String> collectCandidateUrls(
    String? primary,
    List<String?> fallbacks, {
    int thumbnailSize = 400,
  }) {
    final allSources = <String?>[primary, ...fallbacks];
    final lists = <List<String>>[];
    for (final src in allSources) {
      final v = buildUrlVariants(src, thumbnailSize: thumbnailSize);
      if (v.isNotEmpty) lists.add(v);
    }
    if (lists.isEmpty) return const <String>[];

    final out = <String>[];
    final seen = <String>{};
    void push(String url) {
      if (seen.add(url)) out.add(url);
    }

    for (final list in lists) {
      push(list.first);
    }
    for (final list in lists) {
      for (var i = 1; i < list.length; i++) {
        push(list[i]);
      }
    }
    return out;
  }

  static Map<String, String> headersForUrl(String url) {
    final lower = url.toLowerCase();
    final headers = <String, String>{
      'User-Agent': browserUserAgent,
      'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    };
    if (lower.contains('music.126.net') || lower.contains('163.com')) {
      headers['Referer'] = 'https://music.163.com/';
    } else if (lower.contains('gtimg.cn') || lower.contains('qq.com')) {
      headers['Referer'] = 'https://y.qq.com/';
    } else if (lower.contains('kugou.com')) {
      headers['Referer'] = 'https://www.kugou.com/';
    } else if (lower.contains('kuwo.cn')) {
      headers['Referer'] = 'https://www.kuwo.cn/';
    } else if (lower.contains('migu.cn')) {
      headers['Referer'] = 'https://music.migu.cn/';
    } else if (lower.contains('hdslb.com') || lower.contains('bilibili.com')) {
      headers['Referer'] = 'https://www.bilibili.com/';
    }
    return headers;
  }
}
