import 'dart:async';
import 'dart:convert';
import 'dart:math';

import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'roam_models.dart';
import 'wy_graph_client.dart';

const int _kBatchSize = 14;
const int _kSevenDaysMs = 7 * 24 * 60 * 60 * 1000;
const int _kFourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
const String _kProfileSettingKey = 'roam_profile_v1';

const Map<RoamMode, Map<RoamRouteKind, double>> kRoamRouteQuotas = {
  RoamMode.defaultMode: {
    RoamRouteKind.cooccur: 0.45,
    RoamRouteKind.simiSong: 0.10,
    RoamRouteKind.familiar: 0.18,
    RoamRouteKind.artistDeep: 0.08,
    RoamRouteKind.tagExplore: 0.14,
    RoamRouteKind.coldStart: 0.05,
  },
  RoamMode.familiar: {
    RoamRouteKind.familiar: 0.48,
    RoamRouteKind.cooccur: 0.25,
    RoamRouteKind.artistDeep: 0.17,
    RoamRouteKind.simiSong: 0.07,
    RoamRouteKind.tagExplore: 0.03,
    RoamRouteKind.coldStart: 0.0,
  },
  RoamMode.explore: {
    RoamRouteKind.cooccur: 0.48,
    RoamRouteKind.tagExplore: 0.27,
    RoamRouteKind.simiSong: 0.12,
    RoamRouteKind.artistDeep: 0.08,
    RoamRouteKind.coldStart: 0.05,
    RoamRouteKind.familiar: 0.0,
  },
  RoamMode.seed: {
    RoamRouteKind.cooccur: 0.62,
    RoamRouteKind.simiSong: 0.18,
    RoamRouteKind.artistDeep: 0.12,
    RoamRouteKind.tagExplore: 0.08,
    RoamRouteKind.familiar: 0.0,
    RoamRouteKind.coldStart: 0.0,
  },
};

class _WeightedEntry {
  _WeightedEntry({required this.score, required this.updatedAt});

  final double score;
  final int updatedAt;

  Map<String, dynamic> toJson() => {'score': score, 'updatedAt': updatedAt};

  static _WeightedEntry? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    final score = (raw['score'] as num?)?.toDouble();
    final updatedAt = (raw['updatedAt'] as num?)?.toInt();
    if (score == null || updatedAt == null) return null;
    return _WeightedEntry(score: score, updatedAt: updatedAt);
  }
}

class _RoamEventRecord {
  _RoamEventRecord({
    required this.ts,
    required this.fingerprint,
    required this.artist,
    required this.event,
    this.tags = const [],
  });

  final int ts;
  final String fingerprint;
  final String artist;
  final RoamFeedbackType event;
  final List<String> tags;

  Map<String, dynamic> toJson() => {
        'ts': ts,
        'fp': fingerprint,
        'artist': artist,
        'event': event.name,
        if (tags.isNotEmpty) 'tags': tags,
      };

  static _RoamEventRecord? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    final eventName = raw['event']?.toString();
    final matched = RoamFeedbackType.values.where((e) => e.name == eventName).firstOrNull;
    if (matched == null) return null;
    return _RoamEventRecord(
      ts: (raw['ts'] as num?)?.toInt() ?? 0,
      fingerprint: raw['fp']?.toString() ?? '',
      artist: raw['artist']?.toString() ?? '',
      event: matched,
      tags: (raw['tags'] as List? ?? const []).map((e) => e.toString()).toList(),
    );
  }
}

class _RoamProfileData {
  _RoamProfileData({
    this.events = const [],
    this.tagWeights = const {},
    this.artistAffinity = const {},
    this.recentPlayed = const {},
    this.preferredColdTags = const [],
  });

  final List<_RoamEventRecord> events;
  final Map<String, _WeightedEntry> tagWeights;
  final Map<String, _WeightedEntry> artistAffinity;
  final Map<String, int> recentPlayed;
  final List<String> preferredColdTags;

  Map<String, dynamic> toJson() => {
        'events': events.map((e) => e.toJson()).toList(),
        'tagWeights': tagWeights.map((k, v) => MapEntry(k, v.toJson())),
        'artistAffinity': artistAffinity.map((k, v) => MapEntry(k, v.toJson())),
        'recentPlayed': recentPlayed,
        'preferredColdTags': preferredColdTags,
      };

  static _RoamProfileData fromJson(Map<String, dynamic> json) {
    final events = (json['events'] as List? ?? const [])
        .map(_RoamEventRecord.fromJson)
        .whereType<_RoamEventRecord>()
        .toList();
    final tagWeights = <String, _WeightedEntry>{};
    if (json['tagWeights'] is Map) {
      (json['tagWeights'] as Map).forEach((k, v) {
        final parsed = _WeightedEntry.fromJson(v);
        if (parsed != null) tagWeights[k.toString()] = parsed;
      });
    }
    final artistAffinity = <String, _WeightedEntry>{};
    if (json['artistAffinity'] is Map) {
      (json['artistAffinity'] as Map).forEach((k, v) {
        final parsed = _WeightedEntry.fromJson(v);
        if (parsed != null) artistAffinity[k.toString()] = parsed;
      });
    }
    final recentPlayed = <String, int>{};
    if (json['recentPlayed'] is Map) {
      (json['recentPlayed'] as Map).forEach((k, v) {
        if (v is num) recentPlayed[k.toString()] = v.toInt();
      });
    }
    final coldTags = (json['preferredColdTags'] as List? ?? const [])
        .map((e) => e.toString())
        .where((s) => s.isNotEmpty)
        .toList();

    return _RoamProfileData(
      events: events,
      tagWeights: tagWeights,
      artistAffinity: artistAffinity,
      recentPlayed: recentPlayed,
      preferredColdTags: coldTags,
    );
  }
}

class WeightedSeed {
  const WeightedSeed({
    required this.track,
    required this.fingerprint,
    required this.artist,
    required this.weight,
  });

