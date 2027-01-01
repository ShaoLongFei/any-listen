import 'dart:convert';
import 'dart:math';

import '../contracts/track_normalizer.dart';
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
///
/// Backed by normalized v1 tables (`roam_events`, `roam_weights`, `roam_recent`)
/// so every feedback or tag-discovery update performs O(1) incremental row
/// upserts instead of rewriting a giant JSON blob in `app_kv`.
class RoamProfileStore {
  RoamProfileStore({required this.db});

  final MobileDatabase db;

  static String _feedbackTypeToWire(RoamFeedbackType type) {
    return switch (type) {
      RoamFeedbackType.complete => 'complete',
      RoamFeedbackType.skipEarly => 'skip_early',
      RoamFeedbackType.skipMid => 'skip_mid',
      RoamFeedbackType.like => 'like',
      RoamFeedbackType.dislike => 'dislike',
      RoamFeedbackType.playError => 'play_error',
    };
  }

  static RoamFeedbackType? _wireToFeedbackType(String? wire) {
    return switch (wire) {
      'complete' => RoamFeedbackType.complete,
      'skip_early' || 'skipEarly' => RoamFeedbackType.skipEarly,
      'skip_mid' || 'skipMid' => RoamFeedbackType.skipMid,
      'like' => RoamFeedbackType.like,
      'dislike' => RoamFeedbackType.dislike,
      'play_error' || 'playError' => RoamFeedbackType.playError,
      _ => null,
    };
  }

  RoamProfileData loadProfile() {
    final eventRows = db.getRoamEventRows(limit: 500);
    final events = <RoamEventRecord>[];
    for (final row in eventRows) {
      final ev = _wireToFeedbackType(row['event_type']?.toString());
      if (ev == null) continue;
      List<String> tags = const <String>[];
      final rawTags = row['tags_json']?.toString();
      if (rawTags != null && rawTags.isNotEmpty) {
        try {
          final decoded = jsonDecode(rawTags);
          if (decoded is List) {
            tags = decoded.map((e) => e.toString()).toList();
          }
        } catch (_) {}
      }
      events.add(
        RoamEventRecord(
          ts: (row['created_at'] as num?)?.toInt() ?? 0,
          fingerprint: row['fingerprint']?.toString() ?? '',
          artist: row['artist']?.toString() ?? '',
          event: ev,
          tags: tags,
        ),
      );
    }

    final rawTagWeights = db.getRoamWeightsByKind('tag');
    final tagWeights = <String, RoamWeightedEntry>{
      for (final e in rawTagWeights.entries)
        e.key: RoamWeightedEntry(score: e.value.score, updatedAt: e.value.updatedAt),
    };

    final rawArtistWeights = db.getRoamWeightsByKind('artist');
    final artistAffinity = <String, RoamWeightedEntry>{
      for (final e in rawArtistWeights.entries)
        e.key: RoamWeightedEntry(score: e.value.score, updatedAt: e.value.updatedAt),
    };

    final recentPlayed = db.getRoamRecentMap();
    final preferredColdTags = db.getRoamColdTags();

    return RoamProfileData(
      events: events,
      tagWeights: tagWeights,
      artistAffinity: artistAffinity,
      recentPlayed: recentPlayed,
      preferredColdTags: preferredColdTags,
    );
  }

  void saveProfile(RoamProfileData profile) {
    final now = DateTime.now().millisecondsSinceEpoch;
    db.clearRoamProfileTables();
    for (final ev in profile.events) {
      db.insertRoamEvent(
        fingerprint: ev.fingerprint,
        trackKey: ev.fingerprint,
        artist: ev.artist,
        eventType: _feedbackTypeToWire(ev.event),
        tags: ev.tags,
        createdAt: ev.ts,
        maxEvents: 500,
      );
    }
    profile.tagWeights.forEach((tag, entry) {
      if (tag.isEmpty) return;
      db.upsertRoamWeight(
        kind: 'tag',
        itemKey: tag,
        score: entry.score,
        updatedAt: entry.updatedAt,
      );
    });
    profile.artistAffinity.forEach((artist, entry) {
      if (artist.isEmpty) return;
      db.upsertRoamWeight(
        kind: 'artist',
        itemKey: artist,
        score: entry.score,
        updatedAt: entry.updatedAt,
      );
    });
    profile.recentPlayed.forEach((fp, ts) {
      if (fp.isEmpty) return;
      db.upsertRoamRecent(fp, ts);
    });
    db.replaceRoamColdTags(profile.preferredColdTags, now);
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
    db.replaceRoamColdTags(
      cleanedTags,
      DateTime.now().millisecondsSinceEpoch,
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

    db.insertRoamEvent(
      fingerprint: fingerprint,
      trackKey: track.trackKey,
      artist: artist,
      eventType: _feedbackTypeToWire(event),
      tags: tags,
      createdAt: nowMs,
      maxEvents: 500,
    );

    final artistDelta = switch (event) {
      RoamFeedbackType.like => 2.2,
      RoamFeedbackType.complete => 0.9,
      RoamFeedbackType.skipMid => -0.25,
      RoamFeedbackType.skipEarly => -1.2,
      RoamFeedbackType.dislike => -3.5,
      RoamFeedbackType.playError => 0.0,
    };
    if (artist.isNotEmpty && artistDelta != 0) {
      final prev = db.getRoamWeight('artist', artist);
      final decayed = prev != null
          ? prev.score *
              TrackNormalizer.decayWeight(prev.updatedAt, nowMs, halfLifeDays: 30)
          : 0.0;
      db.upsertRoamWeight(
        kind: 'artist',
        itemKey: artist,
        score: (decayed + artistDelta).clamp(-8.0, 12.0),
        updatedAt: nowMs,
      );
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
        final prev = db.getRoamWeight('tag', tag);
        final decayed = prev != null
            ? prev.score *
                TrackNormalizer.decayWeight(prev.updatedAt, nowMs, halfLifeDays: 30)
            : 0.0;
        db.upsertRoamWeight(
          kind: 'tag',
          itemKey: tag,
          score: (decayed + tagDelta).clamp(-4.0, 10.0),
          updatedAt: nowMs,
        );
      }
    }

    if (fingerprint.isNotEmpty) {
      db.upsertRoamRecent(fingerprint, nowMs);
    }
  }

  /// Incrementally merges newly discovered batch tags directly into `roam_weights`
  /// so concurrent `recordFeedback` writes during async network calls are preserved.
  void mergeDiscoveredTags(Map<String, int> discovered, int nowMs) {
    if (discovered.isEmpty) return;

    discovered.forEach((tag, count) {
      if (tag.isEmpty || count <= 0) return;
      final prev = db.getRoamWeight('tag', tag);
      final decayed = prev != null
          ? prev.score *
              TrackNormalizer.decayWeight(prev.updatedAt, nowMs, halfLifeDays: 30)
          : 0.0;
      db.upsertRoamWeight(
        kind: 'tag',
        itemKey: tag,
        score: min(
          8.0,
          double.parse((decayed + min(1.0, count * 0.25)).toStringAsFixed(3)),
        ),
        updatedAt: nowMs,
      );
    });
  }

  RoamProfileSummary buildProfileSummary({int? nowMs}) {
    return RoamScorer.buildProfileSummary(
      loadSeedLibrarySnapshot(),
      nowMs: nowMs ?? DateTime.now().millisecondsSinceEpoch,
    );
  }
}
