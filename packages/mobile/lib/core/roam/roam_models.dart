import 'package:flutter/foundation.dart';

import '../contracts/generated_constants.dart';
import '../contracts/track_normalizer.dart';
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

@immutable
class WySongMapping {
  const WySongMapping({
    required this.wySongId,
    this.wyArtistId,
  });

  final String wySongId;
  final String? wyArtistId;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'wySongId': wySongId,
        if (wyArtistId != null && wyArtistId!.isNotEmpty)
          'wyArtistId': wyArtistId,
      };

  static WySongMapping? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final wySongId = raw['wySongId']?.toString() ?? '';
    if (wySongId.isEmpty) return null;
    final artistRaw = raw['wyArtistId']?.toString();
    return WySongMapping(
      wySongId: wySongId,
      wyArtistId: (artistRaw != null && artistRaw.isNotEmpty) ? artistRaw : null,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is WySongMapping &&
          wySongId == other.wySongId &&
          wyArtistId == other.wyArtistId;

  @override
  int get hashCode => Object.hash(wySongId, wyArtistId);
}

@immutable
class WySimiPlaylist {
  const WySimiPlaylist({
    required this.id,
    required this.name,
    required this.trackCount,
  });

  final String id;
  final String name;
  final int trackCount;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'name': name,
        'trackCount': trackCount,
      };

  static WySimiPlaylist? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final id = raw['id']?.toString() ?? '';
    if (id.isEmpty) return null;
    final count = raw['trackCount'];
    return WySimiPlaylist(
      id: id,
      name: raw['name']?.toString() ?? '',
      trackCount: count is num ? count.toInt() : 0,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is WySimiPlaylist &&
          id == other.id &&
          name == other.name &&
          trackCount == other.trackCount;

  @override
  int get hashCode => Object.hash(id, name, trackCount);
}

@immutable
class WyPlaylistTrackIndex {
  const WyPlaylistTrackIndex({
    required this.id,
    required this.name,
    required this.trackIds,
    required this.tags,
  });

  final String id;
  final String name;
  final List<String> trackIds;
  final List<String> tags;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'name': name,
        'trackIds': trackIds,
        'tags': tags,
      };

  static WyPlaylistTrackIndex? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final id = raw['id']?.toString() ?? '';
    final rawTrackIds = raw['trackIds'];
    final rawTags = raw['tags'];
    if (id.isEmpty || rawTrackIds is! List || rawTags is! List) return null;
    return WyPlaylistTrackIndex(
      id: id,
      name: raw['name']?.toString() ?? '',
      trackIds: List<String>.unmodifiable(rawTrackIds.map((e) => e.toString())),
      tags: List<String>.unmodifiable(rawTags.map((e) => e.toString())),
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is WyPlaylistTrackIndex &&
          id == other.id &&
          name == other.name &&
          listEquals(trackIds, other.trackIds) &&
          listEquals(tags, other.tags);

  @override
  int get hashCode => Object.hash(
        id,
        name,
        Object.hashAll(trackIds),
        Object.hashAll(tags),
      );
}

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

/// Thin facade delegating all normalization primitives to the unified
/// [TrackNormalizer] contract.
class RoamNormalize {
  const RoamNormalize._();

  static String normalizeText(String? input) =>
      TrackNormalizer.normalizeText(input);

  static String normalizeTitle(String? name) =>
      TrackNormalizer.normalizeTitle(name);

  static List<String> splitArtists(String? singer) =>
      TrackNormalizer.splitArtists(singer);

  static String primaryArtist(String? singer) =>
      TrackNormalizer.primaryArtist(singer);

  static String trackFingerprint(String? name, String? singer) =>
      TrackNormalizer.trackFingerprint(name, singer);

  static bool isNoiseTrack(String? name, [List<String> seedNames = const []]) =>
      TrackNormalizer.isNoiseTrack(name, seedNames);

  static double decayWeight(
    int tsMs,
    int nowMs, {
    double halfLifeDays = ContractConstants.roamDecayDefaultHalfLifeDays + 0.0,
  }) =>
      TrackNormalizer.decayWeight(tsMs, nowMs, halfLifeDays: halfLifeDays);

  static String? formatDurationMs(num? ms) =>
      TrackNormalizer.formatDurationMs(ms);
}