  final MusicTrack track;
  final String fingerprint;
  final String artist;
  final double weight;
}

class CooccurIdEntry {
  const CooccurIdEntry({
    required this.wySongId,
    required this.cooccurCount,
    required this.sourcePlaylistIds,
    required this.tags,
    required this.score,
  });

  final String wySongId;
  final int cooccurCount;
  final List<String> sourcePlaylistIds;
  final List<String> tags;
  final double score;
}

class ScoredCandidate {
  const ScoredCandidate({
    required this.track,
    required this.fingerprint,
    required this.artist,
    required this.baseScore,
    required this.reason,
  });

  final MusicTrack track;
  final String fingerprint;
  final String artist;
  final double baseScore;
  final RoamTrackReason reason;
}

class _SessionAffinityState {
  final Set<String> sessionPlayedFingerprints = <String>{};
  final Map<String, double> artistBoosts = <String, double>{};
  final Map<String, double> tagBoosts = <String, double>{};
  final Map<String, double> playlistPenalties = <String, double>{};
  final Set<String> excludedClusterArtists = <String>{};
  final List<String> recentArtists = <String>[];
  final List<String> recentPlaylists = <String>[];
  int consecutiveEarlySkips = 0;
}

class _RoamSession {
  _RoamSession({
    required this.id,
    required this.mode,
    this.seedTrack,
    this.coldStartTags = const [],
  });

  final String id;
  final RoamMode mode;
  final MusicTrack? seedTrack;
  final List<String> coldStartTags;
  final _SessionAffinityState affinity = _SessionAffinityState();
  final Map<String, String> lastBatchPlaylistIds = <String, String>{};
  final Map<String, List<String>> lastBatchTags = <String, List<String>>{};
}

/// Standalone local-first Roam recommendation engine ported from
/// `packages/shared/app/modules/roam/{engine.ts,scorer.ts}`.
class RoamEngine {
  RoamEngine({
    required this.db,
    required this.graphClient,
    Random? rng,
  }) : _rng = rng ?? Random();

  final MobileDatabase db;
  final WyGraphClient graphClient;
  final Random _rng;

  final Map<String, _RoamSession> _sessions = {};

