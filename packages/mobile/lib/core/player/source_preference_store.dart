import 'dart:convert';
import 'dart:math' as math;

import '../cache/audio_cache_proxy.dart';
import '../catalog/catalog_engine.dart';
import '../download/download_models.dart';
import '../download/download_store.dart';
import '../models/music_models.dart';
import '../sources/lx_source_sandbox.dart';
import '../sources/source_racer.dart';
import '../sources/source_scorer.dart';
import '../storage/mobile_database.dart';
import 'cross_platform_track_matcher.dart';

const List<String> kCandidatePlatforms = ['wy', 'tx', 'kg', 'kw', 'mg'];

final RegExp _fingerprintPunctuationRe =
    RegExp(r"""[\s\-_·.,!?'’"`~&/\\()（）\[\]【】<>|，。！？：；、]+""");
final RegExp _singerSplitRe = RegExp(r'[、&;；/,，|]');

String _normalizeFingerprintToken(String input) {
  return input.toLowerCase().replaceAll(_fingerprintPunctuationRe, '').trim();
}

/// Computes a deterministic, platform-independent track fingerprint matching
/// `normalizeTrackFingerprint` in `packages/shared/app/modules/resources/candidateSources.ts`.
/// Preserves version markers (Live / Remix / DJ / Instrumental) while normalizing
/// punctuation, whitespace, case, and multi-artist ordering.
String normalizeTrackFingerprint({
  required String name,
  String singer = '',
}) {
  final title = _normalizeFingerprintToken(name);
  final trimmedSinger = singer.trim();
  final singers = trimmedSinger.isEmpty
      ? <String>[]
      : trimmedSinger
          .split(_singerSplitRe)
          .map(_normalizeFingerprintToken)
          .where((s) => s.isNotEmpty)
          .toSet()
          .toList()
    ..sort();
  return '$title::${singers.join('|')}';
}

enum TrackSourceCandidateStatus {
  cached,
  ready,
  previewBlocked,
  unavailable,
}

class TrackSourcePreference {
  const TrackSourcePreference({
    required this.fingerprint,
    required this.platform,
    required this.musicId,
    required this.name,
    required this.singer,
    this.albumName = '',
    this.interval,
    this.track,
    required this.updatedAt,
  });

  final String fingerprint;
  final String platform;
  final String musicId;
  final String name;
  final String singer;
  final String albumName;
  final String? interval;
  final MusicTrack? track;
  final int updatedAt;
}

class TrackSourceCandidate {
  const TrackSourceCandidate({
    required this.platform,
    required this.musicId,
    required this.name,
    required this.singer,
    required this.albumName,
    required this.interval,
    required this.durationSec,
    required this.qualitys,
    required this.bestQuality,
    required this.latencyMs,
    required this.healthScore,
    required this.isCurrent,
    required this.isPreferred,
    required this.status,
    required this.track,
  });

  final String platform;
  final String musicId;
  final String name;
  final String singer;
  final String albumName;
  final String? interval;
  final int durationSec;
  final List<String> qualitys;
  final String? bestQuality;
  final int? latencyMs;
  final double healthScore;
  final bool isCurrent;
  final bool isPreferred;
  final TrackSourceCandidateStatus status;
  final MusicTrack track;
}

class TrackSourceCandidatesResult {
  const TrackSourceCandidatesResult({
    required this.fingerprint,
    required this.candidates,
    required this.preference,
  });

  final String fingerprint;
  final List<TrackSourceCandidate> candidates;
  final TrackSourcePreference? preference;
}

/// 100% local SQLite-backed per-track source preference store (zero server dependency).
class SourcePreferenceStore {
  SourcePreferenceStore({required this.db}) {
    _ensureTable();
  }

  static const int maxEntries = 5000;
  final MobileDatabase db;

  void _ensureTable() {
    db.rawDb.execute('''
      CREATE TABLE IF NOT EXISTS track_source_preferences (
        fingerprint TEXT NOT NULL PRIMARY KEY,
        platform TEXT NOT NULL,
        music_id TEXT NOT NULL,
        name TEXT NOT NULL,
        singer TEXT NOT NULL,
        album_name TEXT NOT NULL DEFAULT '',
        interval TEXT,
        track_json TEXT,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_track_source_pref_updated
        ON track_source_preferences(updated_at DESC);
    ''');
  }

