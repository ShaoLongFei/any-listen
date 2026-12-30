import 'dart:math';

import '../contracts/generated_constants.dart';
import '../models/music_models.dart';

enum RoamMode {
  defaultMode('default', '默认漫游', '共现相似 + 熟悉回味 + 探索平衡'),
  familiar('familiar', '熟悉味道', '偏重常听与久未重温'),
  explore('explore', '探索发现', '过滤已收藏，专挖新鲜曲目'),
  seed('seed', '单曲漫游', '围绕指定单曲共现发散');

  const RoamMode(this.id, this.label, this.desc);
  final String id;
  final String label;
  final String desc;
}

enum RoamFeedbackType { complete, skipEarly, skipMid, like, dislike, playError }

enum RoamRouteKind { cooccur, simiSong, familiar, artistDeep, tagExplore, coldStart }

const List<String> kStarterColdTags = [
  '华语',
  '粤语',
  '民谣',
  '欧美',
  '日语',
  '说唱',
  '摇滚',
  '轻音乐',
  '古风',
  '电子',
];

class RoamTrackReason {
  const RoamTrackReason({
    required this.route,
    required this.label,
    this.detail,
    this.sourcePlaylistId,
    this.tags = const [],
    this.cooccurCount,
  });

  final RoamRouteKind route;
  final String label;
  final String? detail;
  final String? sourcePlaylistId;
  final List<String> tags;
  final int? cooccurCount;
}

class RoamTrackItem {
  const RoamTrackItem({
    required this.track,
    required this.reason,
    required this.score,
  });

  final MusicTrack track;
  final RoamTrackReason reason;
  final double score;
}

class RoamBatchResponse {
  const RoamBatchResponse({
    required this.sessionId,
    required this.mode,
    required this.tracks,
    required this.seedSummary,
    this.degraded = false,
  });

  final String sessionId;
  final RoamMode mode;
  final List<RoamTrackItem> tracks;
  final String seedSummary;
  final bool degraded;
}

class RoamFeedbackResponse {
  const RoamFeedbackResponse({
    required this.shouldRefreshUpcoming,
    required this.consecutiveEarlySkips,
  });

  final bool shouldRefreshUpcoming;
  final int consecutiveEarlySkips;
}

class RoamProfileSummary {
  const RoamProfileSummary({
    required this.hasTasteHistory,
    required this.libraryCount,
    required this.roamListenCount,
    required this.topTags,
    required this.topArtists,
    required this.preferredColdTags,
    this.starterTags = kStarterColdTags,
  });

  final bool hasTasteHistory;
  final int libraryCount;
  final int roamListenCount;
  final List<String> topTags;
  final List<String> topArtists;
  final List<String> preferredColdTags;
  final List<String> starterTags;
}

/// Text normalization, fingerprinting, noise filtering, and decay math
/// ported from `packages/shared/app/modules/roam/normalize.ts`.
class RoamNormalize {
  const RoamNormalize._();

  static final RegExp _bracketSuffix = RegExp(
    r'[\s]*[\(\（\[\【](?:live|现场|伴奏|纯音乐|消音|完整版|正式版|remix|dj|cover|翻唱|女声版|男声版|吉他版|钢琴版|变速|降调|升调|电影.*|电视剧.*|插曲.*|主题曲.*|片尾曲.*|片头曲.*|feat\.?[^)\）\]\】]*)[\)\）\]\】]',
    caseSensitive: false,
  );
  static final RegExp _dashSuffix = RegExp(
    r'\s*-\s*(?:live|伴奏|dj|remix|cover|翻唱).*$',
    caseSensitive: false,
  );
  static final RegExp _punct = RegExp(r'''[·•・'"`’‘“”\-—_.,!！?？:：;；/\\|&+~～\u2026\s]+''');
  static final RegExp _artistSplit = RegExp(
    r'[、/,&；;]+|\s+(?:feat\.?|ft\.?|&|x)\s+',
    caseSensitive: false,
  );
  static final List<RegExp> _noisePatterns = [
    RegExp(r'(?:^|[\s(\（\[\【\-_])(?:伴奏|纯伴奏|消音|karaoke|instrumental|off\s*vocal)', caseSensitive: false),
    RegExp(r'(?:^|[\s(\（\[\【\-_])(?:dj版?|串烧|热播dj|车载dj|慢摇|电音dj)', caseSensitive: false),
    RegExp(r'(?:0\.\d+x|1\.\d+x|倍速|变速|加速版|降速版|sped\s*up|slowed)', caseSensitive: false),
    RegExp(r'(?:铃声|彩铃|闹铃|高潮版|片段)', caseSensitive: false),
    RegExp(r'(?:翻唱|cover(?:\s*by)?|翻自|戏腔版)', caseSensitive: false),
    RegExp(r'(?:吉他谱|教学|简谱|口琴谱|钢琴教学)', caseSensitive: false),
  ];

  static String _foldFullwidth(String input) {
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
    return _foldFullwidth(input).toLowerCase().replaceAll(_punct, '').trim();
  }

  static String normalizeTitle(String? name) {
    if (name == null || name.isEmpty) return '';
    final stripped =
        _foldFullwidth(name).replaceAll(_bracketSuffix, '').replaceAll(_dashSuffix, '');
    final norm = normalizeText(stripped);
    return norm.isNotEmpty ? norm : normalizeText(name);
  }

  static List<String> splitArtists(String? singer) {
    if (singer == null || singer.isEmpty) return const [];
    return singer.split(_artistSplit).map((s) => s.trim()).where((s) => s.isNotEmpty).toList();
  }

  static String primaryArtist(String? singer) {
    final parts = splitArtists(singer);
    return normalizeText(parts.isNotEmpty ? parts.first : (singer ?? ''));
  }

  static String trackFingerprint(String? name, String? singer) =>
      '${normalizeTitle(name)}|${primaryArtist(singer)}';

  static bool isNoiseTrack(String? name, [List<String> seedNames = const []]) {
    if (name == null || name.isEmpty) return true;
    final lower = _foldFullwidth(name).toLowerCase();
    final seedsLower = seedNames.map((s) => _foldFullwidth(s).toLowerCase()).toList();
    for (final re in _noisePatterns) {
      if (!re.hasMatch(lower)) continue;
      if (seedsLower.any(re.hasMatch)) continue;
      return true;
    }
    return false;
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

  static String? formatDurationMs(num? ms) {
    if (ms == null || ms <= 0) return null;
    final totalSec = (ms / 1000).round();
    final mins = totalSec ~/ 60;
    final secs = totalSec % 60;
    return '${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }
}