  _RoamProfileData _loadProfile() {
    final raw = db.getSetting(_kProfileSettingKey);
    if (raw == null || raw.isEmpty) return _RoamProfileData();
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return _RoamProfileData.fromJson(Map<String, dynamic>.from(decoded));
      }
    } catch (_) {}
    return _RoamProfileData();
  }

  void _saveProfile(_RoamProfileData profile) {
    db.setSetting(_kProfileSettingKey, jsonEncode(profile.toJson()));
  }

  String _nextSessionId() {
    final nowHex = DateTime.now().millisecondsSinceEpoch.toRadixString(36);
    final randHex = _rng.nextInt(0xFFFFFF).toRadixString(36).padLeft(4, '0');
    return '$nowHex$randHex';
  }

  bool _matchesDislike(
    String name,
    String singer,
    List<({String fingerprint, String? name, String? singer})> rules,
  ) {
    if (rules.isEmpty) return false;
    final fp = RoamNormalize.trackFingerprint(name, singer);
    final normName = RoamNormalize.normalizeTitle(name);
    final normArtist = RoamNormalize.primaryArtist(singer);
    for (final r in rules) {
      if (r.fingerprint == fp) return true;
      if (r.name != null && r.name!.isNotEmpty) {
        final rn = RoamNormalize.normalizeTitle(r.name);
        final ra = r.singer != null && r.singer!.isNotEmpty
            ? RoamNormalize.primaryArtist(r.singer)
            : '';
        if (rn == normName && (ra.isEmpty || ra == normArtist)) return true;
      }
    }
    return false;
  }

  /// Build weighted taste seeds from local SQLite library + recent history + profile events.
  List<WeightedSeed> _buildWeightedSeeds({
    required _RoamProfileData profile,
    required List<({String fingerprint, String? name, String? singer})> dislikeRules,
    int? nowMs,
  }) {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final loveTracks = db.getPlaylistTracks('love');
    final customTracks = db.getAllCustomPlaylistTracks(limit: 300);
    final recentTracks = db.getPlaylistTracks('last_played');

    final map = <String, ({MusicTrack track, double weight})>{};

    void addSeed(MusicTrack track, double weight) {
      if (track.name.isEmpty) return;
      if (_matchesDislike(track.name, track.singer, dislikeRules)) return;
      final fp = RoamNormalize.trackFingerprint(track.name, track.singer);
      final prev = map[fp];
      if (prev == null) {
        map[fp] = (track: track, weight: weight);
      } else {
        // Prefer wy track when merging duplicates so graph lookup needs zero extra search
        final preferred = (!prev.track.isLocal && prev.track.source == 'wy')
            ? prev.track
            : ((!track.isLocal && track.source == 'wy') ? track : prev.track);
        map[fp] = (track: preferred, weight: prev.weight + weight);
      }
    }

    for (final t in loveTracks) {
      addSeed(t, 4.0);
    }
    for (final t in customTracks) {
      addSeed(t, 1.8);
    }
    for (var i = 0; i < recentTracks.length; i++) {
      // Recently played list is ordered newest-first; apply mild positional decay
      final posFactor = max(0.35, 1.0 - (i / 120.0));
      addSeed(recentTracks[i], 2.2 * posFactor);
    }

    // Apply decayed Roam feedback events to adjust seed weights
    final fpDelta = <String, double>{};
    for (final ev in profile.events) {
      final decay = RoamNormalize.decayWeight(ev.ts, now, halfLifeDays: 30);
      final delta = switch (ev.event) {
        RoamFeedbackType.like => 2.5,
        RoamFeedbackType.complete => 1.4,
        RoamFeedbackType.skipMid => -0.4,
        RoamFeedbackType.skipEarly => -1.8,
        RoamFeedbackType.dislike => -6.0,
        RoamFeedbackType.playError => 0.0,
      };
      fpDelta[ev.fingerprint] = (fpDelta[ev.fingerprint] ?? 0) + delta * decay;
    }

    final seeds = <WeightedSeed>[];
    for (final entry in map.entries) {
      final adjusted = entry.value.weight + (fpDelta[entry.key] ?? 0);
      if (adjusted <= 0.1) continue;
      seeds.add(
        WeightedSeed(
          track: entry.value.track,
          fingerprint: entry.key,
          artist: RoamNormalize.primaryArtist(entry.value.track.singer),
          weight: adjusted,
        ),
      );
    }
    seeds.sort((a, b) => b.weight.compareTo(a.weight));
    return seeds;
  }

  /// Co-occurrence ranking across independent playlists (Item-CF without a training server).
  static List<CooccurIdEntry> rankCooccurringTrackIds(
    List<({String id, List<String> trackIds, List<String> tags, double weight})> playlists,
    Set<String> excludeWySongIds, {
    int maxResults = 36,
  }) {
    final map = <String, ({int count, double weightedSum, Set<String> plIds, Set<String> tags})>{};

    for (final pl in playlists) {
      final sizeFactor = pl.trackIds.length > 300
          ? 0.65
          : (pl.trackIds.length > 150 ? 0.85 : 1.0);
      final seenInPl = <String>{};
      for (var idx = 0; idx < pl.trackIds.length; idx++) {
        final id = pl.trackIds[idx];
        if (id.isEmpty || seenInPl.contains(id) || excludeWySongIds.contains(id)) continue;
        seenInPl.add(id);
        final posFactor = idx < 80 ? 1.0 : 0.85;
        final delta = pl.weight * sizeFactor * posFactor;
        final prev = map[id];
        if (prev == null) {
          map[id] = (
            count: 1,
            weightedSum: delta,
            plIds: {pl.id},
            tags: {...pl.tags},
          );
        } else {
          prev.plIds.add(pl.id);
          prev.tags.addAll(pl.tags);
          map[id] = (
            count: prev.count + 1,
            weightedSum: prev.weightedSum + delta,
            plIds: prev.plIds,
            tags: prev.tags,
          );
        }
      }
    }

    final ranked = <CooccurIdEntry>[];
    map.forEach((wySongId, entry) {
      final score = pow(entry.count, 1.6) * (0.6 + 0.4 * (entry.weightedSum / entry.count));
      ranked.add(
        CooccurIdEntry(
          wySongId: wySongId,
          cooccurCount: entry.count,
          sourcePlaylistIds: entry.plIds.toList(),
          tags: entry.tags.toList(),
          score: score.toDouble(),
        ),
      );
    });
    ranked.sort((a, b) => b.score.compareTo(a.score));
    return ranked.take(maxResults).toList();
  }

  List<WeightedSeed> _pickAnchorSeeds(
    List<WeightedSeed> seeds,
    _SessionAffinityState session, {
    int count = 3,
  }) {
    if (seeds.isEmpty) return const [];
    final pool = seeds.take(60).toList();
    final preferred =
        pool.where((s) => !session.excludedClusterArtists.contains(s.artist)).toList();
    final working = preferred.length >= 2 ? preferred : pool;

    final scored = working.map((s) {
      final boost = session.artistBoosts[s.artist] ?? 0;
      return (seed: s, w: max(0.1, s.weight + boost * 1.5));
    }).toList();

    final totalW = scored.fold<double>(0, (sum, x) => sum + x.w);
    var pick = _rng.nextDouble() * totalW;
    var primary = scored.first.seed;
    for (final item in scored) {
      pick -= item.w;
      if (pick <= 0) {
        primary = item.seed;
        break;
      }
    }

    final chosen = <WeightedSeed>[primary];
    final usedFp = <String>{primary.fingerprint};
    final usedArtist = <String>{primary.artist};

    final remaining = scored.where((x) => !usedFp.contains(x.seed.fingerprint)).toList()
      ..sort((a, b) {
        final aDiff = usedArtist.contains(a.seed.artist) ? 0 : 1;
        final bDiff = usedArtist.contains(b.seed.artist) ? 0 : 1;
        if (aDiff != bDiff) return bDiff.compareTo(aDiff);
        return (b.w * (0.75 + _rng.nextDouble() * 0.5))
            .compareTo(a.w * (0.75 + _rng.nextDouble() * 0.5));
      });

    for (final item in remaining) {
      if (chosen.length >= count) break;
      chosen.add(item.seed);
      usedFp.add(item.seed.fingerprint);
      usedArtist.add(item.seed.artist);
    }
    return chosen;
  }

  List<RoamTrackItem> _selectRoamBatch({
    required RoamMode mode,
    required List<ScoredCandidate> candidates,
    required int batchSize,
    required List<({String fingerprint, String? name, String? singer})> dislikeRules,
    required Set<String> libraryFingerprints,
    required Map<String, int> recentPlayedMap,
    required _RoamProfileData profile,
    required _SessionAffinityState session,
    required List<String> seedNames,
    required int now,
  }) {
    final quotas = kRoamRouteQuotas[mode]!;

    // 1. Deduplicate and filter
    final deduped = <String, ScoredCandidate>{};
    for (final cand in candidates) {
      if (cand.track.id.isEmpty || cand.track.name.isEmpty) continue;
      if (session.sessionPlayedFingerprints.contains(cand.fingerprint)) continue;
      if (_matchesDislike(cand.track.name, cand.track.singer, dislikeRules)) continue;
      if (RoamNormalize.isNoiseTrack(cand.track.name, seedNames)) continue;
      if (mode == RoamMode.explore && libraryFingerprints.contains(cand.fingerprint)) continue;

      final recentTs = recentPlayedMap[cand.fingerprint];
      if (recentTs != null && now - recentTs < _kSevenDaysMs && mode == RoamMode.explore) {
        continue;
      }

      final existing = deduped[cand.fingerprint];
      if (existing == null || cand.baseScore > existing.baseScore) {
        deduped[cand.fingerprint] = cand;
      }
    }

    // 2. Score personalized affinity
    final scoredList = <({ScoredCandidate cand, double finalScore})>[];
    for (final cand in deduped.values) {
      var score = cand.baseScore;

      final profArtist = profile.artistAffinity[cand.artist];
      if (profArtist != null) {
        score += profArtist.score *
            RoamNormalize.decayWeight(profArtist.updatedAt, now, halfLifeDays: 30) *
            0.4;
      }
      score += (session.artistBoosts[cand.artist] ?? 0) * 1.2;

      if (cand.reason.tags.isNotEmpty) {
        var tagDelta = 0.0;
        for (final tag in cand.reason.tags) {
          final pt = profile.tagWeights[tag];
          if (pt != null) {
            tagDelta += pt.score *
                RoamNormalize.decayWeight(pt.updatedAt, now, halfLifeDays: 30) *
                0.15;
          }
          tagDelta += (session.tagBoosts[tag] ?? 0) * 0.6;
        }
        score += tagDelta.clamp(-2.0, 2.5);
      }

      if (cand.reason.sourcePlaylistId != null) {
        score += session.playlistPenalties[cand.reason.sourcePlaylistId] ?? 0;
      }

      final recentTs = recentPlayedMap[cand.fingerprint];
      if (recentTs != null) {
        final ageMs = now - recentTs;
        if (ageMs < _kSevenDaysMs) {
          score -= 4.0;
        } else if (ageMs < _kFourteenDaysMs && cand.reason.route != RoamRouteKind.familiar) {
          score -= 1.2;
        }
      }

      score += (_rng.nextDouble() - 0.5) * 0.35;
      scoredList.add((cand: cand, finalScore: score));
    }

    final byRoute = <RoamRouteKind, List<({ScoredCandidate cand, double finalScore})>>{};
    for (final item in scoredList) {
      byRoute.putIfAbsent(item.cand.reason.route, () => []).add(item);
    }
    for (final list in byRoute.values) {
      list.sort((a, b) => b.finalScore.compareTo(a.finalScore));
    }

    // 3. Interleaved quota selection with sliding-window artist & playlist dispersal
    final picked = <RoamTrackItem>[];
    final pickedFps = <String>{};
    final artistWindow = List<String>.from(
      session.recentArtists.length > 4
          ? session.recentArtists.sublist(session.recentArtists.length - 4)
          : session.recentArtists,
    );
    final playlistWindow = List<String>.from(
      session.recentPlaylists.length > 2
          ? session.recentPlaylists.sublist(session.recentPlaylists.length - 2)
          : session.recentPlaylists,
    );

    const routeOrder = [
      RoamRouteKind.cooccur,
      RoamRouteKind.cooccur,
      RoamRouteKind.familiar,
      RoamRouteKind.simiSong,
      RoamRouteKind.artistDeep,
      RoamRouteKind.tagExplore,
      RoamRouteKind.coldStart,
    ];
    final targetCounts = <RoamRouteKind, int>{
      for (final r in RoamRouteKind.values) r: (batchSize * (quotas[r] ?? 0)).round(),
    };
    final routePicked = <RoamRouteKind, int>{};

    bool canPlace(ScoredCandidate cand, bool strict) {
      if (pickedFps.contains(cand.fingerprint)) return false;
      if (!strict) return true;
      if (cand.artist.isNotEmpty) {
        final tail = artistWindow.length > 4
            ? artistWindow.sublist(artistWindow.length - 4)
            : artistWindow;
        if (tail.contains(cand.artist)) return false;
      }
      final plId = cand.reason.sourcePlaylistId;
      if (plId != null && plId.isNotEmpty) {
        final tail = playlistWindow.length > 2
            ? playlistWindow.sublist(playlistWindow.length - 2)
            : playlistWindow;
        if (tail.contains(plId)) return false;
      }
      return true;
    }

    void commitPick(({ScoredCandidate cand, double finalScore}) item) {
      picked.add(
        RoamTrackItem(
          track: item.cand.track,
          reason: item.cand.reason,
          score: double.parse(item.finalScore.toStringAsFixed(3)),
        ),
      );
      pickedFps.add(item.cand.fingerprint);
      if (item.cand.artist.isNotEmpty) artistWindow.add(item.cand.artist);
      if (item.cand.reason.sourcePlaylistId != null) {
        playlistWindow.add(item.cand.reason.sourcePlaylistId!);
      }
      routePicked[item.cand.reason.route] = (routePicked[item.cand.reason.route] ?? 0) + 1;
    }

    // Pass 1: honor route quotas with strict sliding-window diversity
    var madeProgress = true;
    while (picked.length < batchSize && madeProgress) {
      madeProgress = false;
      for (final route in routeOrder) {
        if (picked.length >= batchSize) break;
        final quota = targetCounts[route] ?? 0;
        if ((routePicked[route] ?? 0) >= quota) continue;
        final list = byRoute[route];
        if (list == null || list.isEmpty) continue;
        final idx = list.indexWhere((item) => canPlace(item.cand, true));
        if (idx >= 0) {
          commitPick(list.removeAt(idx));
          madeProgress = true;
        }
      }
    }

    // Pass 2: backfill remaining slots from highest-scoring candidates across all routes
    final remainingAll = byRoute.values
        .expand((l) => l)
        .where((item) => !pickedFps.contains(item.cand.fingerprint))
        .toList()
      ..sort((a, b) => b.finalScore.compareTo(a.finalScore));

    for (final strict in [true, false]) {
      for (final item in remainingAll) {
        if (picked.length >= batchSize) break;
        if (!canPlace(item.cand, strict)) continue;
        commitPick(item);
      }
    }

    return picked;
  }

  /// Summarize local user taste profile for UI cold-start / subtitle display.
  RoamProfileSummary getProfileSummary() {
    final now = DateTime.now().millisecondsSinceEpoch;
    final profile = _loadProfile();
    final dislikes = db.getDislikeList();
    final seeds = _buildWeightedSeeds(profile: profile, dislikeRules: dislikes, nowMs: now);

    final tagScores = profile.tagWeights.entries
        .map(
          (e) => (
            tag: e.key,
            score: e.value.score *
                RoamNormalize.decayWeight(e.value.updatedAt, now, halfLifeDays: 30),
          ),
        )
        .where((e) => e.score > 0.2)
        .toList()
      ..sort((a, b) => b.score.compareTo(a.score));

    final artistMap = <String, double>{};
    for (final s in seeds.take(30)) {
      final raw = RoamNormalize.splitArtists(s.track.singer).firstOrNull ?? s.track.singer;
      if (raw.isEmpty) continue;
      artistMap[raw] = (artistMap[raw] ?? 0) + s.weight;
    }
    final topArtists = artistMap.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));

    final roamListenCount = profile.events
        .where((e) => e.event == RoamFeedbackType.complete || e.event == RoamFeedbackType.like)
        .length;

    return RoamProfileSummary(
      hasTasteHistory: seeds.length >= 3,
      libraryCount: seeds.length,
      roamListenCount: roamListenCount,
      topTags: tagScores.take(5).map((e) => e.tag).toList(),
      topArtists: topArtists.take(4).map((e) => e.key).toList(),
      preferredColdTags: profile.preferredColdTags,
    );
  }

  /// Start a new Roam session and return the initial batch of tracks.
  Future<RoamBatchResponse> start({
    RoamMode mode = RoamMode.defaultMode,
    MusicTrack? seedTrack,
    List<String> coldStartTags = const [],
  }) async {
    final effectiveMode = seedTrack != null ? RoamMode.seed : mode;
    final cleanedTags = coldStartTags.where((t) => t.trim().isNotEmpty).take(4).toList();

    if (cleanedTags.isNotEmpty) {
      final profile = _loadProfile();
      _saveProfile(
        _RoamProfileData(
          events: profile.events,
          tagWeights: profile.tagWeights,
          artistAffinity: profile.artistAffinity,
          recentPlayed: profile.recentPlayed,
          preferredColdTags: cleanedTags,
        ),
      );
    }

    final session = _RoamSession(
      id: _nextSessionId(),
      mode: effectiveMode,
      seedTrack: seedTrack,
      coldStartTags: cleanedTags,
    );
    if (seedTrack != null) {
      session.affinity.sessionPlayedFingerprints.add(
        RoamNormalize.trackFingerprint(seedTrack.name, seedTrack.singer),
      );
    }
    _sessions[session.id] = session;
    if (_sessions.length > 8) {
      _sessions.remove(_sessions.keys.first);
    }

    return _generateBatch(session, batchSize: _kBatchSize);
  }

  /// Generate the next batch of tracks for an active Roam session.
  Future<RoamBatchResponse> nextBatch({
    required String sessionId,
    List<String> excludeFingerprints = const [],
    int batchSize = _kBatchSize,
  }) async {
    final session = _sessions[sessionId];
    if (session == null) {
      return start();
    }
    session.affinity.sessionPlayedFingerprints.addAll(excludeFingerprints);
    return _generateBatch(session, batchSize: batchSize);
  }

  /// Record user listening / like / dislike feedback and return whether to pivot upcoming tracks.
  RoamFeedbackResponse feedback({
    required String sessionId,
    required MusicTrack track,
    required RoamFeedbackType event,
    List<String>? tags,
  }) {
    final now = DateTime.now().millisecondsSinceEpoch;
    final fp = RoamNormalize.trackFingerprint(track.name, track.singer);
    final artist = RoamNormalize.primaryArtist(track.singer);
    final session = _sessions[sessionId];
    final effectiveTags = (tags != null && tags.isNotEmpty)
        ? tags
        : (session?.lastBatchTags[fp] ?? const <String>[]);

    // 1. Persist dislike rule if disliked
    if (event == RoamFeedbackType.dislike) {
      db.addDislike(fp, name: track.name, singer: track.singer);
    }

    // 2. Update persistent profile in SQLite
    final profile = _loadProfile();
    final nextEvents = List<_RoamEventRecord>.from(profile.events)
      ..add(
        _RoamEventRecord(
          ts: now,
          fingerprint: fp,
          artist: artist,
          event: event,
          tags: effectiveTags,
        ),
      );
    final trimmedEvents = nextEvents.length > 500
        ? nextEvents.sublist(nextEvents.length - 500)
        : nextEvents;

    final nextArtists = Map<String, _WeightedEntry>.from(profile.artistAffinity);
    final artistDelta = switch (event) {
      RoamFeedbackType.like => 2.2,
      RoamFeedbackType.complete => 0.9,
      RoamFeedbackType.skipMid => -0.25,
      RoamFeedbackType.skipEarly => -1.2,
      RoamFeedbackType.dislike => -3.5,
      RoamFeedbackType.playError => 0.0,
    };
    if (artist.isNotEmpty && artistDelta != 0) {
      final prev = nextArtists[artist];
      final decayed = prev != null
          ? prev.score * RoamNormalize.decayWeight(prev.updatedAt, now, halfLifeDays: 30)
          : 0.0;
      nextArtists[artist] = _WeightedEntry(
        score: (decayed + artistDelta).clamp(-8.0, 12.0),
        updatedAt: now,
      );
    }

    final nextTags = Map<String, _WeightedEntry>.from(profile.tagWeights);
    final tagDelta = switch (event) {
      RoamFeedbackType.like => 1.5,
      RoamFeedbackType.complete => 0.6,
      RoamFeedbackType.skipEarly => -0.7,
      RoamFeedbackType.dislike => -1.5,
      _ => 0.0,
    };
    if (tagDelta != 0) {
      for (final tag in effectiveTags) {
        final prev = nextTags[tag];
        final decayed = prev != null
            ? prev.score * RoamNormalize.decayWeight(prev.updatedAt, now, halfLifeDays: 30)
            : 0.0;
        nextTags[tag] = _WeightedEntry(
          score: (decayed + tagDelta).clamp(-4.0, 10.0),
          updatedAt: now,
        );
      }
    }

    final nextRecent = Map<String, int>.from(profile.recentPlayed);
    if (event != RoamFeedbackType.playError) {
      nextRecent[fp] = now;
      if (nextRecent.length > 400) {
        final entries = nextRecent.entries.toList()..sort((a, b) => b.value.compareTo(a.value));
        nextRecent
          ..clear()
          ..addEntries(entries.take(350));
      }
    }

    _saveProfile(
      _RoamProfileData(
        events: trimmedEvents,
        tagWeights: nextTags,
        artistAffinity: nextArtists,
        recentPlayed: nextRecent,
        preferredColdTags: profile.preferredColdTags,
      ),
    );

    // 3. Update live session state & check pivot trigger
    var shouldRefreshUpcoming = false;
    var consecutive = 0;
    if (session != null) {
      if (artist.isNotEmpty && artistDelta != 0) {
        session.affinity.artistBoosts[artist] =
            ((session.affinity.artistBoosts[artist] ?? 0) + artistDelta * 0.5).clamp(-5.0, 5.0);
      }
      for (final tag in effectiveTags) {
        if (tagDelta != 0) {
          session.affinity.tagBoosts[tag] =
              ((session.affinity.tagBoosts[tag] ?? 0) + tagDelta * 0.5).clamp(-3.0, 3.0);
        }
      }

      if (event == RoamFeedbackType.skipEarly || event == RoamFeedbackType.dislike) {
        final srcPl = session.lastBatchPlaylistIds[fp];
        if (srcPl != null) {
          session.affinity.playlistPenalties[srcPl] =
              (session.affinity.playlistPenalties[srcPl] ?? 0) - 1.4;
        }
        session.affinity.consecutiveEarlySkips += 1;
        consecutive = session.affinity.consecutiveEarlySkips;
        if (session.affinity.consecutiveEarlySkips >= 2) {
          if (artist.isNotEmpty) session.affinity.excludedClusterArtists.add(artist);
          shouldRefreshUpcoming = true;
          session.affinity.consecutiveEarlySkips = 0;
        }
      } else if (event == RoamFeedbackType.complete || event == RoamFeedbackType.like) {
        session.affinity.consecutiveEarlySkips = 0;
        consecutive = 0;
      }
    }

    return RoamFeedbackResponse(
      shouldRefreshUpcoming: shouldRefreshUpcoming,
      consecutiveEarlySkips: consecutive,
    );
  }

  Future<RoamBatchResponse> _generateBatch(
    _RoamSession session, {
    required int batchSize,
  }) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    final profile = _loadProfile();
    final dislikeRules = db.getDislikeList();
    final weightedSeeds =
        _buildWeightedSeeds(profile: profile, dislikeRules: dislikeRules, nowMs: now);

    final libraryFingerprints = <String>{
      for (final s in weightedSeeds) s.fingerprint,
    };
    final recentPlayedMap = Map<String, int>.from(profile.recentPlayed);

    // 1. Pick 1-3 anchor seeds
    final anchorSeeds = session.mode == RoamMode.seed && session.seedTrack != null
        ? [
            WeightedSeed(
              track: session.seedTrack!,
              fingerprint: RoamNormalize.trackFingerprint(
                session.seedTrack!.name,
                session.seedTrack!.singer,
              ),
              artist: RoamNormalize.primaryArtist(session.seedTrack!.singer),
              weight: 10.0,
            ),
          ]
        : _pickAnchorSeeds(weightedSeeds, session.affinity, count: 3);

    final seedNames = anchorSeeds.map((a) => a.track.name).toList();
    final candidates = <ScoredCandidate>[];
    final learnedTagsFromBatch = <String, int>{};
    var degraded = false;

    // 2. Route A: NetEase Graph (co-occurrence playlists + simiSong + artistTopSongs)
    if (anchorSeeds.isNotEmpty) {
      final resolved = await Future.wait(
        anchorSeeds.map((seed) async {
          final r = await graphClient.resolveWySong(seed.track);
          return r == null ? null : (seed: seed, wySongId: r.wySongId, wyArtistId: r.wyArtistId);
        }),
      );
      final resolvedAnchors = resolved
          .whereType<({WeightedSeed seed, String wySongId, String? wyArtistId})>()
          .toList();

      if (resolvedAnchors.isNotEmpty) {
        final excludeWyIds = resolvedAnchors.map((a) => a.wySongId).toSet();

        final simiPlaylistsPerAnchor = await Future.wait(
          resolvedAnchors.map((a) => graphClient.getSimiPlaylists(a.wySongId)),
        );
        final simiSongsPerAnchor = await Future.wait(
          resolvedAnchors.map((a) => graphClient.getSimiSongs(a.wySongId)),
        );

        final uniquePlaylistIds = <String, double>{};
        for (final list in simiPlaylistsPerAnchor) {
          for (var rank = 0; rank < list.length; rank++) {
            final pl = list[rank];
            final weight = 1.0 - rank * 0.08;
            final existing = uniquePlaylistIds[pl.id];
            if (existing == null || weight > existing) {
              uniquePlaylistIds[pl.id] = weight;
            }
          }
        }

        final targetPlIds = uniquePlaylistIds.keys.take(10).toList();
        if (targetPlIds.isNotEmpty) {
          final plDetails = await Future.wait(
            targetPlIds.map((id) => graphClient.getPlaylistTrackIds(id)),
          );
          final validPlaylists =
              <({String id, List<String> trackIds, List<String> tags, double weight})>[];
          for (final pl in plDetails) {
            if (pl == null || pl.trackIds.isEmpty) continue;
            validPlaylists.add((
              id: pl.id,
              trackIds: pl.trackIds,
              tags: pl.tags,
              weight: uniquePlaylistIds[pl.id] ?? 1.0,
            ));
            for (final tag in pl.tags) {
              learnedTagsFromBatch[tag] = (learnedTagsFromBatch[tag] ?? 0) + 1;
            }
          }

          if (validPlaylists.isNotEmpty) {
            final rankedIds = rankCooccurringTrackIds(
              validPlaylists,
              excludeWyIds,
              maxResults: 36,
            );
            final detailTracks = await graphClient.getSongsDetailBatch(
              rankedIds.map((r) => r.wySongId).toList(),
            );
            final trackById = <String, MusicTrack>{
              for (final t in detailTracks) t.musicId: t,
            };

            for (final entry in rankedIds) {
              final track = trackById[entry.wySongId];
              if (track == null) continue;
              final label = entry.cooccurCount >= 2
                  ? '多歌单共现 · ${entry.cooccurCount}张'
                  : '同源歌单推荐';
              candidates.add(
                ScoredCandidate(
                  track: track,
                  fingerprint: RoamNormalize.trackFingerprint(track.name, track.singer),
                  artist: RoamNormalize.primaryArtist(track.singer),
                  baseScore: 4.5 + min(4.0, entry.score * 0.65),
                  reason: RoamTrackReason(
                    route: RoamRouteKind.cooccur,
                    label: label,
                    sourcePlaylistId: entry.sourcePlaylistIds.firstOrNull,
                    tags: entry.tags,
                    cooccurCount: entry.cooccurCount,
                  ),
                ),
              );
            }
          } else {
            degraded = true;
          }
        } else {
          degraded = true;
        }

        // Secondary route: simiSong
        for (var i = 0; i < simiSongsPerAnchor.length; i++) {
          final seedName = resolvedAnchors[i].seed.track.name;
          for (final track in simiSongsPerAnchor[i]) {
            candidates.add(
              ScoredCandidate(
                track: track,
                fingerprint: RoamNormalize.trackFingerprint(track.name, track.singer),
                artist: RoamNormalize.primaryArtist(track.singer),
                baseScore: 4.2,
                reason: RoamTrackReason(
                  route: RoamRouteKind.simiSong,
                  label: seedName.isNotEmpty ? '与《$seedName》相似' : '相似歌曲',
                ),
              ),
            );
          }
        }

        // Artist deep cuts route
        final artistTargets =
            resolvedAnchors.where((a) => a.wyArtistId != null && a.wyArtistId!.isNotEmpty).take(2).toList();
        if (artistTargets.isNotEmpty) {
          final artistLists = await Future.wait(
            artistTargets.map((a) => graphClient.getArtistTopSongs(a.wyArtistId!)),
          );
          for (var i = 0; i < artistLists.length; i++) {
            final artistDisplay =
                RoamNormalize.splitArtists(artistTargets[i].seed.track.singer).firstOrNull ??
                    '常听歌手';
            for (final track in artistLists[i].take(25)) {
              final fp = RoamNormalize.trackFingerprint(track.name, track.singer);
              if (libraryFingerprints.contains(fp) && session.mode == RoamMode.explore) continue;
              candidates.add(
                ScoredCandidate(
                  track: track,
                  fingerprint: fp,
                  artist: RoamNormalize.primaryArtist(track.singer),
                  baseScore: 3.8,
                  reason: RoamTrackReason(
                    route: RoamRouteKind.artistDeep,
                    label: '$artistDisplay · 延伸曲目',
                  ),
                ),
              );
            }
          }
        }
      } else {
        degraded = true;
      }
    }

    // 3. Route C: Familiar Rediscovery
    if (session.mode != RoamMode.explore &&
        session.mode != RoamMode.seed &&
        weightedSeeds.isNotEmpty) {
      final familiarPool = weightedSeeds
          .where((s) => !session.affinity.sessionPlayedFingerprints.contains(s.fingerprint))
          .take(40);
      for (final seed in familiarPool) {
        final recentTs = recentPlayedMap[seed.fingerprint] ?? 0;
        final daysSince = recentTs > 0 ? (now - recentTs) / (24 * 60 * 60 * 1000) : 999.0;
        final rediscoveryBonus = daysSince >= 14 ? 2.2 : (daysSince >= 5 ? 1.0 : -1.5);
        candidates.add(
          ScoredCandidate(
            track: seed.track,
            fingerprint: seed.fingerprint,
            artist: seed.artist,
            baseScore: 3.4 + min(2.5, seed.weight * 0.3) + rediscoveryBonus,
            reason: RoamTrackReason(
              route: RoamRouteKind.familiar,
              label: daysSince >= 14 ? '久未重温' : '常听精选',
            ),
          ),
        );
      }
    }

    // 4. Route D: Multi-platform Tag Exploration / Cold Start
    final candidateTags = _resolveExplorationTags(session, profile, learnedTagsFromBatch, now);
    final tagTargets = candidateTags.take(candidates.length < batchSize ? 3 : 2).toList();
    if (tagTargets.isNotEmpty) {
      final tagResults = await Future.wait(
        tagTargets.map((tag) => graphClient.getTagDiscoveryTracks(tag)),
      );
      final isCold = weightedSeeds.length < 3 && session.mode != RoamMode.seed;
      for (var i = 0; i < tagResults.length; i++) {
        final tag = tagTargets[i];
        final res = tagResults[i];
        for (final track in res.tracks) {
          candidates.add(
            ScoredCandidate(
              track: track,
              fingerprint: RoamNormalize.trackFingerprint(track.name, track.singer),
              artist: RoamNormalize.primaryArtist(track.singer),
              baseScore: isCold ? 4.4 : 3.6,
              reason: RoamTrackReason(
                route: isCold ? RoamRouteKind.coldStart : RoamRouteKind.tagExplore,
                label: isCold ? '风格电台 · $tag' : '风格探索 · $tag',
                sourcePlaylistId: res.playlistId,
                tags: [tag],
              ),
            ),
          );
        }
      }
    }

    // 5. Fallback if network graph & tag discovery returned too few candidates
    if (candidates.length < 4) {
      degraded = true;
      try {
        final hotTracks = await graphClient.catalog.getTopSongsDetail(
          source: 'wy',
          boardId: '3778678',
          limit: 40,
        );
        for (final track in hotTracks) {
          candidates.add(
            ScoredCandidate(
              track: track,
              fingerprint: RoamNormalize.trackFingerprint(track.name, track.singer),
              artist: RoamNormalize.primaryArtist(track.singer),
              baseScore: 3.0,
              reason: const RoamTrackReason(
                route: RoamRouteKind.coldStart,
                label: '热门精选',
              ),
            ),
          );
        }
      } catch (_) {}
    }

    // 6. Score, blend, filter, and diversify
    final picked = _selectRoamBatch(
      mode: session.mode,
      candidates: candidates,
      batchSize: batchSize,
      dislikeRules: dislikeRules,
      libraryFingerprints: libraryFingerprints,
      recentPlayedMap: recentPlayedMap,
      profile: profile,
      session: session.affinity,
      seedNames: seedNames,
      now: now,
    );

    // 7. Record picked tracks in session memory
    for (final item in picked) {
      final fp = RoamNormalize.trackFingerprint(item.track.name, item.track.singer);
      final artist = RoamNormalize.primaryArtist(item.track.singer);
      session.affinity.sessionPlayedFingerprints.add(fp);
      if (artist.isNotEmpty) session.affinity.recentArtists.add(artist);
      if (item.reason.sourcePlaylistId != null) {
        session.affinity.recentPlaylists.add(item.reason.sourcePlaylistId!);
        session.lastBatchPlaylistIds[fp] = item.reason.sourcePlaylistId!;
      }
      if (item.reason.tags.isNotEmpty) {
        session.lastBatchTags[fp] = item.reason.tags;
      }
    }
    if (session.affinity.recentArtists.length > 30) {
      session.affinity.recentArtists.removeRange(0, session.affinity.recentArtists.length - 30);
    }
    if (session.affinity.recentPlaylists.length > 20) {
      session.affinity.recentPlaylists
          .removeRange(0, session.affinity.recentPlaylists.length - 20);
    }

    // Softly persist discovered tags to profile
    if (learnedTagsFromBatch.isNotEmpty && weightedSeeds.length >= 3) {
      final nextTags = Map<String, _WeightedEntry>.from(profile.tagWeights);
      learnedTagsFromBatch.forEach((tag, count) {
        final prev = nextTags[tag];
        final decayed = prev != null
            ? prev.score * RoamNormalize.decayWeight(prev.updatedAt, now, halfLifeDays: 30)
            : 0.0;
        nextTags[tag] = _WeightedEntry(
          score: min(8.0, double.parse((decayed + min(1.0, count * 0.25)).toStringAsFixed(3))),
          updatedAt: now,
        );
      });
      _saveProfile(
        _RoamProfileData(
          events: profile.events,
          tagWeights: nextTags,
          artistAffinity: profile.artistAffinity,
          recentPlayed: profile.recentPlayed,
          preferredColdTags: profile.preferredColdTags,
        ),
      );
    }

    return RoamBatchResponse(
      sessionId: session.id,
      mode: session.mode,
      tracks: picked,
      seedSummary: _buildSeedSummary(session, anchorSeeds, tagTargets),
      degraded: degraded,
    );
  }

  List<String> _resolveExplorationTags(
    _RoamSession session,
    _RoamProfileData profile,
    Map<String, int> batchTags,
    int now,
  ) {
    if (session.coldStartTags.isNotEmpty) return session.coldStartTags;

    const broadTags = {'流行', '华语', '榜单', '网络歌曲', '影视原声'};
    final scores = <String, double>{};
    profile.tagWeights.forEach((tag, entry) {
      final s = entry.score * RoamNormalize.decayWeight(entry.updatedAt, now, halfLifeDays: 30);
      if (s > 0.1) scores[tag] = (scores[tag] ?? 0) + s;
    });
    batchTags.forEach((tag, count) {
      scores[tag] = (scores[tag] ?? 0) + count * 0.8;
    });
    session.affinity.tagBoosts.forEach((tag, boost) {
      scores[tag] = (scores[tag] ?? 0) + boost;
    });

    final sorted = scores.entries.where((e) => e.value > 0).toList()
      ..sort((a, b) {
        final aSpec = broadTags.contains(a.key) ? 0.45 : 1.0;
        final bSpec = broadTags.contains(b.key) ? 0.45 : 1.0;
        return (b.value * bSpec).compareTo(a.value * aSpec);
      });

    if (sorted.isNotEmpty) return sorted.map((e) => e.key).toList();
    if (profile.preferredColdTags.isNotEmpty) return profile.preferredColdTags;
    return const ['华语', '粤语', '民谣'];
  }

  String _buildSeedSummary(_RoamSession session, List<WeightedSeed> anchors, List<String> tags) {
    if (session.mode == RoamMode.seed && session.seedTrack != null) {
      return '基于《${session.seedTrack!.name}》开启单曲漫游';
    }
    if (anchors.isNotEmpty) {
      final names = anchors.take(2).map((a) => '《${a.track.name}》').join('、');
      return '基于你的常听口味（$names等）生成';
    }
    if (tags.isNotEmpty) {
      return '基于 ${tags.take(2).join(' · ')} 风格为你开启漫游';
    }
    return '正在为你探索精选曲目';
  }
}