  TrackSourcePreference savePreference({
    required MusicTrack originalTrack,
    required MusicTrack candidate,
    int? nowMs,
  }) {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final fingerprint = normalizeTrackFingerprint(
      name: originalTrack.name,
      singer: originalTrack.singer,
    );
    final trackJson = jsonEncode(candidate.toJson());
    db.rawDb.execute(
      '''
      INSERT INTO track_source_preferences (
        fingerprint, platform, music_id, name, singer, album_name, interval, track_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(fingerprint) DO UPDATE SET
        platform = excluded.platform,
        music_id = excluded.music_id,
        name = excluded.name,
        singer = excluded.singer,
        album_name = excluded.album_name,
        interval = excluded.interval,
        track_json = excluded.track_json,
        updated_at = excluded.updated_at
      ''',
      [
        fingerprint,
        candidate.source,
        candidate.musicId,
        candidate.name,
        candidate.singer,
        candidate.albumName,
        candidate.interval,
        trackJson,
        now,
      ],
    );
    _evictOverflow();
    return TrackSourcePreference(
      fingerprint: fingerprint,
      platform: candidate.source,
      musicId: candidate.musicId,
      name: candidate.name,
      singer: candidate.singer,
      albumName: candidate.albumName,
      interval: candidate.interval,
      track: candidate,
      updatedAt: now,
    );
  }

  TrackSourcePreference? getPreference(MusicTrack track) {
    return getPreferenceByFingerprint(
      normalizeTrackFingerprint(name: track.name, singer: track.singer),
    );
  }

  TrackSourcePreference? getPreferenceByFingerprint(String fingerprint) {
    if (fingerprint.isEmpty) return null;
    final rows = db.rawDb.select(
      '''
      SELECT fingerprint, platform, music_id, name, singer, album_name, interval, track_json, updated_at
      FROM track_source_preferences
      WHERE fingerprint = ?
      LIMIT 1
      ''',
      [fingerprint],
    );
    if (rows.isEmpty) return null;
    return _rowToPreference(rows.first);
  }

  bool clearPreference(MusicTrack track) {
    return clearPreferenceByFingerprint(
      normalizeTrackFingerprint(name: track.name, singer: track.singer),
    );
  }

  bool clearPreferenceByFingerprint(String fingerprint) {
    if (fingerprint.isEmpty) return false;
    final existed = getPreferenceByFingerprint(fingerprint) != null;
    if (!existed) return false;
    db.rawDb.execute(
      'DELETE FROM track_source_preferences WHERE fingerprint = ?',
      [fingerprint],
    );
    return true;
  }

  List<TrackSourcePreference> listAllPreferences() {
    final rows = db.rawDb.select(
      '''
      SELECT fingerprint, platform, music_id, name, singer, album_name, interval, track_json, updated_at
      FROM track_source_preferences
      ORDER BY updated_at DESC
      ''',
    );
    return rows.map(_rowToPreference).toList();
  }

  void _evictOverflow() {
    final countRows = db.rawDb.select('SELECT COUNT(*) AS c FROM track_source_preferences');
    final count = (countRows.first['c'] as int?) ?? 0;
    if (count <= maxEntries) return;
    final excess = count - maxEntries;
    db.rawDb.execute(
      '''
      DELETE FROM track_source_preferences
      WHERE fingerprint IN (
        SELECT fingerprint FROM track_source_preferences
        ORDER BY updated_at ASC
        LIMIT ?
      )
      ''',
      [excess],
    );
  }

  TrackSourcePreference _rowToPreference(Map<String, Object?> row) {
    final platform = row['platform']?.toString() ?? 'wy';
    final rawTrackJson = row['track_json']?.toString();
    MusicTrack? track;
    if (rawTrackJson != null && rawTrackJson.isNotEmpty) {
      try {
        final decoded = jsonDecode(rawTrackJson);
        if (decoded is Map) {
          track = MusicTrack.fromCatalogJson(
            Map<String, dynamic>.from(decoded),
            platform,
          );
        }
      } catch (_) {
        track = null;
      }
    }
    return TrackSourcePreference(
      fingerprint: row['fingerprint']?.toString() ?? '',
      platform: platform,
      musicId: row['music_id']?.toString() ?? '',
      name: row['name']?.toString() ?? '',
      singer: row['singer']?.toString() ?? '',
      albumName: row['album_name']?.toString() ?? '',
      interval: row['interval']?.toString(),
      track: track,
      updatedAt: (row['updated_at'] as int?) ?? 0,
    );
  }
}

