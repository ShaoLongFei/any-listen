import 'dart:math';

import 'package:flutter/foundation.dart' show visibleForTesting;

import '../contracts/track_normalizer.dart';
import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'roam_candidate_fetcher.dart';
import 'roam_models.dart';
import 'roam_profile_store.dart';
import 'roam_scorer.dart';
import 'wy_graph_client.dart';

export 'roam_scorer.dart' show kRoamRouteQuotas, WeightedSeed, CooccurIdEntry, ScoredCandidate;

const int _kBatchSize = 14;
const int _kMaxSessions = 8;
const int _kMaxBatchMapEntries = 200;
const int _kKeepBatchMapEntries = 150;

class _RoamSession {
  _RoamSession({required this.id, required this.mode, this.seedTrack, this.coldStartTags = const []});

  final String id;
  final RoamMode mode;
  final MusicTrack? seedTrack;
  final List<String> coldStartTags;
  final RoamSessionAffinityState affinity = RoamSessionAffinityState();
  final Map<String, String> lastBatchPlaylistIds = <String, String>{};
  final Map<String, List<String>> lastBatchTags = <String, List<String>>{};
}

/// Standalone local-first Roam recommendation facade coordinating
/// [RoamProfileStore], [RoamCandidateFetcher], and [RoamScorer].
class RoamEngine {
  RoamEngine({
    required this.db,
    required this.graphClient,
    Random? rng,
    RoamProfileStore? profileStore,
    RoamCandidateFetcher? candidateFetcher,
    int Function()? nowMs,
  })  : _rng = rng ?? Random(),
        _profileStore = profileStore ?? RoamProfileStore(db: db),
        _candidateFetcher = candidateFetcher ?? RoamCandidateFetcher(graphClient: graphClient),
        _nowMs = nowMs ?? (() => DateTime.now().millisecondsSinceEpoch);

  final MobileDatabase db;
  final WyGraphClient graphClient;
  final Random _rng;
  final RoamProfileStore _profileStore;
  final RoamCandidateFetcher _candidateFetcher;
  final int Function() _nowMs;
  final Map<String, _RoamSession> _sessions = {};

  /// Co-occurrence ranking across independent playlists (Item-CF without a training server).
  static List<CooccurIdEntry> rankCooccurringTrackIds(
    List<({String id, List<String> trackIds, List<String> tags, double weight})> playlists,
    Set<String> excludeWySongIds, {
    int maxResults = 36,
  }) =>
      RoamScorer.rankCooccurringTrackIds(playlists, excludeWySongIds, maxResults: maxResults);

  /// Summarize local user taste profile for UI cold-start / subtitle display.
  RoamProfileSummary getProfileSummary() => _profileStore.buildProfileSummary(nowMs: _nowMs());

  /// Start a new Roam session and return the initial batch of tracks.
  Future<RoamBatchResponse> start({
    RoamMode mode = RoamMode.defaultMode,
    MusicTrack? seedTrack,
    List<String> coldStartTags = const [],
  }) async {
    final effectiveMode = seedTrack != null ? RoamMode.seed : mode;
    final cleanedTags = coldStartTags.where((t) => t.trim().isNotEmpty).take(4).toList();
    if (cleanedTags.isNotEmpty) {
      _profileStore.savePreferredColdTags(cleanedTags);
    }

    final session = _registerSession(
      _RoamSession(id: _nextSessionId(), mode: effectiveMode, seedTrack: seedTrack, coldStartTags: cleanedTags),
    );
    if (seedTrack != null) {
      session.affinity.sessionPlayedFingerprints
          .add(TrackNormalizer.trackFingerprint(seedTrack.name, seedTrack.singer));
    }
    return _generateBatch(session, batchSize: _kBatchSize);
  }

  /// Generate the next batch of tracks for an active Roam session,
  /// recovering unknown sessions while preserving caller parameters.
  Future<RoamBatchResponse> nextBatch({
    required String sessionId,
    List<String> excludeFingerprints = const [],
    int batchSize = _kBatchSize,
  }) async {
    final sid = sessionId.trim();
    final session = _sessions[sid] ??
        _registerSession(
          _RoamSession(id: sid.isNotEmpty ? sid : _nextSessionId(), mode: RoamMode.defaultMode),
        );
    session.affinity.sessionPlayedFingerprints.addAll(excludeFingerprints.where((fp) => fp.isNotEmpty));
    _trimSessionMemory(session);
    return _generateBatch(session, batchSize: batchSize);
  }

  /// Record user listening / like / dislike feedback and return whether to pivot upcoming tracks.
  RoamFeedbackResponse feedback({
    required String sessionId,
    required MusicTrack track,
    required RoamFeedbackType event,
    List<String>? tags,
  }) {
    final now = _nowMs();
    final fp = TrackNormalizer.trackFingerprint(track.name, track.singer);
    final artist = TrackNormalizer.primaryArtist(track.singer);
    final session = _sessions[sessionId];
    final effectiveTags =
        (tags != null && tags.isNotEmpty) ? tags : (session?.lastBatchTags[fp] ?? const <String>[]);

    _profileStore.recordFeedback(
      track: track,
      fingerprint: fp,
      artist: artist,
      event: event,
      tags: effectiveTags,
      nowMs: now,
    );
    if (session == null) {
      return const RoamFeedbackResponse(shouldRefreshUpcoming: false, consecutiveEarlySkips: 0);
    }

    final response = session.affinity.applyFeedback(
      fingerprint: fp,
      artist: artist,
      event: event,
      tags: effectiveTags,
      sourcePlaylistId: session.lastBatchPlaylistIds[fp],
    );
    _trimSessionMemory(session);
    return response;
  }

