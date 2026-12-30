import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/core/player/playback_queue_controller.dart';
import 'package:any_listen_mobile/core/player/source_preference_store.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';
import 'package:flutter_test/flutter_test.dart';

MusicTrack _track(
  String source,
  String musicId, {
  String name = '晴天',
  String singer = '周杰伦',
  String albumName = '叶惠美',
  String? interval = '04:29',
  Map<String, Map<String, dynamic>> qualitys = const {
    '128k': {'sizeStr': '4MB'},
    '320k': {'sizeStr': '10MB'},
  },
}) {
  return MusicTrack(
    id: '${source}_$musicId',
    name: name,
    singer: singer,
    source: source,
    musicId: musicId,
    albumName: albumName,
    interval: interval,
    qualitys: qualitys,
  );
}

void main() {
  group('normalizeTrackFingerprint', () {
    test('normalizes punctuation, case, whitespace, and multi-artist order', () {
      final fpA = normalizeTrackFingerprint(
        name: '珊瑚海',
        singer: '周杰伦 / 梁心颐',
      );
      final fpB = normalizeTrackFingerprint(
        name: ' 珊瑚海 ',
        singer: '梁心颐、周杰伦',
      );
      expect(fpA, equals(fpB));

      final latinA = normalizeTrackFingerprint(
        name: "Don't Stop Me Now",
        singer: 'Queen',
      );
      final latinB = normalizeTrackFingerprint(
        name: 'dont stop me now',
        singer: 'queen',
      );
      expect(latinA, equals(latinB));
    });

    test('preserves Live / Remix version markers to prevent false collisions', () {
      final studio = normalizeTrackFingerprint(name: '晴天', singer: '周杰伦');
      final live = normalizeTrackFingerprint(name: '晴天 (Live)', singer: '周杰伦');
      final remix =
          normalizeTrackFingerprint(name: '晴天 (DJ Remix)', singer: '周杰伦');
      expect(studio, isNot(equals(live)));
      expect(studio, isNot(equals(remix)));
      expect(live, isNot(equals(remix)));
    });
  });

  group('SourcePreferenceStore (SQLite standalone persistence)', () {
    late MobileDatabase db;
    late SourcePreferenceStore store;

    setUp(() {
      db = MobileDatabase.open(':memory:');
      store = SourcePreferenceStore(db: db);
    });

    tearDown(() {
      db.close();
    });

    test('saves, retrieves, overwrites, and clears preferences locally', () {
      final origWy = _track('wy', '186016');
      final candTx = _track(
        'tx',
        '0039MnYb0qxYhV',
        qualitys: const {
          '128k': {'sizeStr': '4MB'},
          '320k': {'sizeStr': '10MB'},
          'flac': {'sizeStr': '30MB'},
        },
      );

      final saved = store.savePreference(
        originalTrack: origWy,
        candidate: candTx,
        nowMs: 1700000000000,
      );
      expect(saved.platform, equals('tx'));
      expect(saved.musicId, equals('0039MnYb0qxYhV'));
      expect(saved.track?.source, equals('tx'));

      // Lookup works across platforms via normalized fingerprint
      final fetched = store.getPreference(_track('kg', 'kg_other_id'));
      expect(fetched, isNotNull);
      expect(fetched!.platform, equals('tx'));
      expect(fetched.musicId, equals('0039MnYb0qxYhV'));
      expect(fetched.track?.qualitys.containsKey('flac'), isTrue);

      // Overwrite preference with KuGou
      final candKg = _track('kg', 'hash_kg_99');
      store.savePreference(
        originalTrack: origWy,
        candidate: candKg,
        nowMs: 1700000005000,
      );
      final updated = store.getPreference(origWy);
      expect(updated?.platform, equals('kg'));
      expect(updated?.musicId, equals('hash_kg_99'));
      expect(store.listAllPreferences().length, equals(1));

      // Clear preference
      expect(store.clearPreference(origWy), isTrue);
      expect(store.clearPreference(origWy), isFalse);
      expect(store.getPreference(origWy), isNull);
    });
  });

  group('SourceCandidateDiscovery classification & sorting', () {
    test('classifies cached, ready, previewBlocked, unavailable and sorts accurately', () {
      const now = 1700000100000;
      final scorer = SourceScorer();
      scorer.seedStatsForTest(
        'fish',
        'tx',
        'flac',
        SourceStats(
          attempts: 10,
          successes: 10,
          latencySamples: 2,
          latencyTotalMs: 180,
          latencySamplesMs: [80, 100],
          lastAttemptAt: now - 1000,
          lastStatsAt: now - 1000,
        ),
      );
      scorer.seedStatsForTest(
        'fish',
        'wy',
        '320k',
        SourceStats(
          attempts: 5,
          successes: 4,
          failures: 1,
          latencySamples: 1,
          latencyTotalMs: 240,
          latencySamplesMs: [240],
          lastAttemptAt: now - 2000,
          lastStatsAt: now - 2000,
        ),
      );

      final wy = _track('wy', 'wy-1');
      final tx = _track(
        'tx',
        'tx-1',
        qualitys: const {
          '128k': {},
          '320k': {},
          'flac': {},
        },
      );
      final kg = _track(
        'kg',
        'kg-1',
        qualitys: const {
          '128k': {},
          'flac24bit': {},
        },
      );
      final kw = _track('kw', 'kw-1');
      final mg = _track('mg', 'mg-1');

      final pref = TrackSourcePreference(
        fingerprint: normalizeTrackFingerprint(name: wy.name, singer: wy.singer),
        platform: 'tx',
        musicId: 'tx-1',
        name: tx.name,
        singer: tx.singer,
        track: tx,
        updatedAt: now - 5000,
      );

      final candidates = SourceCandidateDiscovery.sortCandidates([
        SourceCandidateDiscovery.buildCandidate(
          track: mg,
          currentTrack: wy,
          preference: pref,
          eligibleSourceIds: const [],
          poolQualities: const {},
          scorer: scorer,
          isCached: false,
          nowMs: now,
        ),
        SourceCandidateDiscovery.buildCandidate(
          track: kw,
          currentTrack: wy,
          preference: pref,
          eligibleSourceIds: const ['fish'],
          poolQualities: const {'128k', '320k'},
          scorer: scorer,
          isCached: false,
          previewBlocked: true,
          nowMs: now,
        ),
        SourceCandidateDiscovery.buildCandidate(
          track: kg,
          currentTrack: wy,
          preference: pref,
          eligibleSourceIds: const ['fish'],
          poolQualities: const {'128k', 'flac24bit'},
          scorer: scorer,
          isCached: true,
          nowMs: now,
        ),
        SourceCandidateDiscovery.buildCandidate(
          track: tx,
          currentTrack: wy,
          preference: pref,
          eligibleSourceIds: const ['fish'],
          poolQualities: const {'128k', '320k', 'flac'},
          scorer: scorer,
          isCached: false,
          nowMs: now,
        ),
        SourceCandidateDiscovery.buildCandidate(
          track: wy,
          currentTrack: wy,
          preference: pref,
          eligibleSourceIds: const ['fish'],
          poolQualities: const {'128k', '320k'},
          scorer: scorer,
          isCached: false,
          nowMs: now,
        ),
      ]);

      expect(
        candidates.map((c) => c.platform).toList(),
        equals(['wy', 'tx', 'kg', 'kw', 'mg']),
      );
      expect(candidates[0].isCurrent, isTrue);
      expect(candidates[0].latencyMs, equals(240));
      expect(candidates[1].isPreferred, isTrue);
      expect(candidates[1].bestQuality, equals('flac'));
      expect(candidates[1].latencyMs, equals(90));
      expect(candidates[1].healthScore, greaterThan(candidates[0].healthScore));
      expect(candidates[2].status, equals(TrackSourceCandidateStatus.cached));
      expect(candidates[2].bestQuality, equals('flac24bit'));
      expect(candidates[3].status, equals(TrackSourceCandidateStatus.previewBlocked));
      expect(candidates[4].status, equals(TrackSourceCandidateStatus.unavailable));
      expect(candidates[4].healthScore, equals(0.0));
    });
  });

  group('PlaybackQueueController.replaceTrackAt', () {
    test('replaces active track in place while preserving queue index and SQLite persistence', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final controller = PlaybackQueueController(db: db);
      final wy = _track('wy', 'wy-1');
      final other = _track('wy', 'wy-2', name: '七里香');
      controller.playTracks([wy, other], startIndex: 0);

      final txReplacement = _track('tx', 'tx-1');
      expect(controller.replaceTrackAt(0, txReplacement), isTrue);
      expect(controller.currentIndex, equals(0));
      expect(controller.currentTrack?.source, equals('tx'));
      expect(controller.currentTrack?.musicId, equals('tx-1'));

      final persisted = db.getPlayQueue();
      expect(persisted.length, equals(2));
      expect(persisted.first.source, equals('tx'));
    });
  });
}