/// Discovers, scores, and classifies candidate versions across platforms locally.
class SourceCandidateDiscovery {
  const SourceCandidateDiscovery._();

  static int _qualityRank(String? q) => q == null ? -1 : kQualityOrder.indexOf(q);

  static int _statusSortRank(TrackSourceCandidateStatus status) {
    return switch (status) {
      TrackSourceCandidateStatus.cached => 0,
      TrackSourceCandidateStatus.ready => 1,
      TrackSourceCandidateStatus.previewBlocked => 2,
      TrackSourceCandidateStatus.unavailable => 3,
    };
  }

  static int? _medianInt(List<int> values) {
    final clean = values.where((v) => v >= 0).toList()..sort();
    if (clean.isEmpty) return null;
    final mid = clean.length ~/ 2;
    if (clean.length.isOdd) return clean[mid];
    return ((clean[mid - 1] + clean[mid]) / 2).round();
  }

  static List<String> mergeQualities(
    MusicTrack track,
    Set<String> poolQualities,
  ) {
    final trackQuals = track.qualitys.keys.where(kQualityOrder.contains).toList();
    List<String> merged;
    if (trackQuals.isNotEmpty && poolQualities.isNotEmpty) {
      final inter = trackQuals.where(poolQualities.contains).toList();
      merged = inter.isNotEmpty ? inter : trackQuals;
    } else if (trackQuals.isNotEmpty) {
      merged = trackQuals;
    } else if (poolQualities.isNotEmpty) {
      merged = poolQualities.toList();
    } else {
      merged = const <String>[];
    }
    final deduped = merged.toSet().toList()
      ..sort((a, b) => _qualityRank(b).compareTo(_qualityRank(a)));
    return deduped;
  }

  static TrackSourceCandidate buildCandidate({
    required MusicTrack track,
    required MusicTrack currentTrack,
    required TrackSourcePreference? preference,
    required List<String> eligibleSourceIds,
    required Set<String> poolQualities,
    required SourceScorer scorer,
    required bool isCached,
    bool previewBlocked = false,
    int? nowMs,
  }) {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final qualities = mergeQualities(track, poolQualities);
    final bestQuality = qualities.isNotEmpty ? qualities.first : null;

    final latencies = <int>[];
    var bestScore = 0.0;
    final qualsToInspect = qualities.isNotEmpty ? qualities : const ['320k', '128k'];
    for (final srcId in eligibleSourceIds) {
      for (final q in qualsToInspect) {
        final stats = scorer.getStats(srcId, track.source, q);
        final score = scorer.scoreStats(stats, nowMs: now);
        if (score > bestScore) bestScore = score;
        if (stats != null) {
          if (stats.latencySamplesMs.isNotEmpty) {
            final med = _medianInt(stats.latencySamplesMs);
            if (med != null) latencies.add(med);
          } else if (stats.latencySamples > 0) {
            latencies.add(stats.avgLatencyMs.round());
          }
        }
      }
    }

    final TrackSourceCandidateStatus status;
    if (isCached) {
      status = TrackSourceCandidateStatus.cached;
    } else if (eligibleSourceIds.isEmpty) {
      status = TrackSourceCandidateStatus.unavailable;
    } else if (previewBlocked) {
      status = TrackSourceCandidateStatus.previewBlocked;
    } else {
      status = TrackSourceCandidateStatus.ready;
    }

    final isCurrent =
        track.source == currentTrack.source && track.musicId == currentTrack.musicId;
    final isPreferred = preference != null &&
        preference.platform == track.source &&
        (preference.musicId == track.musicId || preference.musicId.isEmpty);

    return TrackSourceCandidate(
      platform: track.source,
      musicId: track.musicId,
      name: track.name,
      singer: track.singer,
      albumName: track.albumName,
      interval: track.interval,
      durationSec: AudioStreamValidator.parseIntervalSeconds(track.interval),
      qualitys: qualities,
      bestQuality: bestQuality,
      latencyMs: _medianInt(latencies),
      healthScore: eligibleSourceIds.isEmpty
          ? 0.0
          : double.parse(math.min(1.0, math.max(0.0, bestScore)).toStringAsFixed(3)),
      isCurrent: isCurrent,
      isPreferred: isPreferred,
      status: status,
      track: track,
    );
  }

