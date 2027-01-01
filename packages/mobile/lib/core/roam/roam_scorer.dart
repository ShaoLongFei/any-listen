import 'dart:math';

import '../contracts/generated_constants.dart';
import '../contracts/track_normalizer.dart';
import '../models/music_models.dart';
import 'roam_models.dart';

const int _kSevenDaysMs = 7 * 24 * 60 * 60 * 1000;
const int _kFourteenDaysMs = 14 * 24 * 60 * 60 * 1000;

const Map<RoamRouteKind, String> _kRoamRouteContractKeys = {
  RoamRouteKind.cooccur: 'cooccur',
  RoamRouteKind.simiSong: 'simi_song',
  RoamRouteKind.familiar: 'familiar',
  RoamRouteKind.artistDeep: 'artist_deep',
  RoamRouteKind.tagExplore: 'tag_explore',
  RoamRouteKind.coldStart: 'cold_start',
};

final Map<RoamMode, Map<RoamRouteKind, double>> kRoamRouteQuotas = Map.unmodifiable({
  for (final mode in RoamMode.values)
    mode: Map<RoamRouteKind, double>.unmodifiable({
      for (final entry in _kRoamRouteContractKeys.entries)
        entry.key: ContractConstants.roamRouteQuotas[mode.id]![entry.value]!,
    }),
});

typedef RoamDislikeRule = ({String fingerprint, String? name, String? singer});

class RoamWeightedEntry {
  const RoamWeightedEntry({required this.score, required this.updatedAt});

  final double score;
  final int updatedAt;

  Map<String, dynamic> toJson() => {'score': score, 'updatedAt': updatedAt};

  static RoamWeightedEntry? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    final rawScore = raw['score'];
    final rawUpdatedAt = raw['updatedAt'];
    if (rawScore is! num || rawUpdatedAt is! num) return null;
    return RoamWeightedEntry(score: rawScore.toDouble(), updatedAt: rawUpdatedAt.toInt());
  }
}

