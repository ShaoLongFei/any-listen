import 'dart:math';

import '../contracts/track_normalizer.dart';
import '../models/music_models.dart';
import 'roam_models.dart';
import 'roam_scorer.dart';
import 'wy_graph_client.dart';

class RoamCandidateFetchResult {
  const RoamCandidateFetchResult({
    required this.candidates,
    required this.learnedTags,
    required this.tagTargets,
    required this.degraded,
  });

  final List<ScoredCandidate> candidates;
  final Map<String, int> learnedTags;
  final List<String> tagTargets;
  final bool degraded;
}

/// Multi-route candidate fetcher for Roam batches:
/// - Route A/B: NetEase graph co-occurrence playlists, similar songs, and artist top songs
/// - Route C: Familiar library rediscovery
/// - Route D: Multi-platform tag exploration / cold start
/// - Route E: Hot-chart fallback when candidate pool is critically thin
class RoamCandidateFetcher {
  RoamCandidateFetcher({required this.graphClient});

  final WyGraphClient graphClient;

  Future<RoamCandidateFetchResult> fetchCandidates({
    required RoamMode mode,
    required List<WeightedSeed> anchorSeeds,
    required List<WeightedSeed> weightedSeeds,
    required Set<String> libraryFingerprints,
    required Map<String, int> recentPlayedMap,
    required RoamProfileData profile,
    required RoamSessionAffinityState session,
    required List<String> coldStartTags,
    required int batchSize,
    required int nowMs,
  }) async {
    final candidates = <ScoredCandidate>[];
    final learnedTags = <String, int>{};
    var degraded = false;

    // Route A/B: NetEase Graph (co-occurrence playlists + simiSong + artistTopSongs)
    if (anchorSeeds.isNotEmpty) {
      degraded = await _fetchGraphRoutes(
        mode: mode,
        anchorSeeds: anchorSeeds,
        libraryFingerprints: libraryFingerprints,
        candidates: candidates,
        learnedTags: learnedTags,
      );
    }

    // Route C: Familiar Rediscovery
    if (mode != RoamMode.explore && mode != RoamMode.seed && weightedSeeds.isNotEmpty) {
      _collectFamiliarCandidates(
        weightedSeeds: weightedSeeds,
        recentPlayedMap: recentPlayedMap,
        session: session,
        nowMs: nowMs,
        candidates: candidates,
      );
    }

    // Route D: Multi-platform Tag Exploration / Cold Start
    final candidateTags = RoamScorer.resolveExplorationTags(
      coldStartTags: coldStartTags,
      profile: profile,
      session: session,
      batchTags: learnedTags,
      nowMs: nowMs,
    );
    final tagTargets = candidateTags.take(candidates.length < batchSize ? 3 : 2).toList();
    if (tagTargets.isNotEmpty) {
      await _fetchTagDiscoveryRoute(
        mode: mode,
        weightedSeeds: weightedSeeds,
        tagTargets: tagTargets,
        candidates: candidates,
      );
    }

    // Route E: Hot-chart fallback if network graph & tag discovery returned too few candidates
    if (candidates.length < 4) {
      degraded = true;
      await _fetchHotChartFallback(candidates);
    }

    return RoamCandidateFetchResult(
      candidates: candidates,
      learnedTags: learnedTags,
      tagTargets: tagTargets,
      degraded: degraded,
    );
  }

  Future<bool> _fetchGraphRoutes({
    required RoamMode mode,
    required List<WeightedSeed> anchorSeeds,
    required Set<String> libraryFingerprints,
    required List<ScoredCandidate> candidates,
    required Map<String, int> learnedTags,
  }) async {
    var degraded = false;

    final resolved = await Future.wait(
      anchorSeeds.map((seed) async {
        final r = await graphClient.resolveWySong(seed.track);
        return r == null ? null : (seed: seed, wySongId: r.wySongId, wyArtistId: r.wyArtistId);
      }),
    );
    final resolvedAnchors =
        resolved.whereType<({WeightedSeed seed, String wySongId, String? wyArtistId})>().toList();

    if (resolvedAnchors.isEmpty) return true;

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
          learnedTags[tag] = (learnedTags[tag] ?? 0) + 1;
        }
      }

      if (validPlaylists.isNotEmpty) {
        final rankedIds = RoamScorer.rankCooccurringTrackIds(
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
              fingerprint: TrackNormalizer.trackFingerprint(track.name, track.singer),
              artist: TrackNormalizer.primaryArtist(track.singer),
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
            fingerprint: TrackNormalizer.trackFingerprint(track.name, track.singer),
            artist: TrackNormalizer.primaryArtist(track.singer),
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
    final artistTargets = resolvedAnchors
        .where((a) => a.wyArtistId != null && a.wyArtistId!.isNotEmpty)
        .take(2)
        .toList();
    if (artistTargets.isNotEmpty) {
      final artistLists = await Future.wait(
        artistTargets.map((a) => graphClient.getArtistTopSongs(a.wyArtistId!)),
      );
      for (var i = 0; i < artistLists.length; i++) {
        final artistDisplay =
            TrackNormalizer.splitArtists(artistTargets[i].seed.track.singer).firstOrNull ?? '常听歌手';
        for (final track in artistLists[i].take(25)) {
          final fp = TrackNormalizer.trackFingerprint(track.name, track.singer);
          if (libraryFingerprints.contains(fp) && mode == RoamMode.explore) continue;
          candidates.add(
            ScoredCandidate(
              track: track,
              fingerprint: fp,
              artist: TrackNormalizer.primaryArtist(track.singer),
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

    return degraded;
  }

  void _collectFamiliarCandidates({
    required List<WeightedSeed> weightedSeeds,
    required Map<String, int> recentPlayedMap,
    required RoamSessionAffinityState session,
    required int nowMs,
    required List<ScoredCandidate> candidates,
  }) {
    final familiarPool = weightedSeeds
        .where((s) => !session.sessionPlayedFingerprints.contains(s.fingerprint))
        .take(40);
    for (final seed in familiarPool) {
      final recentTs = recentPlayedMap[seed.fingerprint] ?? 0;
      final daysSince = recentTs > 0 ? (nowMs - recentTs) / (24 * 60 * 60 * 1000) : 999.0;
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

  Future<void> _fetchTagDiscoveryRoute({
    required RoamMode mode,
    required List<WeightedSeed> weightedSeeds,
    required List<String> tagTargets,
    required List<ScoredCandidate> candidates,
  }) async {
    final tagResults = await Future.wait(
      tagTargets.map((tag) => graphClient.getTagDiscoveryTracks(tag)),
    );
    final isCold = weightedSeeds.length < 3 && mode != RoamMode.seed;
    for (var i = 0; i < tagResults.length; i++) {
      final tag = tagTargets[i];
      final res = tagResults[i];
      for (final track in res.tracks) {
        candidates.add(
          ScoredCandidate(
            track: track,
            fingerprint: TrackNormalizer.trackFingerprint(track.name, track.singer),
            artist: TrackNormalizer.primaryArtist(track.singer),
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

  Future<void> _fetchHotChartFallback(List<ScoredCandidate> candidates) async {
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
            fingerprint: TrackNormalizer.trackFingerprint(track.name, track.singer),
            artist: TrackNormalizer.primaryArtist(track.singer),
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
}