  static List<TrackSourceCandidate> sortCandidates(
    List<TrackSourceCandidate> items,
  ) {
    final sorted = List<TrackSourceCandidate>.from(items);
    sorted.sort((a, b) {
      if (a.isCurrent != b.isCurrent) return a.isCurrent ? -1 : 1;
      if (a.isPreferred != b.isPreferred) return a.isPreferred ? -1 : 1;
      final statusCmp =
          _statusSortRank(a.status).compareTo(_statusSortRank(b.status));
      if (statusCmp != 0) return statusCmp;
      final scoreCmp = b.healthScore.compareTo(a.healthScore);
      if (scoreCmp != 0) return scoreCmp;
      final qCmp = _qualityRank(b.bestQuality).compareTo(_qualityRank(a.bestQuality));
      if (qCmp != 0) return qCmp;
      final latA = a.latencyMs ?? 1 << 30;
      final latB = b.latencyMs ?? 1 << 30;
      if (latA != latB) return latA.compareTo(latB);
      return kCandidatePlatforms
          .indexOf(a.platform)
          .compareTo(kCandidatePlatforms.indexOf(b.platform));
    });
    return sorted;
  }

  static bool _isTrackCached({
    required MusicTrack track,
    required AudioCacheProxy cacheProxy,
    DownloadStore? downloadStore,
  }) {
    final downloaded = downloadStore?.getDownloadedTrack(buildTrackKey(track));
    if (downloaded != null) {
      try {
        final file = downloadStore!.audioFileFor(downloaded.audioFileKey);
        if (file.existsSync() && file.lengthSync() > 0) return true;
      } catch (_) {}
    }
    for (final q in kQualityOrder) {
      final key = AudioCacheProxy.cacheKey(track.id, q);
      if (cacheProxy.getCompleteFile(key) != null) return true;
    }
    return false;
  }

  static Future<TrackSourceCandidatesResult> discover({
    required MusicTrack currentTrack,
    required CatalogEngine catalog,
    required LxSourcePool sourcePool,
    required SourceScorer scorer,
    required AudioCacheProxy cacheProxy,
    required SourcePreferenceStore preferenceStore,
    DownloadStore? downloadStore,
    Duration perPlatformTimeout = const Duration(milliseconds: 2800),
  }) async {
    final fingerprint = normalizeTrackFingerprint(
      name: currentTrack.name,
      singer: currentTrack.singer,
    );
    final preference = preferenceStore.getPreferenceByFingerprint(fingerprint);

    final altPlatforms = kCandidatePlatforms
        .where((p) => p != currentTrack.source)
        .toList();
    final primarySinger = currentTrack.singer.split(_singerSplitRe).first.trim();
    final cleanQuery =
        '${CrossPlatformTrackMatcher.stripBracketTags(currentTrack.name)} $primarySinger'
            .trim();

    final discoveredByPlatform = <String, MusicTrack>{};
    if (cleanQuery.isNotEmpty) {
      await Future.wait(
        altPlatforms.map((plat) async {
          try {
            final results = await catalog
                .searchMusic(source: plat, query: cleanQuery, limit: 8)
                .timeout(perPlatformTimeout);
            final matched = results.where(
              (cand) => CrossPlatformTrackMatcher.isSameSongCandidate(
                currentTrack,
                cand,
              ),
            );
            if (matched.isNotEmpty) {
              discoveredByPlatform[plat] = matched.first;
            }
          } catch (_) {
            // Best-effort offline/slow-platform tolerance.
          }
        }),
      );
    }

    // Retain locally saved offline preference even when live search is unavailable.
    if (preference?.track != null &&
        preference!.platform != currentTrack.source &&
        !discoveredByPlatform.containsKey(preference.platform)) {
      discoveredByPlatform[preference.platform] = preference.track!;
    }

    final tracks = <MusicTrack>[currentTrack, ...discoveredByPlatform.values];
    final built = tracks.map((track) {
      final eligibleSources = sourcePool.eligibleSourcesFor(track.source, '128k');
      final poolQuals = sourcePool.supportedQualitiesFor(track.source);
      final cached = _isTrackCached(
        track: track,
        cacheProxy: cacheProxy,
        downloadStore: downloadStore,
      );
      return buildCandidate(
        track: track,
        currentTrack: currentTrack,
        preference: preference,
        eligibleSourceIds: eligibleSources,
        poolQualities: poolQuals,
        scorer: scorer,
        isCached: cached,
      );
    }).toList();

    return TrackSourceCandidatesResult(
      fingerprint: fingerprint,
      candidates: sortCandidates(built),
      preference: preference,
    );
  }
}
