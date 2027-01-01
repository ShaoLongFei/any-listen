import 'dart:math';

import 'generated_constants.dart';

class _VersionTagPattern {
  const _VersionTagPattern(this.tag, this.re);

  final String tag;
  final RegExp re;
}

/// Unified text normalization, version-tag extraction, fingerprinting, noise
/// detection, duration conversion, and decay math shared across Roam,
/// SearchAggregator, CrossPlatformTrackMatcher, and CommentAggregator.
///
/// Mirrors `packages/shared/common/trackNormalizer.ts` and golden fixture
/// `packages/shared/contracts/fixtures/roam-normalize.json`.
class TrackNormalizer {
  const TrackNormalizer._();

  static const int defaultDurationToleranceSec = 5;

  static final RegExp _kPunctRe = RegExp(
    r'''[·•・'"`’‘“”\-—_.,!！?？:：;；/\\|&+~～\u2026\s]+''',
  );

  static final RegExp _kArtistSplitRe = RegExp(
    r'[、/,&；;]+|\s+(?:feat\.?|ft\.?|&|x)\s+',
    caseSensitive: false,
  );

  static final RegExp _kBracketEditorialOrVersionRe = RegExp(
    r'[\s]*[\(\[\【](?:[^)\]\】]*(?:live|现场|演唱会|音乐会|巡演|concert|tour|stage|session|acoustic|unplugged|stripped|不插电|原声版|木吉他|伴奏|纯伴奏|纯音乐|消音|卡拉ok|无人声|去人声|instrumental|inst\.?|karaoke|off\s*vocal|no\s*vocal|minus\s*one|backing\s*track|remix|rmx|club\s*mix|extended\s*mix|mashup|混音|重混|电音|dj|串烧|慢摇|cover|翻唱|翻自|戏腔|demo|小样|试听|完整版|正式版|官方版|原版|女声版|男声版|童声版|吉他版|钢琴版|变速|倍速|加速|降速|慢速|升调|降调|sped\s*up|speed\s*up|slowed|nightcore|remaster(?:ed)?|explicit|official|audio|studio|电影|电视剧|影视|动漫|游戏|插曲|主题曲|片尾曲|片头曲|推广曲|宣传曲|原声带|ost|feat\.?|ft\.?)[^)\]\】]*)[\)\]\】]',
    caseSensitive: false,
  );

  static final RegExp _kDashSuffixRe = RegExp(
    r'\s*[-—]\s*(?:(?:live|现场|演唱会|伴奏|纯音乐|instrumental|inst\.?|acoustic|unplugged|dj|remix|rmx|cover|翻唱|demo|小样|试听|钢琴版|吉他版|完整版|正式版|remaster(?:ed)?).*)$',
    caseSensitive: false,
  );

  static final RegExp _kAnyBracketRe = RegExp(r'[\(\[（【][^)\]）】]*[\)\]）】]');
  static final RegExp _kWhitespaceRe = RegExp(r'\s+');
  static final RegExp _kDigitsOnlyRe = RegExp(r'^\d+$');

  static final RegExp _kPreviewTitleRe = RegExp(
    r'(?:试听版?|片段|高潮版|铃声|彩铃)|(?<![a-z])preview(?![a-z])',
    caseSensitive: false,
  );