  Future<RoamBatchResponse> _generateBatch(_RoamSession session, {required int batchSize}) async {
    final now = _nowMs();
    final snapshot = _profileStore.loadSeedLibrarySnapshot();
    final profile = snapshot.profile;
    final weightedSeeds = RoamScorer.buildWeightedSeeds(
      loveTracks: snapshot.loveTracks,
      customTracks: snapshot.customTracks,
      recentTracks: snapshot.recentTracks,
      profile: profile,
      dislikeRules: snapshot.dislikeRules,
      nowMs: now,
    );
    final libraryFingerprints = {for (final s in weightedSeeds) s.fingerprint};
    final recentPlayedMap = Map<String, int>.from(profile.recentPlayed);

    final seedTrack = session.seedTrack;
    final anchorSeeds = session.mode == RoamMode.seed && seedTrack != null
        ? [
            WeightedSeed(
              track: seedTrack,
              fingerprint: TrackNormalizer.trackFingerprint(seedTrack.name, seedTrack.singer),
              artist: TrackNormalizer.primaryArtist(seedTrack.singer),
              weight: 10.0,
            ),
          ]
        : RoamScorer.pickAnchorSeeds(weightedSeeds, session.affinity, count: 3, rng: _rng);

    final fetchResult = await _candidateFetcher.fetchCandidates(
      mode: session.mode,
      anchorSeeds: anchorSeeds,
      weightedSeeds: weightedSeeds,
      libraryFingerprints: libraryFingerprints,
      recentPlayedMap: recentPlayedMap,
      profile: profile,
      session: session.affinity,
      coldStartTags: session.coldStartTags,
      batchSize: batchSize,
      nowMs: now,
    );

    final picked = RoamScorer.selectRoamBatch(
      mode: session.mode,
      candidates: fetchResult.candidates,
      batchSize: batchSize,
      dislikeRules: snapshot.dislikeRules,
      libraryFingerprints: libraryFingerprints,
      recentPlayedMap: recentPlayedMap,
      profile: profile,
      session: session.affinity,
      seedNames: anchorSeeds.map((a) => a.track.name).toList(),
      nowMs: now,
      rng: _rng,
    );

    for (final item in picked) {
      final fp = TrackNormalizer.trackFingerprint(item.track.name, item.track.singer);
      final artist = TrackNormalizer.primaryArtist(item.track.singer);
      session.affinity.sessionPlayedFingerprints.add(fp);
      if (artist.isNotEmpty) session.affinity.recentArtists.add(artist);
      final sourcePlId = item.reason.sourcePlaylistId;
      if (sourcePlId != null && sourcePlId.isNotEmpty) {
        session.affinity.recentPlaylists.add(sourcePlId);
        session.lastBatchPlaylistIds[fp] = sourcePlId;
      }
      if (item.reason.tags.isNotEmpty) {
        session.lastBatchTags[fp] = item.reason.tags;
      }
    }
    _trimSessionMemory(session);

    if (fetchResult.learnedTags.isNotEmpty && weightedSeeds.length >= 3) {
      _profileStore.mergeDiscoveredTags(fetchResult.learnedTags, now);
    }

    return RoamBatchResponse(
      sessionId: session.id,
      mode: session.mode,
      tracks: picked,
      seedSummary: RoamScorer.buildSeedSummary(
        mode: session.mode,
        seedTrack: session.seedTrack,
        anchors: anchorSeeds,
        tags: fetchResult.tagTargets,
      ),
      degraded: fetchResult.degraded,
    );
  }

  String _nextSessionId() =>
      '${_nowMs().toRadixString(36)}${_rng.nextInt(0xFFFFFF).toRadixString(36).padLeft(4, '0')}';

  _RoamSession _registerSession(_RoamSession session) {
    _sessions[session.id] = session;
    while (_sessions.length > _kMaxSessions) {
      _sessions.remove(_sessions.keys.first);
    }
    return session;
  }

  void _trimSessionMemory(_RoamSession session) {
    session.affinity.trimMemory();
    _trimMap(session.lastBatchPlaylistIds, _kMaxBatchMapEntries, _kKeepBatchMapEntries);
    _trimMap(session.lastBatchTags, _kMaxBatchMapEntries, _kKeepBatchMapEntries);
  }

  void _trimMap<V>(Map<String, V> map, int maxEntries, int keepEntries) {
    if (map.length <= maxEntries) return;
    for (final key in map.keys.take(map.length - keepEntries).toList()) {
      map.remove(key);
    }
  }

  @visibleForTesting
  ({int playlistIds, int tags})? debugSessionBatchMapCounts(String sessionId) {
    final session = _sessions[sessionId];
    return session == null
        ? null
        : (playlistIds: session.lastBatchPlaylistIds.length, tags: session.lastBatchTags.length);
  }
}