class RoamEventRecord {
  const RoamEventRecord({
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

  static RoamEventRecord? fromJson(dynamic raw) {
    if (raw is! Map) return null;
    final eventName = raw['event']?.toString();
    final matched = RoamFeedbackType.values.where((e) => e.name == eventName).firstOrNull;
    if (matched == null) return null;
    final rawTs = raw['ts'];
    final ts = rawTs is num ? rawTs.toInt() : 0;
    return RoamEventRecord(
      ts: ts,
      fingerprint: raw['fp']?.toString() ?? '',
      artist: raw['artist']?.toString() ?? '',
      event: matched,
      tags: (raw['tags'] is List ? raw['tags'] as List : const []).map((e) => e.toString()).toList(),
    );
  }
}

class RoamProfileData {
  const RoamProfileData({
    this.events = const [],
    this.tagWeights = const {},
    this.artistAffinity = const {},
    this.recentPlayed = const {},
    this.preferredColdTags = const [],
  });

  final List<RoamEventRecord> events;
  final Map<String, RoamWeightedEntry> tagWeights;
  final Map<String, RoamWeightedEntry> artistAffinity;
  final Map<String, int> recentPlayed;
  final List<String> preferredColdTags;

  RoamProfileData copyWith({
    List<RoamEventRecord>? events,
    Map<String, RoamWeightedEntry>? tagWeights,
    Map<String, RoamWeightedEntry>? artistAffinity,
    Map<String, int>? recentPlayed,
    List<String>? preferredColdTags,
  }) {
    return RoamProfileData(
      events: events ?? this.events,
      tagWeights: tagWeights ?? this.tagWeights,
      artistAffinity: artistAffinity ?? this.artistAffinity,
      recentPlayed: recentPlayed ?? this.recentPlayed,
      preferredColdTags: preferredColdTags ?? this.preferredColdTags,
    );
  }

  Map<String, dynamic> toJson() => {
        'events': events.map((e) => e.toJson()).toList(),
        'tagWeights': tagWeights.map((k, v) => MapEntry(k, v.toJson())),
        'artistAffinity': artistAffinity.map((k, v) => MapEntry(k, v.toJson())),
        'recentPlayed': recentPlayed,
        'preferredColdTags': preferredColdTags,
      };

  static RoamProfileData fromJson(Map<String, dynamic> json) {
    final events = (json['events'] is List ? json['events'] as List : const [])
        .map(RoamEventRecord.fromJson)
        .whereType<RoamEventRecord>()
        .toList();
    final tagWeights = <String, RoamWeightedEntry>{};
    if (json['tagWeights'] is Map) {
      (json['tagWeights'] as Map).forEach((k, v) {
        final parsed = RoamWeightedEntry.fromJson(v);
        if (parsed != null) tagWeights[k.toString()] = parsed;
      });
    }
    final artistAffinity = <String, RoamWeightedEntry>{};
    if (json['artistAffinity'] is Map) {
      (json['artistAffinity'] as Map).forEach((k, v) {
        final parsed = RoamWeightedEntry.fromJson(v);
        if (parsed != null) artistAffinity[k.toString()] = parsed;
      });
    }
    final recentPlayed = <String, int>{};
    if (json['recentPlayed'] is Map) {
      (json['recentPlayed'] as Map).forEach((k, v) {
        if (v is num) recentPlayed[k.toString()] = v.toInt();
      });
    }
    final coldTags = (json['preferredColdTags'] is List ? json['preferredColdTags'] as List : const [])
        .map((e) => e.toString())
        .where((s) => s.isNotEmpty)
        .toList();

    return RoamProfileData(
      events: events,
      tagWeights: tagWeights,
      artistAffinity: artistAffinity,
      recentPlayed: recentPlayed,
      preferredColdTags: coldTags,
    );
  }
}

class RoamSeedLibrarySnapshot {
  const RoamSeedLibrarySnapshot({
    required this.loveTracks,
    required this.customTracks,
    required this.recentTracks,
    required this.dislikeRules,
    required this.profile,
  });

  final List<MusicTrack> loveTracks;
  final List<MusicTrack> customTracks;
  final List<MusicTrack> recentTracks;
  final List<RoamDislikeRule> dislikeRules;
  final RoamProfileData profile;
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

class RoamSessionAffinityState {
  final Set<String> sessionPlayedFingerprints = <String>{};
  final Map<String, double> artistBoosts = <String, double>{};
  final Map<String, double> tagBoosts = <String, double>{};
  final Map<String, double> playlistPenalties = <String, double>{};
  final Set<String> excludedClusterArtists = <String>{};
  final List<String> recentArtists = <String>[];
  final List<String> recentPlaylists = <String>[];
  int consecutiveEarlySkips = 0;

  RoamFeedbackResponse applyFeedback({
    required String fingerprint,
    required String artist,
    required RoamFeedbackType event,
    required List<String> tags,
    String? sourcePlaylistId,
  }) {
    if (fingerprint.isNotEmpty) {
      sessionPlayedFingerprints.add(fingerprint);
    }

    if (event == RoamFeedbackType.playError) {
      return RoamFeedbackResponse(
        shouldRefreshUpcoming: false,
        consecutiveEarlySkips: consecutiveEarlySkips,
      );
    }

    final artistDelta = switch (event) {
      RoamFeedbackType.like => 2.2,
      RoamFeedbackType.complete => 0.9,
      RoamFeedbackType.skipMid => -0.25,
      RoamFeedbackType.skipEarly => -1.2,
      RoamFeedbackType.dislike => -3.5,
      RoamFeedbackType.playError => 0.0,
    };
    if (artist.isNotEmpty && artistDelta != 0) {
      artistBoosts[artist] = ((artistBoosts[artist] ?? 0) + artistDelta * 0.5).clamp(-5.0, 5.0);
    }

    final tagDelta = switch (event) {
      RoamFeedbackType.like => 1.5,
      RoamFeedbackType.complete => 0.6,
      RoamFeedbackType.skipEarly => -0.7,
      RoamFeedbackType.dislike => -1.5,
      _ => 0.0,
    };
    if (tagDelta != 0) {
      for (final tag in tags) {
        if (tag.isEmpty) continue;
        tagBoosts[tag] = ((tagBoosts[tag] ?? 0) + tagDelta * 0.5).clamp(-3.0, 3.0);
      }
    }

    var shouldRefreshUpcoming = false;
    if (event == RoamFeedbackType.skipEarly || event == RoamFeedbackType.dislike) {
      if (sourcePlaylistId != null && sourcePlaylistId.isNotEmpty) {
        playlistPenalties[sourcePlaylistId] =
            ((playlistPenalties[sourcePlaylistId] ?? 0) - 1.4).clamp(-4.0, 0.0);
      }
      consecutiveEarlySkips += 1;
      if (consecutiveEarlySkips >= 2) {
        if (artist.isNotEmpty) excludedClusterArtists.add(artist);
        shouldRefreshUpcoming = true;
        consecutiveEarlySkips = 0;
      }
    } else if (event == RoamFeedbackType.complete ||
        event == RoamFeedbackType.like ||
        event == RoamFeedbackType.skipMid) {
      consecutiveEarlySkips = 0;
    }

    return RoamFeedbackResponse(
      shouldRefreshUpcoming: shouldRefreshUpcoming,
      consecutiveEarlySkips: consecutiveEarlySkips,
    );
  }

  void trimMemory() {
    if (sessionPlayedFingerprints.length > 500) {
      final keep = sessionPlayedFingerprints
          .toList()
          .sublist(sessionPlayedFingerprints.length - 400);
      sessionPlayedFingerprints
        ..clear()
        ..addAll(keep);
    }
    if (recentArtists.length > 30) {
      recentArtists.removeRange(0, recentArtists.length - 30);
    }
    if (recentPlaylists.length > 20) {
      recentPlaylists.removeRange(0, recentPlaylists.length - 20);
    }
  }
}

/// Pure, stateless Roam scoring, seed selection, dislike matching, co-occurrence ranking,
/// and batch diversification helpers with zero database or network dependencies.
class RoamScorer {
  const RoamScorer._();

  static bool matchesDislike(
    String name,
    String singer,
    List<RoamDislikeRule> rules,
  ) {
    if (rules.isEmpty) return false;
    final fp = TrackNormalizer.trackFingerprint(name, singer);
    final normName = TrackNormalizer.normalizeTitle(name);
    final rawName = TrackNormalizer.normalizeText(name);
    final artists = TrackNormalizer.splitArtists(singer).map(TrackNormalizer.normalizeText).toList();
    final normSinger = TrackNormalizer.normalizeText(singer);

    for (final rule in rules) {
      if (rule.fingerprint.isNotEmpty && rule.fingerprint == fp) return true;
      final rName =
          rule.name != null && rule.name!.isNotEmpty ? TrackNormalizer.normalizeTitle(rule.name) : '';
      final rRawName =
          rule.name != null && rule.name!.isNotEmpty ? TrackNormalizer.normalizeText(rule.name) : '';
      final rSinger = rule.singer != null && rule.singer!.isNotEmpty
          ? TrackNormalizer.normalizeText(rule.singer)
          : '';

      if (rName.isNotEmpty && rSinger.isNotEmpty) {
        final nameMatch = normName == rName || rawName == rRawName;
        final singerMatch = normSinger == rSinger || artists.contains(rSinger);
        if (nameMatch && singerMatch) return true;
      } else if (rName.isNotEmpty && rSinger.isEmpty) {
        if (normName == rName || rawName == rRawName) return true;
      } else if (rName.isEmpty && rSinger.isNotEmpty) {
        if (normSinger == rSinger || artists.contains(rSinger)) return true;
      }
    }
    return false;
  }

  /// Build weighted taste seeds from library playlists, recent history, and decayed feedback events.
  static List<WeightedSeed> buildWeightedSeeds({
    required List<MusicTrack> loveTracks,
    required List<MusicTrack> customTracks,
    required List<MusicTrack> recentTracks,
    required RoamProfileData profile,
    required List<RoamDislikeRule> dislikeRules,
    required int nowMs,
  }) {
    final map = <String, ({MusicTrack track, double weight})>{};

    void addSeed(MusicTrack track, double weight) {
      if (track.name.isEmpty) return;
      if (matchesDislike(track.name, track.singer, dislikeRules)) return;
      final fp = TrackNormalizer.trackFingerprint(track.name, track.singer);
      final prev = map[fp];
      if (prev == null) {
        map[fp] = (track: track, weight: weight);
      } else {
        // Prefer wy track when merging duplicates so graph lookup needs zero extra search
        final preferred = prev.track.source == 'wy'
            ? prev.track
            : (track.source == 'wy' ? track : prev.track);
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
      final decay = TrackNormalizer.decayWeight(ev.ts, nowMs, halfLifeDays: 30);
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
          artist: TrackNormalizer.primaryArtist(entry.value.track.singer),
          weight: adjusted,
        ),
      );
    }
    seeds.sort((a, b) => b.weight.compareTo(a.weight));
    return seeds;
  }

  /// Summarize local user taste profile for UI cold-start / subtitle display.
  static RoamProfileSummary buildProfileSummary(
    RoamSeedLibrarySnapshot snapshot, {
    required int nowMs,
  }) {
    final seeds = buildWeightedSeeds(
      loveTracks: snapshot.loveTracks,
      customTracks: snapshot.customTracks,
      recentTracks: snapshot.recentTracks,
      profile: snapshot.profile,
      dislikeRules: snapshot.dislikeRules,
      nowMs: nowMs,
    );

    final tagScores = snapshot.profile.tagWeights.entries
        .map(
          (e) => (
            tag: e.key,
            score: e.value.score *
                TrackNormalizer.decayWeight(e.value.updatedAt, nowMs, halfLifeDays: 30),
          ),
        )
        .where((e) => e.score > 0.2)
        .toList()
      ..sort((a, b) => b.score.compareTo(a.score));

    final artistMap = <String, double>{};
    for (final s in seeds.take(30)) {
      final raw = TrackNormalizer.splitArtists(s.track.singer).firstOrNull ?? s.track.singer;
      if (raw.isEmpty) continue;
      artistMap[raw] = (artistMap[raw] ?? 0) + s.weight;
    }
    final topArtists = artistMap.entries.toList()
      ..sort((a, b) => b.value.compareTo(a.value));

    final roamListenCount = snapshot.profile.events
        .where((e) => e.event == RoamFeedbackType.complete || e.event == RoamFeedbackType.like)
        .length;

    return RoamProfileSummary(
      hasTasteHistory: seeds.length >= 3,
      libraryCount: seeds.length,
      roamListenCount: roamListenCount,
      topTags: tagScores.take(5).map((e) => e.tag).toList(),
      topArtists: topArtists.take(4).map((e) => e.key).toList(),
      preferredColdTags: snapshot.profile.preferredColdTags,
    );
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

  /// Pick 1..count cohesive anchor seeds while preferring distinct artists across all slots.
  static List<WeightedSeed> pickAnchorSeeds(
    List<WeightedSeed> seeds,
    RoamSessionAffinityState session, {
    int count = 3,
    Random? rng,
  }) {
    if (seeds.isEmpty || count <= 0) return const [];
    final r = rng ?? Random();
    final pool = seeds.take(60).toList();
    final preferred =
        pool.where((s) => !session.excludedClusterArtists.contains(s.artist)).toList();
    final working = preferred.length >= 2 ? preferred : pool;

    final scored = working.map((s) {
      final boost = session.artistBoosts[s.artist] ?? 0;
      return (seed: s, w: max(0.1, s.weight + boost * 1.5));
    }).toList();

    final totalW = scored.fold<double>(0, (sum, x) => sum + x.w);
    var pick = r.nextDouble() * totalW;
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

    final remaining = scored
        .where((x) => !usedFp.contains(x.seed.fingerprint))
        .map((x) => (seed: x.seed, sortScore: x.w * (0.75 + r.nextDouble() * 0.5)))
        .toList()
      ..sort((a, b) => b.sortScore.compareTo(a.sortScore));

    for (final strictArtist in const [true, false]) {
      for (final item in remaining) {
        if (chosen.length >= count) break;
        if (usedFp.contains(item.seed.fingerprint)) continue;
        if (strictArtist && usedArtist.contains(item.seed.artist)) continue;
        chosen.add(item.seed);
        usedFp.add(item.seed.fingerprint);
        usedArtist.add(item.seed.artist);
      }
    }

    return chosen;
  }

  /// Filter, score, blend across routes, and apply sliding-window artist & playlist dispersal.
  static List<RoamTrackItem> selectRoamBatch({
    required RoamMode mode,
    required List<ScoredCandidate> candidates,
    required int batchSize,
    required List<RoamDislikeRule> dislikeRules,
    required Set<String> libraryFingerprints,
    required Map<String, int> recentPlayedMap,
    required RoamProfileData profile,
    required RoamSessionAffinityState session,
    required List<String> seedNames,
    required int nowMs,
    Random? rng,
  }) {
    final r = rng ?? Random();
    final quotas = kRoamRouteQuotas[mode]!;

    // 1. Deduplicate and filter
    final deduped = <String, ScoredCandidate>{};
    for (final cand in candidates) {
      if (cand.track.id.isEmpty || cand.track.name.isEmpty) continue;
      if (session.sessionPlayedFingerprints.contains(cand.fingerprint)) continue;
      if (matchesDislike(cand.track.name, cand.track.singer, dislikeRules)) continue;
      if (TrackNormalizer.isNoiseTrack(cand.track.name, seedNames)) continue;
      if (mode == RoamMode.explore && libraryFingerprints.contains(cand.fingerprint)) continue;

      final recentTs = recentPlayedMap[cand.fingerprint];
      if (recentTs != null && nowMs - recentTs < _kSevenDaysMs && mode == RoamMode.explore) {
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
            TrackNormalizer.decayWeight(profArtist.updatedAt, nowMs, halfLifeDays: 30) *
            0.4;
      }
      score += (session.artistBoosts[cand.artist] ?? 0) * 1.2;

      if (cand.reason.tags.isNotEmpty) {
        var tagDelta = 0.0;
        for (final tag in cand.reason.tags) {
          final pt = profile.tagWeights[tag];
          if (pt != null) {
            tagDelta += pt.score *
                TrackNormalizer.decayWeight(pt.updatedAt, nowMs, halfLifeDays: 30) *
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
        final ageMs = nowMs - recentTs;
        if (ageMs < _kSevenDaysMs) {
          score -= 4.0;
        } else if (ageMs < _kFourteenDaysMs && cand.reason.route != RoamRouteKind.familiar) {
          score -= 1.2;
        }
      }

      score += (r.nextDouble() - 0.5) * 0.35;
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
      for (final route in RoamRouteKind.values) route: (batchSize * (quotas[route] ?? 0)).round(),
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
      final plId = item.cand.reason.sourcePlaylistId;
      if (plId != null && plId.isNotEmpty) {
        playlistWindow.add(plId);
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

    for (final strict in const [true, false]) {
      for (final item in remainingAll) {
        if (picked.length >= batchSize) break;
        if (!canPlace(item.cand, strict)) continue;
        commitPick(item);
      }
    }

    return picked;
  }

  /// Resolve prioritized exploration tags with broad-tag down-weighting and fallbacks.
  static List<String> resolveExplorationTags({
    required List<String> coldStartTags,
    required RoamProfileData profile,
    required RoamSessionAffinityState session,
    required Map<String, int> batchTags,
    required int nowMs,
  }) {
    if (coldStartTags.isNotEmpty) return coldStartTags;

    const broadTags = {'流行', '华语', '榜单', '网络歌曲', '影视原声'};
    final scores = <String, double>{};
    profile.tagWeights.forEach((tag, entry) {
      final s = entry.score * TrackNormalizer.decayWeight(entry.updatedAt, nowMs, halfLifeDays: 30);
      if (s > 0.1) scores[tag] = (scores[tag] ?? 0) + s;
    });
    batchTags.forEach((tag, count) {
      scores[tag] = (scores[tag] ?? 0) + count * 0.8;
    });
    session.tagBoosts.forEach((tag, boost) {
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

  /// Build user-facing Chinese summary describing how the current Roam batch was seeded.
  static String buildSeedSummary({
    required RoamMode mode,
    MusicTrack? seedTrack,
    required List<WeightedSeed> anchors,
    required List<String> tags,
  }) {
    if (mode == RoamMode.seed && seedTrack != null) {
      return '基于《${seedTrack.name}》开启单曲漫游';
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