  static final List<_VersionTagPattern> _kVersionTagPatterns = <_VersionTagPattern>[
    _VersionTagPattern(
      'live',
      RegExp(
        r'(?<![a-z])(?:live|concert|tour|stage|session)(?![a-z])|现场版?|演唱会|音乐会|巡演|ライブ|라이브',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'acoustic',
      RegExp(
        r'(?<![a-z])(?:acoustic|unplugged|stripped)(?![a-z])|不插电|原声弹唱|木吉他版?|(?<!电影|电视|电视剧|影视|动漫|游戏|动画)原声版|アコースティック|어쿠스틱',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'dj',
      RegExp(
        r'(?<![a-z])dj(?![a-z])|车载dj|慢摇|串烧|电音dj',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'remix',
      RegExp(
        r'(?<![a-z])(?:remix|rmx|club\s*mix|extended\s*mix|edm|mashup)(?![a-z])|混音版?|重混|电音版|リミックス|리믹스',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'instrumental',
      RegExp(
        r'(?<![a-z])(?:instrumental|inst\.?|karaoke|off\s*vocal|no\s*vocal|minus\s*one|backing\s*track)(?![a-z])|伴奏|纯伴奏|纯音乐|消音|卡拉ok|无人声|去人声|オフボーカル|インスト|반주',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'cover',
      RegExp(
        r'(?<![a-z])(?:cover|tribute)(?![a-z])|翻唱|翻自|戏腔版|カバー|커버',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'demo',
      RegExp(
        r'(?<![a-z])demo(?![a-z])|小样|试听版?|デモ|데모',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'speed',
      RegExp(
        r'(?<![a-z])(?:sped\s*up|speed\s*up|slowed(?:\s*\+?\s*reverb)?|nightcore)(?![a-z])|(?:0\.\d+x|1\.\d+x|倍速|变速|加速版?|降速版?|慢速版?|升调|降调)',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'piano',
      RegExp(
        r'(?<![a-z])piano\s*(?:ver\.?|version)(?![a-z])|钢琴版|钢琴弹唱',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'guitar',
      RegExp(
        r'(?<![a-z])guitar\s*(?:ver\.?|version)(?![a-z])|吉他版|吉他弹唱',
        caseSensitive: false,
      ),
    ),
    _VersionTagPattern(
      'vocal_gender',
      RegExp(r'女声版|男声版|童声版', caseSensitive: false),
    ),
  ];

  static final List<RegExp> _kNoisePatterns = <RegExp>[
    RegExp(
      r'(?:^|[\s(\（\[\【\-_])(?:伴奏|纯伴奏|消音|karaoke|instrumental|off\s*vocal)',
      caseSensitive: false,
    ),
    RegExp(
      r'(?:^|[\s(\（\[\【\-_])(?:dj版?|串烧|热播dj|车载dj|慢摇|电音dj)',
      caseSensitive: false,
    ),
    RegExp(
      r'(?:0\.\d+x|1\.\d+x|倍速|变速|加速版|降速版|sped\s*up|slowed)',
      caseSensitive: false,
    ),
    RegExp(r'(?:铃声|彩铃|闹铃|高潮版|片段)', caseSensitive: false),
    RegExp(r'(?:翻唱|cover(?:\s*by)?|翻自|戏腔版)', caseSensitive: false),
    RegExp(r'(?:吉他谱|教学|简谱|口琴谱|钢琴教学)', caseSensitive: false),
  ];

  static String foldFullwidth(String input) {
    final buf = StringBuffer();
    for (final rune in input.runes) {
      if (rune >= 0xFF01 && rune <= 0xFF5E) {
        buf.writeCharCode(rune - 0xFEE0);
      } else if (rune == 0x3000) {
        buf.writeCharCode(0x0020);
      } else {
        buf.writeCharCode(rune);
      }
    }
    return buf.toString();
  }

  static String normalizeText(String? input) {
    if (input == null || input.isEmpty) return '';
    return foldFullwidth(input).toLowerCase().replaceAll(_kPunctRe, '').trim();
  }

  static List<String> extractVersionTags(String? name) {
    if (name == null || name.isEmpty) return const <String>[];
    final folded = foldFullwidth(name);
    final tags = <String>[];
    for (final entry in _kVersionTagPatterns) {
      if (entry.re.hasMatch(folded)) {
        tags.add(entry.tag);
      }
    }
    return tags;
  }

  static String normalizeTitle(String? name) {
    if (name == null || name.isEmpty) return '';
    final folded = foldFullwidth(name);
    final stripped = folded
        .replaceAll(_kBracketEditorialOrVersionRe, '')
        .replaceAll(_kDashSuffixRe, '');
    final norm = normalizeText(stripped);
    return norm.isNotEmpty ? norm : normalizeText(folded);
  }

  static String stripBracketTags(String input) {
    return input
        .replaceAll(_kAnyBracketRe, ' ')
        .replaceAll(_kWhitespaceRe, ' ')
        .trim();
  }

  static List<String> splitArtists(String? singer) {
    if (singer == null || singer.isEmpty) return const <String>[];
    return foldFullwidth(singer)
        .split(_kArtistSplitRe)
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty)
        .toList();
  }

  static String primaryArtist(String? singer) {
    final parts = splitArtists(singer);
    return normalizeText(parts.isNotEmpty ? parts.first : (singer ?? ''));
  }

  static String sortSingers(String singer) {
    final parts = splitArtists(singer);
    if (parts.length <= 1) return singer.trim();
    final sorted = List<String>.from(parts)..sort();
    return sorted.join('、');
  }

  static String trackFingerprint(String? name, String? singer) =>
      '${normalizeTitle(name)}|${primaryArtist(singer)}';

  static bool isNoiseTrack(String? name, [List<String> seedNames = const <String>[]]) {
    if (name == null || name.isEmpty) return true;
    final lower = foldFullwidth(name).toLowerCase();
    final seedsLower = seedNames.map((s) => foldFullwidth(s).toLowerCase()).toList();
    for (final re in _kNoisePatterns) {
      if (!re.hasMatch(lower)) continue;
      if (seedsLower.any(re.hasMatch)) continue;
      return true;
    }
    return false;
  }

  static bool isPreviewTitle(String? name) {
    if (name == null || name.isEmpty) return false;
    return _kPreviewTitleRe.hasMatch(foldFullwidth(name));
  }

  static int? parseDurationSec(Object? interval) {
    if (interval == null) return null;
    if (interval is num) {
      if (!interval.isFinite || interval <= 0) return null;
      return interval.round();
    }
    final trimmed = interval.toString().trim();
    if (trimmed.isEmpty) return null;
    final parts = trimmed.split(':');
    if (parts.length < 2 || parts.length > 3) return null;
    var total = 0;
    for (final part in parts) {
      final p = part.trim();
      if (!_kDigitsOnlyRe.hasMatch(p)) return null;
      total = total * 60 + int.parse(p);
    }
    return total > 0 ? total : null;
  }

  static int? parseIntervalToMs(Object? interval) {
    final sec = parseDurationSec(interval);
    return sec == null ? null : sec * 1000;
  }

  static String? formatDurationMs(num? ms) {
    if (ms == null || !ms.isFinite || ms <= 0) return null;
    final totalSec = (ms / 1000).round();
    final hours = totalSec ~/ 3600;
    final mins = (totalSec % 3600) ~/ 60;
    final secs = totalSec % 60;
    if (hours > 0) {
      return '${hours.toString().padLeft(2, '0')}:${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
    }
    return '${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }

  static bool isDurationCompatible(
    int? a,
    int? b, {
    int toleranceSec = defaultDurationToleranceSec,
  }) {
    if (a == null || b == null) return true;
    return (a - b).abs() <= toleranceSec;
  }

  static double decayWeight(
    int tsMs,
    int nowMs, {
    double halfLifeDays = ContractConstants.roamDecayDefaultHalfLifeDays + 0.0,
  }) {
    if (tsMs <= 0) return ContractConstants.roamDecayFallbackWeight;
    final ageDays = max(0.0, (nowMs - tsMs) / (24 * 60 * 60 * 1000));
    return exp((-ln2 * ageDays) / halfLifeDays);
  }
}
