import 'dart:convert';
import 'dart:math';

import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'roam_models.dart';
import 'roam_scorer.dart';

export 'roam_scorer.dart'
    show
        RoamDislikeRule,
        RoamWeightedEntry,
        RoamEventRecord,
        RoamProfileData,
        RoamSeedLibrarySnapshot;

/// SQLite persistence boundary for the Roam taste profile, library seed snapshot,
/// dislike rules, and atomic discovered-tag merging.
class RoamProfileStore {
  RoamProfileStore({
    required this.db,
    this.settingKey = 'roam_profile_v1',
  });

  final MobileDatabase db;
  final String settingKey;

  RoamProfileData loadProfile() {
    final raw = db.getSetting(settingKey);
    if (raw == null || raw.isEmpty) return const RoamProfileData();
    try {
      final decoded = jsonDecode(raw);
      if (decoded is Map) {
        return RoamProfileData.fromJson(Map<String, dynamic>.from(decoded));
      }
    } catch (_) {}
    return const RoamProfileData();
  }

  void saveProfile(RoamProfileData profile) {
    db.setSetting(settingKey, jsonEncode(profile.toJson()));
  }

  RoamSeedLibrarySnapshot loadSeedLibrarySnapshot() {
    return RoamSeedLibrarySnapshot(
      loveTracks: db.getPlaylistTracks('love'),
      customTracks: db.getAllCustomPlaylistTracks(limit: 300),
      recentTracks: db.getPlaylistTracks('last_played'),
      dislikeRules: db.getDislikeList(),
      profile: loadProfile(),
    );
  }

  void savePreferredColdTags(List<String> cleanedTags) {
    final profile = loadProfile();
    saveProfile(
      profile.copyWith(preferredColdTags: List<String>.from(cleanedTags)),
    );
  }

  void recordFeedback({
    required MusicTrack track,
    required String fingerprint,
    required String artist,
    required RoamFeedbackType event,
    required List<String> tags,
    required int nowMs,
  }) {
    // Playback resolution/network errors are transient and must not pollute
    // the persistent taste profile or trigger unnecessary SQLite writes.
    if (event == RoamFeedbackType.playError) return;

    if (event == RoamFeedbackType.dislike) {
      db.addDislike(fingerprint, name: track.name, singer: track.singer);
    }

    final profile = loadProfile();
    final nextEvents = List<RoamEventRecord>.from(profile.events)
      ..add(
        RoamEventRecord(
          ts: nowMs,
          fingerprint: fingerprint,
          artist: artist,
          event: event,
          tags: List<String>.from(tags),
        ),
      );
    final trimmedEvents = nextEvents.length > 500
        ? nextEvents.sublist(nextEvents.length - 500)
        : nextEvents;

    final nextArtists = Map<String, RoamWeightedEntry>.from(profile.artistAffinity);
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
          ? prev.score * RoamNormalize.decayWeight(prev.updatedAt, nowMs, halfLifeDays: 30)
          : 0.0;
      nextArtists[artist] = RoamWeightedEntry(
        score: (decayed + artistDelta).clamp(-8.0, 12.0),
        updatedAt: nowMs,
      );
    }

    final nextTags = Map<String, RoamWeightedEntry>.from(profile.tagWeights);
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
        final prev = nextTags[tag];
        final decayed = prev != null
            ? prev.score * RoamNormalize.decayWeight(prev.updatedAt, nowMs, halfLifeDays: 30)
            : 0.0;
        nextTags[tag] = RoamWeightedEntry(
          score: (decayed + tagDelta).clamp(-4.0, 10.0),
          updatedAt: nowMs,
        );
      }
    }

    final nextRecent = Map<String, int>.from(profile.recentPlayed);
    if (fingerprint.isNotEmpty) {
      nextRecent[fingerprint] = nowMs;
    }
    if (nextRecent.length > 400) {
      final entries = nextRecent.entries.toList()..sort((a, b) => b.value.compareTo(a.value));
      nextRecent
        ..clear()
        ..addEntries(entries.take(350));
    }

    saveProfile(
      profile.copyWith(
        events: trimmedEvents,
        tagWeights: nextTags,
        artistAffinity: nextArtists,
        recentPlayed: nextRecent,
      ),
    );
  }

  /// Re-reads the latest SQLite profile before merging newly discovered batch tags
  /// so concurrent `recordFeedback` writes during async network calls are preserved.
  void mergeDiscoveredTags(Map<String, int> discovered, int nowMs) {
    if (discovered.isEmpty) return;

    final profile = loadProfile();
    final nextTags = Map<String, RoamWeightedEntry>.from(profile.tagWeights);
    var changed = false;

    discovered.forEach((tag, count) {
      if (tag.isEmpty || count <= 0) return;
      final prev = nextTags[tag];
      final decayed = prev != null
          ? prev.score * RoamNormalize.decayWeight(prev.updatedAt, nowMs, halfLifeDays: 30)
          : 0.0;
      nextTags[tag] = RoamWeightedEntry(
        score: min(8.0, double.parse((decayed + min(1.0, count * 0.25)).toStringAsFixed(3))),
        updatedAt: nowMs,
      );
      changed = true;
    });

    if (!changed) return;
    saveProfile(profile.copyWith(tagWeights: nextTags));
  }

  RoamProfileSummary buildProfileSummary({int? nowMs}) {
    return RoamScorer.buildProfileSummary(
      loadSeedLibrarySnapshot(),
      nowMs: nowMs ?? DateTime.now().millisecondsSinceEpoch,
    );
  }
}
