import 'dart:async';
import 'dart:io';
import 'dart:math';

import 'package:koda_mobile/app/app_providers.dart';
import 'package:koda_mobile/core/cache/audio_cache_proxy.dart';
import 'package:koda_mobile/core/catalog/catalog_engine.dart';
import 'package:koda_mobile/core/contracts/track_normalizer.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/player/any_listen_audio_handler.dart';
import 'package:koda_mobile/core/player/sound_effect_controller.dart';
import 'package:koda_mobile/core/player/track_resolver.dart';
import 'package:koda_mobile/core/roam/roam_candidate_fetcher.dart';
import 'package:koda_mobile/core/roam/roam_controller.dart';
import 'package:koda_mobile/core/roam/roam_engine.dart';
import 'package:koda_mobile/core/roam/roam_graph_cache.dart';
import 'package:koda_mobile/core/roam/roam_models.dart';
import 'package:koda_mobile/core/roam/roam_prewarm_coordinator.dart';
import 'package:koda_mobile/core/roam/roam_profile_store.dart';
import 'package:koda_mobile/core/roam/roam_scorer.dart';
import 'package:koda_mobile/core/roam/roam_telemetry_tracker.dart';
import 'package:koda_mobile/core/roam/wy_graph_client.dart';
import 'package:koda_mobile/core/sources/lx_source_sandbox.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart' show SourceScorer;
import 'package:koda_mobile/core/storage/mobile_database.dart';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

MusicTrack _track(
  String id,
  String name,
  String singer, {
  String source = 'wy',
  String? musicId,
}) {
  return MusicTrack(
    id: id,
    name: name,
    singer: singer,
    source: source,
    musicId: musicId ?? id,
  );
}

void main() {
  group('RoamScorer & RoamSessionAffinityState', () {
    const nowMs = 1767000000000;

    group('matchesDislike', () {
      test('matches exact fingerprint rule', () {
        final fp = TrackNormalizer.trackFingerprint('晴天', '周杰伦');
        final rules = <RoamDislikeRule>[
          (fingerprint: fp, name: null, singer: null),
        ];
        expect(RoamScorer.matchesDislike('晴天', '周杰伦', rules), isTrue);
        expect(RoamScorer.matchesDislike('晴天 (Live)', '周杰伦', rules), isTrue);
        expect(RoamScorer.matchesDislike('七里香', '周杰伦', rules), isFalse);
      });

      test('matches song+artist rule across title variants and multi-artist credits', () {
        const rules = <RoamDislikeRule>[
          (fingerprint: 'unused', name: '起风了', singer: '买辣椒也用券'),
        ];
        expect(
          RoamScorer.matchesDislike('起风了 (Live)', '买辣椒也用券', rules),
          isTrue,
        );
        expect(
          RoamScorer.matchesDislike('起风了', '买辣椒也用券、合作歌手', rules),
          isTrue,
        );
        expect(
          RoamScorer.matchesDislike('起风了', '合作歌手 / 买辣椒也用券', rules),
          isTrue,
        );
        expect(
          RoamScorer.matchesDislike('起风了', '其他歌手', rules),
          isFalse,
        );
      });

      test('matches song-only rule for any singer', () {
        const rules = <RoamDislikeRule>[
          (fingerprint: 'unused', name: '孤勇者', singer: null),
        ];
        expect(RoamScorer.matchesDislike('孤勇者', '陈奕迅', rules), isTrue);
        expect(RoamScorer.matchesDislike('孤勇者 (Live)', '任意翻唱歌手', rules), isTrue);
        expect(RoamScorer.matchesDislike('十年', '陈奕迅', rules), isFalse);
      });

      test('matches artist-only rule for single-artist and multi-artist tracks (Defect #3)', () {
        const nullNameRules = <RoamDislikeRule>[
          (fingerprint: 'unused', name: null, singer: '某屏蔽歌手'),
        ];
        const emptyNameRules = <RoamDislikeRule>[
          (fingerprint: 'unused', name: '', singer: '某屏蔽歌手'),
        ];

        for (final rules in [nullNameRules, emptyNameRules]) {
          expect(RoamScorer.matchesDislike('任意歌曲', '某屏蔽歌手', rules), isTrue);
          expect(
            RoamScorer.matchesDislike('合唱歌曲', '某屏蔽歌手、周杰伦', rules),
            isTrue,
          );
          expect(
            RoamScorer.matchesDislike('合唱歌曲', '周杰伦 / 某屏蔽歌手', rules),
            isTrue,
          );
          expect(RoamScorer.matchesDislike('任意歌曲', '周杰伦', rules), isFalse);
        }
      });

      test('returns false for empty rules or non-matching tracks', () {
        expect(RoamScorer.matchesDislike('晴天', '周杰伦', const []), isFalse);
        const rules = <RoamDislikeRule>[
          (fingerprint: 'other|artist', name: '夜曲', singer: '周杰伦'),
        ];
        expect(RoamScorer.matchesDislike('稻香', '周杰伦', rules), isFalse);
      });
    });

    group('pickAnchorSeeds (Defect #2)', () {
      test('selects 3 distinct artists deterministically with precomputed sortScore', () {
        // Construct 20 seeds where top weights share duplicate artists so a broken
        // single-pass check against only the primary artist would pick duplicates
        // for slots 2 and 3.
        final seeds = <WeightedSeed>[
          for (var i = 0; i < 6; i++)
            WeightedSeed(
              track: _track('a_$i', '歌曲A$i', '歌手A'),
              fingerprint: TrackNormalizer.trackFingerprint('歌曲A$i', '歌手A'),
              artist: TrackNormalizer.primaryArtist('歌手A'),
              weight: 10.0 - i * 0.1,
            ),
          for (var i = 0; i < 6; i++)
            WeightedSeed(
              track: _track('b_$i', '歌曲B$i', '歌手B'),
              fingerprint: TrackNormalizer.trackFingerprint('歌曲B$i', '歌手B'),
              artist: TrackNormalizer.primaryArtist('歌手B'),
              weight: 9.8 - i * 0.1,
            ),
          for (var i = 0; i < 8; i++)
            WeightedSeed(
              track: _track('c_$i', '歌曲C$i', '歌手${i + 3}'),
              fingerprint: TrackNormalizer.trackFingerprint('歌曲C$i', '歌手${i + 3}'),
              artist: TrackNormalizer.primaryArtist('歌手${i + 3}'),
              weight: 4.0 - i * 0.1,
            ),
        ];

        final session = RoamSessionAffinityState();
        final run1 = RoamScorer.pickAnchorSeeds(seeds, session, count: 3, rng: Random(42));
        final run2 = RoamScorer.pickAnchorSeeds(seeds, session, count: 3, rng: Random(42));

        expect(run1.length, 3);
        expect(run1.map((s) => s.artist).toSet().length, 3);
        expect(
          run1.map((s) => s.fingerprint).toList(),
          equals(run2.map((s) => s.fingerprint).toList()),
        );
      });

      test('falls back to same-artist seeds only when fewer distinct artists exist', () {
        final seeds = [
          WeightedSeed(
            track: _track('1', '歌1', '唯一歌手'),
            fingerprint: TrackNormalizer.trackFingerprint('歌1', '唯一歌手'),
            artist: TrackNormalizer.primaryArtist('唯一歌手'),
            weight: 5.0,
          ),
          WeightedSeed(
            track: _track('2', '歌2', '唯一歌手'),
            fingerprint: TrackNormalizer.trackFingerprint('歌2', '唯一歌手'),
            artist: TrackNormalizer.primaryArtist('唯一歌手'),
            weight: 4.0,
          ),
          WeightedSeed(
            track: _track('3', '歌3', '唯一歌手'),
            fingerprint: TrackNormalizer.trackFingerprint('歌3', '唯一歌手'),
            artist: TrackNormalizer.primaryArtist('唯一歌手'),
            weight: 3.0,
          ),
        ];
        final chosen = RoamScorer.pickAnchorSeeds(
          seeds,
          RoamSessionAffinityState(),
          count: 3,
          rng: Random(7),
        );
        expect(chosen.length, 3);
        expect(chosen.map((s) => s.fingerprint).toSet().length, 3);
      });
    });

    group('rankCooccurringTrackIds', () {
      test('prioritizes multi-playlist co-occurrence and excludes specified ids', () {
        final ranked = RoamScorer.rankCooccurringTrackIds(
          const [
            (id: 'pl_1', trackIds: ['10', '20', '30'], tags: ['华语'], weight: 1.0),
            (id: 'pl_2', trackIds: ['20', '40'], tags: ['民谣'], weight: 1.0),
          ],
          {'10'},
        );
        expect(ranked.first.wySongId, '20');
        expect(ranked.first.cooccurCount, 2);
        expect(ranked.first.sourcePlaylistIds, containsAll(['pl_1', 'pl_2']));
        expect(ranked.first.tags, containsAll(['华语', '民谣']));
        expect(ranked.any((e) => e.wySongId == '10'), isFalse);
      });
    });

    group('selectRoamBatch', () {
      ScoredCandidate candidate({
        required String id,
        required String name,
        required String singer,
        required double baseScore,
        required RoamRouteKind route,
        String? playlistId,
        List<String> tags = const [],
      }) {
        final t = _track(id, name, singer);
        return ScoredCandidate(
          track: t,
          fingerprint: TrackNormalizer.trackFingerprint(name, singer),
          artist: TrackNormalizer.primaryArtist(singer),
          baseScore: baseScore,
          reason: RoamTrackReason(
            route: route,
            label: route.name,
            sourcePlaylistId: playlistId,
            tags: tags,
          ),
        );
      }

      test('filters noise, artist-only dislikes, and explore library/7-day recent tracks', () {
        const twoDaysMs = 2 * 24 * 60 * 60 * 1000;
        const tenDaysMs = 10 * 24 * 60 * 60 * 1000;

        final libFp = TrackNormalizer.trackFingerprint('曲库旧歌', '歌手Lib');
        final recent7dFp = TrackNormalizer.trackFingerprint('近期听过', '歌手Recent7');
        final recent10dFp = TrackNormalizer.trackFingerprint('十天前听过', '歌手Recent10');

        final candidates = [
          candidate(
            id: 'noise',
            name: '某首歌 (伴奏)',
            singer: '歌手Noise',
            baseScore: 10.0,
            route: RoamRouteKind.cooccur,
          ),
          candidate(
            id: 'disliked_artist',
            name: '拉黑歌手新歌',
            singer: '拉黑歌手、合作者',
            baseScore: 9.5,
            route: RoamRouteKind.cooccur,
          ),
          candidate(
            id: 'in_library',
            name: '曲库旧歌',
            singer: '歌手Lib',
            baseScore: 9.0,
            route: RoamRouteKind.cooccur,
          ),
          candidate(
            id: 'recent_7d',
            name: '近期听过',
            singer: '歌手Recent7',
            baseScore: 8.5,
            route: RoamRouteKind.cooccur,
          ),
          candidate(
            id: 'recent_10d',
            name: '十天前听过',
            singer: '歌手Recent10',
            baseScore: 7.0,
            route: RoamRouteKind.cooccur,
          ),
          candidate(
            id: 'fresh',
            name: '全新探索曲',
            singer: '新歌手',
            baseScore: 6.5,
            route: RoamRouteKind.tagExplore,
          ),
        ];

        final picked = RoamScorer.selectRoamBatch(
          mode: RoamMode.explore,
          candidates: candidates,
          batchSize: 10,
          dislikeRules: const [
            (fingerprint: 'artist_only', name: null, singer: '拉黑歌手'),
          ],
          libraryFingerprints: {libFp},
          recentPlayedMap: {
            recent7dFp: nowMs - twoDaysMs,
            recent10dFp: nowMs - tenDaysMs,
          },
          profile: const RoamProfileData(),
          session: RoamSessionAffinityState(),
          seedNames: const [],
          nowMs: nowMs,
          rng: Random(1),
        );

        final pickedIds = picked.map((e) => e.track.id).toSet();
        expect(pickedIds, isNot(contains('noise')));
        expect(pickedIds, isNot(contains('disliked_artist')));
        expect(pickedIds, isNot(contains('in_library')));
        expect(pickedIds, isNot(contains('recent_7d')));
        expect(pickedIds, containsAll(['wy:recent_10d', 'wy:fresh']));
      });

      test('enforces 5-track artist sliding window and 3-track playlist sliding window', () {
        final candidates = <ScoredCandidate>[
          // 3 very high-scoring tracks by the SAME artist with distinct playlists
          // (stresses 5-track artist sliding window independently)
          for (var i = 0; i < 3; i++)
            candidate(
              id: 'dup_artist_$i',
              name: '同歌手曲$i',
              singer: '热门歌手',
              baseScore: 10.0 - i * 0.05,
              route: RoamRouteKind.cooccur,
              playlistId: 'pl_art_$i',
            ),
          // High-scoring tracks by DISTINCT artists sharing ONE sourcePlaylistId across routes
          // (stresses 3-track playlist sliding window independently of the 5-track artist window)
          for (var i = 0; i < 3; i++)
            candidate(
              id: 'dup_pl_$i',
              name: '同歌单曲$i',
              singer: '歌单歌手$i',
              baseScore: 9.5 - i * 0.05,
              route: RoamRouteKind.cooccur,
              playlistId: 'pl_shared',
            ),
          candidate(
            id: 'dup_pl_fam',
            name: '同歌单熟悉曲',
            singer: '歌单熟悉歌手',
            baseScore: 9.4,
            route: RoamRouteKind.familiar,
            playlistId: 'pl_shared',
          ),
          // Distinct-artist, distinct-playlist tracks across defaultMode routes
          for (var i = 0; i < 4; i++)
            candidate(
              id: 'uniq_co_$i',
              name: '独立共现曲$i',
              singer: '独立共现歌手$i',
              baseScore: 7.0 - i * 0.05,
              route: RoamRouteKind.cooccur,
              playlistId: 'pl_co_$i',
            ),
          for (var i = 0; i < 3; i++)
            candidate(
              id: 'uniq_fam_$i',
              name: '独立熟悉曲$i',
              singer: '独立熟悉歌手$i',
              baseScore: 6.5 - i * 0.05,
              route: RoamRouteKind.familiar,
              playlistId: 'pl_fam_$i',
            ),
          for (var i = 0; i < 3; i++)
            candidate(
              id: 'uniq_simi_$i',
              name: '独立相似曲$i',
              singer: '独立相似歌手$i',
              baseScore: 6.0 - i * 0.05,
              route: RoamRouteKind.simiSong,
              playlistId: 'pl_simi_$i',
            ),
          candidate(
            id: 'uniq_deep_0',
            name: '独立延伸曲0',
            singer: '独立延伸歌手0',
            baseScore: 5.8,
            route: RoamRouteKind.artistDeep,
            playlistId: 'pl_deep_0',
          ),
          candidate(
            id: 'uniq_tag_0',
            name: '独立标签曲0',
            singer: '独立标签歌手0',
            baseScore: 5.5,
            route: RoamRouteKind.tagExplore,
            playlistId: 'pl_tag_0',
          ),
        ];

        final picked = RoamScorer.selectRoamBatch(
          mode: RoamMode.defaultMode,
          candidates: candidates,
          batchSize: 10,
          dislikeRules: const [],
          libraryFingerprints: const {},
          recentPlayedMap: const {},
          profile: const RoamProfileData(),
          session: RoamSessionAffinityState(),
          seedNames: const [],
          nowMs: nowMs,
          rng: Random(11),
        );

        expect(picked.length, 10);

        // Verify 5-track artist window: no artist repeats within 4 preceding tracks
        final artists = picked.map((e) => TrackNormalizer.primaryArtist(e.track.singer)).toList();
        expect(artists.where((a) => a == '热门歌手').length, greaterThanOrEqualTo(2));
        for (var i = 0; i < artists.length; i++) {
          final start = max(0, i - 4);
          final prevWindow = artists.sublist(start, i);
          expect(
            prevWindow.contains(artists[i]),
            isFalse,
            reason: 'Artist ${artists[i]} repeated within 5-track window at index $i: $artists',
          );
        }

        // Verify 3-track playlist window independently: distinct artists sharing pl_shared
        // must never repeat within 2 preceding tracks
        final playlists = picked.map((e) => e.reason.sourcePlaylistId).toList();
        expect(playlists.where((p) => p == 'pl_shared').length, greaterThanOrEqualTo(2));
        for (var i = 0; i < playlists.length; i++) {
          final pl = playlists[i];
          if (pl == null) continue;
          final start = max(0, i - 2);
          final prevWindow = playlists.sublist(start, i);
          expect(
            prevWindow.contains(pl),
            isFalse,
            reason: 'Playlist $pl repeated within 3-track window at index $i: $playlists',
          );
        }
      });

      test('respects kRoamRouteQuotas across routes in familiar mode', () {
        // In familiar mode: familiar=0.48 (5 of 10), cooccur=0.25 (3 of 10), artistDeep=0.17 (2 of 10)
        final candidates = <ScoredCandidate>[
          for (var i = 0; i < 8; i++)
            candidate(
              id: 'co_$i',
              name: '共现$i',
              singer: '共现歌手$i',
              baseScore: 9.0, // higher base score than familiar to prove quotas govern Pass 1
              route: RoamRouteKind.cooccur,
            ),
          for (var i = 0; i < 8; i++)
            candidate(
              id: 'fam_$i',
              name: '熟悉$i',
              singer: '熟悉歌手$i',
              baseScore: 5.0,
              route: RoamRouteKind.familiar,
            ),
          for (var i = 0; i < 5; i++)
            candidate(
              id: 'art_$i',
              name: '延伸$i',
              singer: '延伸歌手$i',
              baseScore: 4.5,
              route: RoamRouteKind.artistDeep,
            ),
        ];

        final picked = RoamScorer.selectRoamBatch(
          mode: RoamMode.familiar,
          candidates: candidates,
          batchSize: 10,
          dislikeRules: const [],
          libraryFingerprints: const {},
          recentPlayedMap: const {},
          profile: const RoamProfileData(),
          session: RoamSessionAffinityState(),
          seedNames: const [],
          nowMs: nowMs,
          rng: Random(99),
        );

        final familiarCount =
            picked.where((item) => item.reason.route == RoamRouteKind.familiar).length;
        final cooccurCount =
            picked.where((item) => item.reason.route == RoamRouteKind.cooccur).length;
        final artistDeepCount =
            picked.where((item) => item.reason.route == RoamRouteKind.artistDeep).length;

        expect(picked.length, 10);
        expect(familiarCount, (10 * kRoamRouteQuotas[RoamMode.familiar]![RoamRouteKind.familiar]!).round());
        expect(cooccurCount, (10 * kRoamRouteQuotas[RoamMode.familiar]![RoamRouteKind.cooccur]!).round());
        expect(artistDeepCount, (10 * kRoamRouteQuotas[RoamMode.familiar]![RoamRouteKind.artistDeep]!).round());
      });
    });

    group('buildWeightedSeeds & buildProfileSummary', () {
      test('prefers wy track on duplicate merge, applies decayed events, and drops adjusted <= 0.1', () {
        final loveTx = _track('tx_1', '晴天', '周杰伦', source: 'tx', musicId: 'tx1');
        final customWy = _track('wy_1', '晴天 (Live)', '周杰伦', source: 'wy', musicId: 'wy1');
        final dislikedByEvent = _track('wy_2', '被踩歌', '歌手X', source: 'wy', musicId: 'wy2');
        final recentTrack = _track('wy_3', '常听歌', '歌手Y', source: 'wy', musicId: 'wy3');

        final profile = RoamProfileData(
          events: [
            RoamEventRecord(
              ts: nowMs,
              fingerprint: TrackNormalizer.trackFingerprint('被踩歌', '歌手X'),
              artist: TrackNormalizer.primaryArtist('歌手X'),
              event: RoamFeedbackType.dislike,
            ),
            RoamEventRecord(
              ts: nowMs,
              fingerprint: TrackNormalizer.trackFingerprint('晴天', '周杰伦'),
              artist: TrackNormalizer.primaryArtist('周杰伦'),
              event: RoamFeedbackType.like,
            ),
          ],
          tagWeights: {
            '民谣': const RoamWeightedEntry(score: 3.0, updatedAt: nowMs),
            '摇滚': const RoamWeightedEntry(score: 1.5, updatedAt: nowMs),
            '过期低分': const RoamWeightedEntry(score: 0.1, updatedAt: nowMs),
          },
          preferredColdTags: const ['民谣', '后摇'],
        );

        final seeds = RoamScorer.buildWeightedSeeds(
          loveTracks: [loveTx, dislikedByEvent],
          customTracks: [customWy],
          recentTracks: [recentTrack],
          profile: profile,
          dislikeRules: const [],
          nowMs: nowMs,
        );

        // '被踩歌' has 4.0 + (-6.0 * 1.0) = -2.0 <= 0.1 -> excluded
        expect(seeds.any((s) => s.track.id == 'wy_2'), isFalse);

        // '晴天' merged love (4.0) + custom (1.8) + like (2.5) = 8.3 and preferred wy track
        final qingtian = seeds.firstWhere((s) => s.track.name.contains('晴天'));
        expect(qingtian.track.source, 'wy');
        expect(qingtian.track.id, 'wy:wy1');
        expect(qingtian.weight, closeTo(8.3, 0.001));

        // Summary with 2 seeds -> hasTasteHistory == false
        final summary2 = RoamScorer.buildProfileSummary(
          RoamSeedLibrarySnapshot(
            loveTracks: [loveTx, dislikedByEvent],
            customTracks: [customWy],
            recentTracks: [recentTrack],
            dislikeRules: const [],
            profile: profile,
          ),
          nowMs: nowMs,
        );
        expect(summary2.hasTasteHistory, isFalse);
        expect(summary2.libraryCount, 2);
        expect(summary2.roamListenCount, 1);
        expect(summary2.topTags, ['民谣', '摇滚']);
        expect(summary2.preferredColdTags, ['民谣', '后摇']);

        // Summary with 3 valid seeds -> hasTasteHistory == true
        final summary3 = RoamScorer.buildProfileSummary(
          RoamSeedLibrarySnapshot(
            loveTracks: [loveTx, _track('wy_4', '第三首歌', '歌手Z')],
            customTracks: [customWy],
            recentTracks: [recentTrack],
            dislikeRules: const [],
            profile: profile,
          ),
          nowMs: nowMs,
        );
        expect(summary3.hasTasteHistory, isTrue);
        expect(summary3.libraryCount, 3);
      });

      test('RoamProfileData serializes, deserializes, and copies cleanly', () {
        const original = RoamProfileData(
          events: [
            RoamEventRecord(
              ts: nowMs,
              fingerprint: '歌|手',
              artist: '手',
              event: RoamFeedbackType.complete,
              tags: ['民谣'],
            ),
          ],
          tagWeights: {'民谣': RoamWeightedEntry(score: 2.5, updatedAt: nowMs)},
          artistAffinity: {'手': RoamWeightedEntry(score: 1.8, updatedAt: nowMs)},
          recentPlayed: {'歌|手': nowMs},
          preferredColdTags: ['民谣'],
        );

        final roundTrip = RoamProfileData.fromJson(original.toJson());
        expect(roundTrip.events.length, 1);
        expect(roundTrip.events.first.event, RoamFeedbackType.complete);
        expect(roundTrip.events.first.tags, ['民谣']);
        expect(roundTrip.tagWeights['民谣']?.score, 2.5);
        expect(roundTrip.artistAffinity['手']?.score, 1.8);
        expect(roundTrip.recentPlayed['歌|手'], nowMs);
        expect(roundTrip.preferredColdTags, ['民谣']);

        final updated = roundTrip.copyWith(preferredColdTags: const ['摇滚', '后摇']);
        expect(updated.preferredColdTags, ['摇滚', '后摇']);
        expect(updated.events.length, 1);

        // Corrupt string score/updatedAt entries in tagWeights are skipped while valid siblings survive
        final partialCorrupt = RoamProfileData.fromJson({
          'events': [
            {'ts': 'not_a_number', 'fp': '歌|手', 'artist': '手', 'event': 'like'},
          ],
          'tagWeights': {
            'badScore': {'score': 'NaN', 'updatedAt': nowMs},
            'badUpdatedAt': {'score': 1.5, 'updatedAt': 'yesterday'},
            '民谣': {'score': 2.5, 'updatedAt': nowMs},
          },
        });
        expect(partialCorrupt.tagWeights.containsKey('badScore'), isFalse);
        expect(partialCorrupt.tagWeights.containsKey('badUpdatedAt'), isFalse);
        expect(partialCorrupt.tagWeights['民谣']?.score, 2.5);
        expect(partialCorrupt.events.length, 1);
        expect(partialCorrupt.events.first.ts, 0);
      });
    });

    group('RoamSessionAffinityState (Defect #4)', () {
      test('skipMid resets consecutiveEarlySkips so skipEarly -> skipMid -> skipEarly does not pivot', () {
        final state = RoamSessionAffinityState();

        final r1 = state.applyFeedback(
          fingerprint: 's1|a1',
          artist: 'a1',
          event: RoamFeedbackType.skipEarly,
          tags: const ['民谣'],
        );
        expect(r1.consecutiveEarlySkips, 1);
        expect(r1.shouldRefreshUpcoming, isFalse);

        final r2 = state.applyFeedback(
          fingerprint: 's2|a2',
          artist: 'a2',
          event: RoamFeedbackType.skipMid,
          tags: const ['民谣'],
        );
        expect(r2.consecutiveEarlySkips, 0);
        expect(r2.shouldRefreshUpcoming, isFalse);
        expect(state.consecutiveEarlySkips, 0);

        final r3 = state.applyFeedback(
          fingerprint: 's3|a3',
          artist: 'a3',
          event: RoamFeedbackType.skipEarly,
          tags: const ['民谣'],
        );
        expect(r3.consecutiveEarlySkips, 1);
        expect(r3.shouldRefreshUpcoming, isFalse);
        expect(state.consecutiveEarlySkips, 1);
        expect(state.excludedClusterArtists, isEmpty);
      });

      test('two consecutive skipEarly triggers pivot, excludes artist, and resets counter', () {
        final state = RoamSessionAffinityState();

        final r1 = state.applyFeedback(
          fingerprint: 's1|a1',
          artist: 'a1',
          event: RoamFeedbackType.skipEarly,
          tags: const [],
        );
        expect(r1.shouldRefreshUpcoming, isFalse);
        expect(r1.consecutiveEarlySkips, 1);

        final r2 = state.applyFeedback(
          fingerprint: 's2|a2',
          artist: 'a2',
          event: RoamFeedbackType.skipEarly,
          tags: const [],
        );
        expect(r2.shouldRefreshUpcoming, isTrue);
        expect(state.excludedClusterArtists, contains('a2'));
        expect(state.consecutiveEarlySkips, 0);
      });

      test('clamps playlistPenalties at -4.0 across repeated skipEarly and dislike', () {
        final state = RoamSessionAffinityState();

        for (var i = 0; i < 6; i++) {
          state.applyFeedback(
            fingerprint: 's$i|a$i',
            artist: 'a$i',
            event: i.isEven ? RoamFeedbackType.skipEarly : RoamFeedbackType.dislike,
            tags: const [],
            sourcePlaylistId: 'pl_bad',
          );
        }

        expect(state.playlistPenalties['pl_bad'], -4.0);
      });

      test('playError records fingerprint without mutating boosts, penalties, or skip streak', () {
        final state = RoamSessionAffinityState();

        // Prime state with 1 early skip
        state.applyFeedback(
          fingerprint: 's1|a1',
          artist: 'a1',
          event: RoamFeedbackType.skipEarly,
          tags: const ['摇滚'],
          sourcePlaylistId: 'pl_1',
        );
        final prevArtistBoost = state.artistBoosts['a1'];
        final prevTagBoost = state.tagBoosts['摇滚'];
        final prevPenalty = state.playlistPenalties['pl_1'];

        final resp = state.applyFeedback(
          fingerprint: 'err_song|a1',
          artist: 'a1',
          event: RoamFeedbackType.playError,
          tags: const ['摇滚'],
          sourcePlaylistId: 'pl_1',
        );

        expect(state.sessionPlayedFingerprints, contains('err_song|a1'));
        expect(state.artistBoosts['a1'], prevArtistBoost);
        expect(state.tagBoosts['摇滚'], prevTagBoost);
        expect(state.playlistPenalties['pl_1'], prevPenalty);
        expect(state.consecutiveEarlySkips, 1);
        expect(resp.shouldRefreshUpcoming, isFalse);
        expect(resp.consecutiveEarlySkips, 1);
      });

      test('trimMemory bounds sessionPlayedFingerprints (520->400), recentArtists (35->30), recentPlaylists (25->20)', () {
        final state = RoamSessionAffinityState();
        for (var i = 0; i < 520; i++) {
          state.sessionPlayedFingerprints.add('fp_$i');
        }
        for (var i = 0; i < 35; i++) {
          state.recentArtists.add('artist_$i');
        }
        for (var i = 0; i < 25; i++) {
          state.recentPlaylists.add('pl_$i');
        }

        state.trimMemory();

        expect(state.sessionPlayedFingerprints.length, 400);
        expect(state.sessionPlayedFingerprints.contains('fp_0'), isFalse);
        expect(state.sessionPlayedFingerprints.contains('fp_119'), isFalse);
        expect(state.sessionPlayedFingerprints.contains('fp_120'), isTrue);
        expect(state.sessionPlayedFingerprints.contains('fp_519'), isTrue);

        expect(state.recentArtists.length, 30);
        expect(state.recentArtists.first, 'artist_5');
        expect(state.recentArtists.last, 'artist_34');

        expect(state.recentPlaylists.length, 20);
        expect(state.recentPlaylists.first, 'pl_5');
        expect(state.recentPlaylists.last, 'pl_24');
      });
    });

    group('resolveExplorationTags & buildSeedSummary', () {
      test('down-weights broad tags by 0.45 relative to specific tags and supports fallbacks', () {
        final profile = RoamProfileData(
          tagWeights: {
            '流行': const RoamWeightedEntry(score: 4.0, updatedAt: nowMs), // 4.0 * 0.45 = 1.8
            '华语': const RoamWeightedEntry(score: 3.0, updatedAt: nowMs), // 3.0 * 0.45 = 1.35
            '后摇': const RoamWeightedEntry(score: 2.5, updatedAt: nowMs), // 2.5 * 1.0 = 2.5
          },
          preferredColdTags: const ['电子', '爵士'],
        );

        final resolved = RoamScorer.resolveExplorationTags(
          coldStartTags: const [],
          profile: profile,
          session: RoamSessionAffinityState(),
          batchTags: const {},
          nowMs: nowMs,
        );
        expect(resolved, ['后摇', '流行', '华语']);

        // Explicit coldStartTags take precedence
        final explicitCold = RoamScorer.resolveExplorationTags(
          coldStartTags: const ['粤语', '民谣'],
          profile: profile,
          session: RoamSessionAffinityState(),
          batchTags: const {},
          nowMs: nowMs,
        );
        expect(explicitCold, ['粤语', '民谣']);

        // Falls back to preferredColdTags when no scored tags
        final fallbackPreferred = RoamScorer.resolveExplorationTags(
          coldStartTags: const [],
          profile: const RoamProfileData(preferredColdTags: ['电子', '爵士']),
          session: RoamSessionAffinityState(),
          batchTags: const {},
          nowMs: nowMs,
        );
        expect(fallbackPreferred, ['电子', '爵士']);

        // Falls back to default ['华语', '粤语', '民谣'] when everything is empty
        final fallbackDefault = RoamScorer.resolveExplorationTags(
          coldStartTags: const [],
          profile: const RoamProfileData(),
          session: RoamSessionAffinityState(),
          batchTags: const {},
          nowMs: nowMs,
        );
        expect(fallbackDefault, ['华语', '粤语', '民谣']);
      });

      test('buildSeedSummary produces exact Chinese copy for seed, anchor, tag, and default modes', () {
        final seedTrack = _track('wy_1', '晴天', '周杰伦');
        final anchors = [
          WeightedSeed(
            track: _track('wy_1', '晴天', '周杰伦'),
            fingerprint: '晴天|周杰伦',
            artist: '周杰伦',
            weight: 5.0,
          ),
          WeightedSeed(
            track: _track('wy_2', '七里香', '周杰伦'),
            fingerprint: '七里香|周杰伦',
            artist: '周杰伦',
            weight: 4.0,
          ),
        ];

        expect(
          RoamScorer.buildSeedSummary(
            mode: RoamMode.seed,
            seedTrack: seedTrack,
            anchors: anchors,
            tags: const ['华语'],
          ),
          '基于《晴天》开启单曲漫游',
        );
        expect(
          RoamScorer.buildSeedSummary(
            mode: RoamMode.defaultMode,
            anchors: anchors,
            tags: const ['华语'],
          ),
          '基于你的常听口味（《晴天》、《七里香》等）生成',
        );
        expect(
          RoamScorer.buildSeedSummary(
            mode: RoamMode.defaultMode,
            anchors: const [],
            tags: const ['民谣', '后摇', '摇滚'],
          ),
          '基于 民谣 · 后摇 风格为你开启漫游',
        );
        expect(
          RoamScorer.buildSeedSummary(
            mode: RoamMode.defaultMode,
            anchors: const [],
            tags: const [],
          ),
          '正在为你探索精选曲目',
        );
      });
    });
  });

  group('RoamProfileStore', () {
    const nowMs = 1767000000000;

    test('recovers empty profile from corrupt or non-map JSON without throwing (Review Focus #1)', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = RoamProfileStore(db: db);

      // Missing key -> empty profile
      final initial = store.loadProfile();
      expect(initial.events, isEmpty);
      expect(initial.tagWeights, isEmpty);
      expect(initial.artistAffinity, isEmpty);
      expect(initial.recentPlayed, isEmpty);
      expect(initial.preferredColdTags, isEmpty);

      // Malformed JSON -> empty profile without throwing
      db.setSetting('roam_profile_v1', 'not-valid-json');
      final fromInvalid = store.loadProfile();
      expect(fromInvalid.events, isEmpty);
      expect(fromInvalid.tagWeights, isEmpty);

      // Valid JSON but List instead of Map -> empty profile without throwing
      db.setSetting('roam_profile_v1', '[1,2,3]');
      final fromList = store.loadProfile();
      expect(fromList.events, isEmpty);
      expect(fromList.artistAffinity, isEmpty);
    });

    test('playError feedback does not write or pollute roam_profile_v1 (Defect #4a)', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = RoamProfileStore(db: db);

      final track = _track('wy_err', '无法播放的歌', '歌手E');
      store.recordFeedback(
        track: track,
        fingerprint: TrackNormalizer.trackFingerprint(track.name, track.singer),
        artist: TrackNormalizer.primaryArtist(track.singer),
        event: RoamFeedbackType.playError,
        tags: const ['民谣'],
        nowMs: nowMs,
      );

      expect(db.getSetting('roam_profile_v1'), isNull);
      expect(db.getDislikeList(), isEmpty);

      // Also verify an already-existing profile is completely untouched by playError
      store.recordFeedback(
        track: _track('wy_ok', '正常歌', '歌手A'),
        fingerprint: '正常歌|歌手a',
        artist: '歌手a',
        event: RoamFeedbackType.complete,
        tags: const ['华语'],
        nowMs: nowMs,
      );
      final beforeRaw = db.getSetting('roam_profile_v1');
      store.recordFeedback(
        track: track,
        fingerprint: TrackNormalizer.trackFingerprint(track.name, track.singer),
        artist: TrackNormalizer.primaryArtist(track.singer),
        event: RoamFeedbackType.playError,
        tags: const ['民谣'],
        nowMs: nowMs + 5000,
      );
      expect(db.getSetting('roam_profile_v1'), equals(beforeRaw));
    });

    test('dislike persists to dislike_list, updates clamped weights, and caps events & recentPlayed', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = RoamProfileStore(db: db);

      final track = _track('wy_dis', '不喜欢的歌', '屏蔽歌手');
      final fp = TrackNormalizer.trackFingerprint(track.name, track.singer);
      final artist = TrackNormalizer.primaryArtist(track.singer);

      store.recordFeedback(
        track: track,
        fingerprint: fp,
        artist: artist,
        event: RoamFeedbackType.dislike,
        tags: const ['摇滚'],
        nowMs: nowMs,
      );

      final dislikes = db.getDislikeList();
      expect(dislikes.length, 1);
      expect(dislikes.first.fingerprint, fp);
      expect(dislikes.first.name, '不喜欢的歌');
      expect(dislikes.first.singer, '屏蔽歌手');

      final profile = store.loadProfile();
      expect(profile.events.length, 1);
      expect(profile.events.first.event, RoamFeedbackType.dislike);
      expect(profile.artistAffinity[artist]?.score, closeTo(-3.5, 0.001));
      expect(profile.tagWeights['摇滚']?.score, closeTo(-1.5, 0.001));
      expect(profile.recentPlayed[fp], nowMs);

      // Verify clamping: repeated dislikes clamp artistAffinity at -8.0 and tagWeights at -4.0
      for (var i = 0; i < 4; i++) {
        store.recordFeedback(
          track: track,
          fingerprint: fp,
          artist: artist,
          event: RoamFeedbackType.dislike,
          tags: const ['摇滚'],
          nowMs: nowMs + i + 1,
        );
      }
      final clampedLow = store.loadProfile();
      expect(clampedLow.artistAffinity[artist]?.score, closeTo(-8.0, 0.001));
      expect(clampedLow.tagWeights['摇滚']?.score, closeTo(-4.0, 0.001));

      // Verify other event deltas (like, complete, skipMid, skipEarly) & upper clamps
      final likeTrack = _track('wy_like', '心头好', '宝藏歌手');
      final likeArtist = TrackNormalizer.primaryArtist(likeTrack.singer);
      store.recordFeedback(
        track: likeTrack,
        fingerprint: '心头好|$likeArtist',
        artist: likeArtist,
        event: RoamFeedbackType.like,
        tags: const ['爵士'],
        nowMs: nowMs,
      );
      expect(store.loadProfile().artistAffinity[likeArtist]?.score, closeTo(2.2, 0.001));
      expect(store.loadProfile().tagWeights['爵士']?.score, closeTo(1.5, 0.001));

      store.recordFeedback(
        track: likeTrack,
        fingerprint: '心头好|$likeArtist',
        artist: likeArtist,
        event: RoamFeedbackType.skipMid,
        tags: const ['爵士'],
        nowMs: nowMs,
      );
      // skipMid: artist -0.25 (2.2 -> 1.95), tag delta 0 (stays 1.5)
      expect(store.loadProfile().artistAffinity[likeArtist]?.score, closeTo(1.95, 0.001));
      expect(store.loadProfile().tagWeights['爵士']?.score, closeTo(1.5, 0.001));

      store.recordFeedback(
        track: likeTrack,
        fingerprint: '心头好|$likeArtist',
        artist: likeArtist,
        event: RoamFeedbackType.complete,
        tags: const ['爵士'],
        nowMs: nowMs,
      );
      // complete: artist +0.9 (1.95 -> 2.85), tag +0.6 (1.5 -> 2.1)
      expect(store.loadProfile().artistAffinity[likeArtist]?.score, closeTo(2.85, 0.001));
      expect(store.loadProfile().tagWeights['爵士']?.score, closeTo(2.1, 0.001));

      store.recordFeedback(
        track: likeTrack,
        fingerprint: '心头好|$likeArtist',
        artist: likeArtist,
        event: RoamFeedbackType.skipEarly,
        tags: const ['爵士'],
        nowMs: nowMs,
      );
      // skipEarly: artist -1.2 (2.85 -> 1.65), tag -0.7 (2.1 -> 1.4)
      expect(store.loadProfile().artistAffinity[likeArtist]?.score, closeTo(1.65, 0.001));
      expect(store.loadProfile().tagWeights['爵士']?.score, closeTo(1.4, 0.001));

      // Upper clamps: repeated likes clamp artistAffinity at 12.0 and tagWeights at 10.0
      for (var i = 0; i < 8; i++) {
        store.recordFeedback(
          track: likeTrack,
          fingerprint: '心头好|$likeArtist',
          artist: likeArtist,
          event: RoamFeedbackType.like,
          tags: const ['爵士'],
          nowMs: nowMs,
        );
      }
      final clampedHigh = store.loadProfile();
      expect(clampedHigh.artistAffinity[likeArtist]?.score, closeTo(12.0, 0.001));
      expect(clampedHigh.tagWeights['爵士']?.score, closeTo(10.0, 0.001));

      // Verify events capped at 500 and recentPlayed (> 400 -> 350 newest)
      final seededEvents = [
        for (var i = 0; i < 500; i++)
          RoamEventRecord(
            ts: nowMs + i,
            fingerprint: 'old_$i|a',
            artist: 'a',
            event: RoamFeedbackType.complete,
          ),
      ];
      final seededRecent = <String, int>{
        for (var i = 0; i < 400; i++) 'recent_$i|a': nowMs + i,
      };
      store.saveProfile(
        RoamProfileData(
          events: seededEvents,
          recentPlayed: seededRecent,
        ),
      );

      final newestTrack = _track('wy_new', '最新曲', '新歌手');
      store.recordFeedback(
        track: newestTrack,
        fingerprint: 'newest_fp|新歌手',
        artist: '新歌手',
        event: RoamFeedbackType.complete,
        tags: const [],
        nowMs: nowMs + 1000,
      );

      final capped = store.loadProfile();
      expect(capped.events.length, 500);
      expect(capped.events.first.fingerprint, 'old_1|a');
      expect(capped.events.last.fingerprint, 'newest_fp|新歌手');

      expect(capped.recentPlayed.length, 350);
      expect(capped.recentPlayed.containsKey('newest_fp|新歌手'), isTrue);
      // Oldest 51 entries (recent_0..recent_50) evicted; newest 349 (recent_51..recent_399) + newest_fp kept
      expect(capped.recentPlayed.containsKey('recent_0|a'), isFalse);
      expect(capped.recentPlayed.containsKey('recent_50|a'), isFalse);
      expect(capped.recentPlayed.containsKey('recent_51|a'), isTrue);
      expect(capped.recentPlayed.containsKey('recent_399|a'), isTrue);
    });

    test('mergeDiscoveredTags re-reads latest profile so concurrent feedback is never overwritten (Defect #1)', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = RoamProfileStore(db: db);

      // 1. Load snapshot before simulated async network work
      final staleSnapshot = store.loadProfile();
      expect(staleSnapshot.events, isEmpty);

      // 2. Concurrent feedback arrives while batch fetch is in flight
      final likedTrack = _track('wy_liked', '心动曲', '喜欢的歌手');
      final likedFp = TrackNormalizer.trackFingerprint(likedTrack.name, likedTrack.singer);
      final likedArtist = TrackNormalizer.primaryArtist(likedTrack.singer);
      store.recordFeedback(
        track: likedTrack,
        fingerprint: likedFp,
        artist: likedArtist,
        event: RoamFeedbackType.like,
        tags: const ['独立'],
        nowMs: nowMs + 100,
      );

      // 3. Async batch finishes and merges discovered tags
      store.mergeDiscoveredTags(const {'民谣': 2}, nowMs + 200);

      // 4. Both concurrent feedback AND newly merged tags must exist
      final merged = store.loadProfile();
      expect(merged.events.length, 1);
      expect(merged.events.first.event, RoamFeedbackType.like);
      expect(merged.events.first.fingerprint, likedFp);
      expect(merged.artistAffinity[likedArtist]?.score, closeTo(2.2, 0.001));
      expect(merged.recentPlayed[likedFp], nowMs + 100);
      expect(merged.tagWeights['独立']?.score, closeTo(1.5, 0.001));
      expect(merged.tagWeights['民谣']?.score, closeTo(0.5, 0.001));

      // Verify per-batch increment cap at 1.0 (count * 0.25 capped at 1.0) and total cap at 8.0
      store.mergeDiscoveredTags(const {'民谣': 10}, nowMs + 200);
      expect(store.loadProfile().tagWeights['民谣']?.score, closeTo(1.5, 0.001));

      for (var i = 0; i < 8; i++) {
        store.mergeDiscoveredTags(const {'民谣': 4}, nowMs + 200);
      }
      expect(store.loadProfile().tagWeights['民谣']?.score, closeTo(8.0, 0.001));

      // After 30 days (one half-life), 8.0 decays to 4.0, +0.25 -> 4.25
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      store.mergeDiscoveredTags(const {'民谣': 1}, nowMs + 200 + thirtyDaysMs);
      expect(store.loadProfile().tagWeights['民谣']?.score, closeTo(4.25, 0.001));
    });

    test('savePreferredColdTags updates preferredColdTags without clobbering existing profile data', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = RoamProfileStore(db: db);

      final track = _track('wy_1', '晴天', '周杰伦');
      final fp = TrackNormalizer.trackFingerprint(track.name, track.singer);
      final artist = TrackNormalizer.primaryArtist(track.singer);
      store.recordFeedback(
        track: track,
        fingerprint: fp,
        artist: artist,
        event: RoamFeedbackType.like,
        tags: const ['华语'],
        nowMs: nowMs,
      );

      store.savePreferredColdTags(const ['民谣', '后摇']);

      final updated = store.loadProfile();
      expect(updated.preferredColdTags, ['民谣', '后摇']);
      expect(updated.events.length, 1);
      expect(updated.artistAffinity[artist]?.score, closeTo(2.2, 0.001));
      expect(updated.tagWeights['华语']?.score, closeTo(1.5, 0.001));
      expect(updated.recentPlayed[fp], nowMs);
    });

    test('buildProfileSummary reflects loved tracks, custom playlists, and profile events accurately', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);
      final store = RoamProfileStore(db: db);

      for (var i = 1; i <= 3; i++) {
        db.addTrackToPlaylist('love', _track('wy_love_$i', '收藏曲$i', '常听歌手$i'));
      }
      final customPl = db.createPlaylist('自定义歌单');
      db.addTrackToPlaylist(customPl.id, _track('wy_custom_1', '歌单曲1', '常听歌手1'));
      db.addTrackToPlaylist('last_played', _track('wy_recent_1', '最近听过', '常听歌手2'));

      store.savePreferredColdTags(const ['民谣', '电子']);
      store.recordFeedback(
        track: _track('wy_love_1', '收藏曲1', '常听歌手1'),
        fingerprint: TrackNormalizer.trackFingerprint('收藏曲1', '常听歌手1'),
        artist: TrackNormalizer.primaryArtist('常听歌手1'),
        event: RoamFeedbackType.like,
        tags: const ['民谣'],
        nowMs: nowMs,
      );
      store.recordFeedback(
        track: _track('wy_love_2', '收藏曲2', '常听歌手2'),
        fingerprint: TrackNormalizer.trackFingerprint('收藏曲2', '常听歌手2'),
        artist: TrackNormalizer.primaryArtist('常听歌手2'),
        event: RoamFeedbackType.complete,
        tags: const ['摇滚'],
        nowMs: nowMs,
      );
      store.recordFeedback(
        track: _track('wy_love_3', '收藏曲3', '常听歌手3'),
        fingerprint: TrackNormalizer.trackFingerprint('收藏曲3', '常听歌手3'),
        artist: TrackNormalizer.primaryArtist('常听歌手3'),
        event: RoamFeedbackType.skipEarly,
        tags: const ['摇滚'],
        nowMs: nowMs,
      );

      final summary = store.buildProfileSummary(nowMs: nowMs);
      expect(summary.hasTasteHistory, isTrue);
      expect(summary.libraryCount, 5);
      expect(summary.roamListenCount, 2); // like + complete only (skipEarly excluded)
      expect(summary.topTags, contains('民谣'));
      expect(summary.topArtists, contains('常听歌手1'));
      expect(summary.preferredColdTags, ['民谣', '电子']);
    });
  });

  group('RoamGraphCache & WyGraphClient', () {
    const baseNowMs = 1767000000000;
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

    MusicTrack richWyTrack(String musicId, String name, String singer, String wyArtistId) {
      return MusicTrack(
        id: 'wy:$musicId',
        name: name,
        singer: singer,
        source: 'wy',
        musicId: musicId,
        interval: '04:29',
        albumName: '专辑_$musicId',
        albumId: 'alb_$musicId',
        picUrl: 'https://p1.music.126.net/$musicId.jpg',
        qualities: const {
          AudioQuality.k128: TrackQualityMeta(sizeStr: '4.2MB'),
          AudioQuality.k320: TrackQualityMeta(),
          AudioQuality.flac: TrackQualityMeta(),
        },
        platformExtra: WyTrackExtra(
          songId: musicId,
          albumId: 'alb_$musicId',
          artistIds: [wyArtistId],
        ),
      );
    }

    test('persists all 5 bucket types across fresh RoamGraphCache instances via SQLite', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      var now = baseNowMs;
      final cache1 = RoamGraphCache(db: db, nowMs: () => now);

      final fp = TrackNormalizer.trackFingerprint('晴天', '周杰伦');
      const simiPlaylists = [
        WySimiPlaylist(id: 'pl_1', name: '华语精选', trackCount: 50),
        WySimiPlaylist(id: 'pl_2', name: '深夜民谣', trackCount: 32),
      ];
      const playlistDetail = WyPlaylistTrackIndex(
        id: 'pl_1',
        name: '华语精选',
        trackIds: ['101', '102', '103'],
        tags: ['华语', '民谣'],
      );
      final simiSongs = [
        richWyTrack('201', '七里香', '周杰伦', '6452'),
        richWyTrack('202', '夜曲', '周杰伦', '6452'),
      ];
      final artistTop = [
        richWyTrack('301', '稻香', '周杰伦', '6452'),
      ];

      cache1.setWyMapping(fp, const WySongMapping(wySongId: '186016', wyArtistId: '6452'));
      cache1.setSimiPlaylists('186016', simiPlaylists);
      cache1.setPlaylistTrackIds('pl_1', playlistDetail);
      cache1.setSimiSongs('186016', simiSongs);
      cache1.setArtistTop('6452', artistTop);

      // Fresh instance with empty L1 must hydrate exact data from SQLite L2
      final cache2 = RoamGraphCache(db: db, nowMs: () => now);

      final mapping = cache2.getWyMapping(fp);
      expect(mapping, isNotNull);
      expect(mapping!.wySongId, '186016');
      expect(mapping.wyArtistId, '6452');

      final gotPlaylists = cache2.getSimiPlaylists('186016');
      expect(gotPlaylists, equals(simiPlaylists));

      final gotPlaylistDetail = cache2.getPlaylistTrackIds('pl_1');
      expect(gotPlaylistDetail, isNotNull);
      expect(gotPlaylistDetail!.id, 'pl_1');
      expect(gotPlaylistDetail.name, '华语精选');
      expect(gotPlaylistDetail.trackIds, ['101', '102', '103']);
      expect(gotPlaylistDetail.tags, ['华语', '民谣']);

      final gotSimiSongs = cache2.getSimiSongs('186016');
      expect(gotSimiSongs, isNotNull);
      expect(gotSimiSongs!.length, 2);
      expect(gotSimiSongs.first.id, 'wy:201');
      expect(gotSimiSongs.first.name, '七里香');
      expect(gotSimiSongs.first.singer, '周杰伦');
      expect(gotSimiSongs.first.interval, '04:29');
      expect(gotSimiSongs.first.picUrl, 'https://p1.music.126.net/201.jpg');
      expect((gotSimiSongs.first.platformExtra as WyTrackExtra).primaryArtistId, '6452');
      expect(
        gotSimiSongs.first.qualities.keys,
        containsAll([AudioQuality.k128, AudioQuality.k320, AudioQuality.flac]),
      );
      expect(gotSimiSongs.first.qualities[AudioQuality.k128]?.sizeStr, '4.2MB');

      final gotArtistTop = cache2.getArtistTop('6452');
      expect(gotArtistTop, isNotNull);
      expect(gotArtistTop!.length, 1);
      expect(gotArtistTop.first.id, 'wy:301');
      expect((gotArtistTop.first.platformExtra as WyTrackExtra).primaryArtistId, '6452');
      expect(gotArtistTop.first.interval, '04:29');
      expect(gotArtistTop.first.picUrl, 'https://p1.music.126.net/301.jpg');
      expect(
        gotArtistTop.first.qualities.keys,
        containsAll([AudioQuality.k128, AudioQuality.k320, AudioQuality.flac]),
      );
    });

    test('expires graph buckets at 14d and wy_mapping at 30d while deleting stale SQLite rows', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      var now = baseNowMs;
      final cache = RoamGraphCache(db: db, nowMs: () => now);

      cache.setWyMapping('fp_1', const WySongMapping(wySongId: '100', wyArtistId: 'a_1'));
      cache.setSimiPlaylists(
        '100',
        const [WySimiPlaylist(id: 'p1', name: '歌单1', trackCount: 10)],
      );
      cache.setPlaylistTrackIds(
        'p1',
        const WyPlaylistTrackIndex(id: 'p1', name: '歌单1', trackIds: ['1'], tags: ['华语']),
      );
      cache.setSimiSongs('100', [richWyTrack('101', '歌1', '手1', 'a_1')]);
      cache.setArtistTop('a_1', [richWyTrack('102', '歌2', '手1', 'a_1')]);

      // Just before 14 days: everything valid
      now = baseNowMs + fourteenDaysMs - 1;
      expect(cache.getWyMapping('fp_1'), isNotNull);
      expect(cache.getSimiPlaylists('100'), isNotNull);
      expect(cache.getPlaylistTrackIds('p1'), isNotNull);
      expect(cache.getSimiSongs('100'), isNotNull);
      expect(cache.getArtistTop('a_1'), isNotNull);

      // At 14 days: 4 graph buckets expire and stale SQLite rows are deleted; wy_mapping still valid
      now = baseNowMs + fourteenDaysMs;
      expect(cache.getSimiPlaylists('100'), isNull);
      expect(cache.getPlaylistTrackIds('p1'), isNull);
      expect(cache.getSimiSongs('100'), isNull);
      expect(cache.getArtistTop('a_1'), isNull);
      expect(db.getRoamGraphCacheEntry('simi_playlists', '100'), isNull);
      expect(db.getRoamGraphCacheEntry('playlist_ids', 'p1'), isNull);
      expect(db.getRoamGraphCacheEntry('simi_songs', '100'), isNull);
      expect(db.getRoamGraphCacheEntry('artist_top', 'a_1'), isNull);

      // wy_mapping stays valid until 30 days
      now = baseNowMs + thirtyDaysMs - 1;
      expect(cache.getWyMapping('fp_1')?.wySongId, '100');
      expect(db.getRoamGraphCacheEntry('wy_mapping', 'fp_1'), isNotNull);

      // At 30 days: wy_mapping expires and SQLite row is deleted
      now = baseNowMs + thirtyDaysMs;
      expect(cache.getWyMapping('fp_1'), isNull);
      expect(db.getRoamGraphCacheEntry('wy_mapping', 'fp_1'), isNull);

      // Direct SQLite bulk pruning respects 14d graph TTL vs 30d mapping TTL
      db.putRoamGraphCacheEntry('simi_songs', 'bulk_s1', '[]', baseNowMs, maxEntries: 300);
      db.putRoamGraphCacheEntry('wy_mapping', 'bulk_m1', '{"wySongId":"1"}', baseNowMs, maxEntries: 600);
      db.pruneRoamGraphCache(
        nowMs: baseNowMs + fourteenDaysMs,
        mappingTtlMs: thirtyDaysMs,
        graphTtlMs: fourteenDaysMs,
      );
      expect(db.getRoamGraphCacheEntry('simi_songs', 'bulk_s1'), isNull);
      expect(db.getRoamGraphCacheEntry('wy_mapping', 'bulk_m1'), isNotNull);

      db.pruneRoamGraphCache(
        nowMs: baseNowMs + thirtyDaysMs,
        mappingTtlMs: thirtyDaysMs,
        graphTtlMs: fourteenDaysMs,
      );
      expect(db.getRoamGraphCacheEntry('wy_mapping', 'bulk_m1'), isNull);
    });

    test('enforces artist_top 200-entry bucket cap in both L1 memory and SQLite L2', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      var now = baseNowMs;
      final cache = RoamGraphCache(db: db, nowMs: () => now);

      for (var i = 0; i < 205; i++) {
        now = baseNowMs + i * 1000;
        cache.setArtistTop('artist_$i', [richWyTrack('s_$i', '歌$i', '歌手$i', 'artist_$i')]);
      }

      // Oldest 5 evicted from both L1 and SQLite L2
      for (var i = 0; i < 5; i++) {
        expect(cache.getArtistTop('artist_$i'), isNull);
        expect(db.getRoamGraphCacheEntry('artist_top', 'artist_$i'), isNull);
      }

      // Newest 200 retained in both L1 and fresh L2-backed instance
      final freshCache = RoamGraphCache(db: db, nowMs: () => now);
      for (var i = 5; i < 205; i++) {
        expect(cache.getArtistTop('artist_$i'), isNotNull);
        expect(db.getRoamGraphCacheEntry('artist_top', 'artist_$i'), isNotNull);
        expect(freshCache.getArtistTop('artist_$i')?.first.musicId, 's_$i');
      }
    });

    test('self-heals corrupt JSON in SQLite by returning null and deleting corrupt row (Review Focus #1)', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      db.putRoamGraphCacheEntry(
        'simi_songs',
        'bad_song_id',
        '<<<corrupt>>>',
        baseNowMs,
        maxEntries: 300,
      );
      expect(db.getRoamGraphCacheEntry('simi_songs', 'bad_song_id'), isNotNull);

      final cache = RoamGraphCache(db: db, nowMs: () => baseNowMs + 1000);
      expect(cache.getSimiSongs('bad_song_id'), isNull);
      expect(db.getRoamGraphCacheEntry('simi_songs', 'bad_song_id'), isNull);
    });

    test('self-heals malformed JSON shapes in simi_songs and simi_playlists by returning null and deleting rows', () {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      db.putRoamGraphCacheEntry(
        'simi_songs',
        'malformed_song',
        '[{"foo":"bar"}]',
        baseNowMs,
        maxEntries: 300,
      );
      db.putRoamGraphCacheEntry(
        'simi_playlists',
        'malformed_pl',
        '[{"foo":"bar"}]',
        baseNowMs,
        maxEntries: 300,
      );
      expect(db.getRoamGraphCacheEntry('simi_songs', 'malformed_song'), isNotNull);
      expect(db.getRoamGraphCacheEntry('simi_playlists', 'malformed_pl'), isNotNull);

      final cache = RoamGraphCache(db: db, nowMs: () => baseNowMs + 1000);
      expect(cache.getSimiSongs('malformed_song'), isNull);
      expect(cache.getSimiPlaylists('malformed_pl'), isNull);
      expect(db.getRoamGraphCacheEntry('simi_songs', 'malformed_song'), isNull);
      expect(db.getRoamGraphCacheEntry('simi_playlists', 'malformed_pl'), isNull);
    });

    test('works as pure in-memory fallback with TTL and cap enforcement and zero pending timers', () {
      var now = baseNowMs;
      final cache = RoamGraphCache(nowMs: () => now);

      for (var i = 0; i < 205; i++) {
        now = baseNowMs + i * 1000;
        cache.setArtistTop('mem_artist_$i', [richWyTrack('ms_$i', '内存歌$i', '歌手$i', 'mem_artist_$i')]);
      }

      expect(cache.getArtistTop('mem_artist_0'), isNull);
      expect(cache.getArtistTop('mem_artist_4'), isNull);
      expect(cache.getArtistTop('mem_artist_5')?.first.musicId, 'ms_5');
      expect(cache.getArtistTop('mem_artist_204')?.first.musicId, 'ms_204');

      // Advance past 14d from last write -> expires cleanly
      now = baseNowMs + 204 * 1000 + fourteenDaysMs;
      expect(cache.getArtistTop('mem_artist_204'), isNull);
    });

    test('WyGraphClient serves all 5 cached operations without issuing any Dio HTTP requests', () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      final preCache = RoamGraphCache(db: db);
      final txTrack = _track('tx_99', '晴天', '周杰伦', source: 'tx', musicId: 'tx_99');
      final fp = TrackNormalizer.trackFingerprint(txTrack.name, txTrack.singer);

      preCache.setWyMapping(fp, const WySongMapping(wySongId: '186016', wyArtistId: '6452'));
      preCache.setSimiPlaylists(
        '186016',
        const [WySimiPlaylist(id: 'pl_9', name: '缓存歌单', trackCount: 25)],
      );
      preCache.setPlaylistTrackIds(
        'pl_9',
        const WyPlaylistTrackIndex(id: 'pl_9', name: '缓存歌单', trackIds: ['11', '22'], tags: ['华语']),
      );
      preCache.setSimiSongs('186016', [richWyTrack('211', '缓存相似曲', '周杰伦', '6452')]);
      preCache.setArtistTop('6452', [richWyTrack('311', '缓存热门曲', '周杰伦', '6452')]);

      var httpRequests = 0;
      final guardedDio = Dio()
        ..interceptors.add(
          InterceptorsWrapper(
            onRequest: (options, handler) {
              httpRequests++;
              throw StateError('Unexpected HTTP request to ${options.uri}');
            },
          ),
        );

      final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
      final client = WyGraphClient(catalog: catalog, dio: guardedDio, db: db);

      final resolved = await client.resolveWySong(txTrack);
      expect(resolved, isNotNull);
      expect(resolved!.wySongId, '186016');
      expect(resolved.wyArtistId, '6452');

      final simiPlaylists = await client.getSimiPlaylists('186016');
      expect(simiPlaylists.length, 1);
      expect(simiPlaylists.first.id, 'pl_9');
      expect(simiPlaylists.first.name, '缓存歌单');

      final playlistIds = await client.getPlaylistTrackIds('pl_9');
      expect(playlistIds, isNotNull);
      expect(playlistIds!.trackIds, ['11', '22']);
      expect(playlistIds.tags, ['华语']);

      final simiSongs = await client.getSimiSongs('186016');
      expect(simiSongs.length, 1);
      expect(simiSongs.first.musicId, '211');
      expect((simiSongs.first.platformExtra as WyTrackExtra).primaryArtistId, '6452');

      final artistTop = await client.getArtistTopSongs('6452');
      expect(artistTop.length, 1);
      expect(artistTop.first.musicId, '311');
      expect((artistTop.first.platformExtra as WyTrackExtra).primaryArtistId, '6452');

      expect(httpRequests, 0);
    });
  });

  group('RoamCandidateFetcher & RoamEngine', () {
    const nowMs = 1767000000000;

    test('RoamCandidateFetcher sets degraded and handles hot-chart fallback errors gracefully',
        () async {
      final catalog = _FailingHotChartCatalog(shouldThrow: true);
      final graphClient = _EmptyWyGraphClient(catalog: catalog);
      final fetcher = RoamCandidateFetcher(graphClient: graphClient);

      final result = await fetcher.fetchCandidates(
        mode: RoamMode.defaultMode,
        anchorSeeds: [
          WeightedSeed(
            track: _track('wy_1', '锚点曲', '锚点歌手', musicId: '1'),
            fingerprint: TrackNormalizer.trackFingerprint('锚点曲', '锚点歌手'),
            artist: TrackNormalizer.primaryArtist('锚点歌手'),
            weight: 4.0,
          ),
        ],
        weightedSeeds: const [],
        libraryFingerprints: const {},
        recentPlayedMap: const {},
        profile: const RoamProfileData(),
        session: RoamSessionAffinityState(),
        coldStartTags: const ['民谣'],
        batchSize: 14,
        nowMs: nowMs,
      );

      expect(result.degraded, isTrue);
      expect(result.candidates, isEmpty);
      expect(catalog.topSongsCalls, 1);
      expect(catalog.lastSource, 'wy');
      expect(catalog.lastBoardId, '3778678');

      // When hot-chart fallback succeeds, candidates are populated under coldStart while staying degraded
      final okCatalog = _FailingHotChartCatalog(
        shouldThrow: false,
        fallbackTracks: [
          _track('wy_h1', '热榜歌1', '热榜歌手1', musicId: 'h1'),
          _track('wy_h2', '热榜歌2', '热榜歌手2', musicId: 'h2'),
        ],
      );
      final okFetcher = RoamCandidateFetcher(
        graphClient: _EmptyWyGraphClient(catalog: okCatalog),
      );
      final okResult = await okFetcher.fetchCandidates(
        mode: RoamMode.defaultMode,
        anchorSeeds: const [],
        weightedSeeds: const [],
        libraryFingerprints: const {},
        recentPlayedMap: const {},
        profile: const RoamProfileData(),
        session: RoamSessionAffinityState(),
        coldStartTags: const ['民谣'],
        batchSize: 14,
        nowMs: nowMs,
      );

      expect(okResult.degraded, isTrue);
      expect(okResult.candidates.length, 2);
      expect(okResult.candidates.every((c) => c.reason.route == RoamRouteKind.coldStart), isTrue);
      expect(okResult.candidates.every((c) => c.reason.label == '热门精选'), isTrue);
    });

    test('concurrent feedback during suspended start() is preserved when learnedTags merge (Defect #1)',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      for (var i = 1; i <= 3; i++) {
        db.addTrackToPlaylist(
          'love',
          _track('wy_seed_$i', '喜欢种子$i', '种子歌手$i', musicId: '100$i'),
        );
      }

      final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
      final gate = Completer<void>();
      final entered = Completer<void>();
      final graphClient = _SuspendingWyGraphClient(
        catalog: catalog,
        simiPlaylistsGate: gate,
        simiPlaylistsEntered: entered,
        discoveredTags: const ['夜晚', '爵士'],
      );
      final engine = RoamEngine(
        db: db,
        graphClient: graphClient,
        rng: Random(7),
        nowMs: () => nowMs,
      );

      final startFuture = engine.start(mode: RoamMode.defaultMode);
      await entered.future;

      final likedTrack = _track('wy_fb_like', '并发喜欢曲', '喜欢歌手A', musicId: '8001');
      final dislikedTrack = _track('wy_fb_dis', '并发屏蔽曲', '屏蔽歌手B', musicId: '8002');
      engine.feedback(
        sessionId: 'concurrent_sid',
        track: likedTrack,
        event: RoamFeedbackType.like,
        tags: const ['民谣'],
      );
      engine.feedback(
        sessionId: 'concurrent_sid',
        track: dislikedTrack,
        event: RoamFeedbackType.dislike,
        tags: const ['摇滚'],
      );

      gate.complete();
      final batch = await startFuture;
      expect(batch.tracks, isNotEmpty);

      final persisted = RoamProfileStore(db: db).loadProfile();
      expect(
        persisted.events.any(
          (e) =>
              e.event == RoamFeedbackType.like &&
              e.fingerprint == TrackNormalizer.trackFingerprint('并发喜欢曲', '喜欢歌手A'),
        ),
        isTrue,
      );
      expect(
        persisted.events.any(
          (e) =>
              e.event == RoamFeedbackType.dislike &&
              e.fingerprint == TrackNormalizer.trackFingerprint('并发屏蔽曲', '屏蔽歌手B'),
        ),
        isTrue,
      );
      expect(
        db.getDislikeList().any(
          (r) => r.fingerprint == TrackNormalizer.trackFingerprint('并发屏蔽曲', '屏蔽歌手B'),
        ),
        isTrue,
      );
      expect(persisted.tagWeights['民谣']?.score, greaterThan(0));
      expect(persisted.tagWeights['摇滚']?.score, lessThan(0));
      expect(persisted.tagWeights['夜晚']?.score, greaterThan(0));
      expect(persisted.tagWeights['爵士']?.score, greaterThan(0));
    });

    test('nextBatch recovers unknown session preserving sessionId, excludes, batchSize, and max-8 cap (Defect #5)',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
      final graphClient = _TagRichWyGraphClient(
        catalog: catalog,
        tracks: [
          _track('wy_excl', '排除曲', '排除歌手', musicId: '9000'),
          for (var i = 1; i <= 10; i++)
            _track('wy_rec_$i', '恢复曲$i', '恢复歌手$i', musicId: '${9000 + i}'),
        ],
      );
      final engine = RoamEngine(
        db: db,
        graphClient: graphClient,
        rng: Random(13),
        nowMs: () => nowMs,
      );

      final recovered = await engine.nextBatch(
        sessionId: 'missing_sid',
        excludeFingerprints: const ['排除曲|排除歌手'],
        batchSize: 5,
      );

      expect(recovered.sessionId, 'missing_sid');
      expect(recovered.tracks.length, lessThanOrEqualTo(5));
      expect(recovered.tracks.length, 5);
      expect(
        recovered.tracks.any(
          (item) => TrackNormalizer.trackFingerprint(item.track.name, item.track.singer) == '排除曲|排除歌手',
        ),
        isFalse,
      );

      // Recovering 9 more distinct sessions enforces max-8 session eviction
      for (var i = 0; i < 9; i++) {
        final resp = await engine.nextBatch(sessionId: 'extra_sid_$i', batchSize: 2);
        expect(resp.sessionId, 'extra_sid_$i');
      }
      expect(engine.debugSessionBatchMapCounts('missing_sid'), isNull);
      expect(engine.debugSessionBatchMapCounts('extra_sid_0'), isNull);
      expect(engine.debugSessionBatchMapCounts('extra_sid_1'), isNotNull);
      expect(engine.debugSessionBatchMapCounts('extra_sid_8'), isNotNull);
    });

    test('feedback session hygiene: skipMid resets streak, playError skips SQLite, batch maps bounded <=200 trimmed to 150 (Defect #4)',
        () async {
      final db = MobileDatabase.open(':memory:');
      addTearDown(db.close);

      final catalog = CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
      final graphClient = _EmptyWyGraphClient(catalog: catalog);
      final fetcher = _CountingCandidateFetcher(graphClient: graphClient);
      final engine = RoamEngine(
        db: db,
        graphClient: graphClient,
        candidateFetcher: fetcher,
        rng: Random(19),
        nowMs: () => nowMs,
      );

      final firstBatch = await engine.start(mode: RoamMode.defaultMode);
      final sid = firstBatch.sessionId;
      expect(firstBatch.tracks.length, 14);
      final untouchedOldestTrack = firstBatch.tracks[5].track;
      final untouchedOldestTag = firstBatch.tracks[5].reason.tags.first;

      // skipEarly -> skipMid -> skipEarly must NOT pivot
      final r1 = engine.feedback(
        sessionId: sid,
        track: firstBatch.tracks[0].track,
        event: RoamFeedbackType.skipEarly,
      );
      expect(r1.shouldRefreshUpcoming, isFalse);
      expect(r1.consecutiveEarlySkips, 1);

      final r2 = engine.feedback(
        sessionId: sid,
        track: firstBatch.tracks[1].track,
        event: RoamFeedbackType.skipMid,
      );
      expect(r2.shouldRefreshUpcoming, isFalse);
      expect(r2.consecutiveEarlySkips, 0);

      final r3 = engine.feedback(
        sessionId: sid,
        track: firstBatch.tracks[2].track,
        event: RoamFeedbackType.skipEarly,
      );
      expect(r3.shouldRefreshUpcoming, isFalse);
      expect(r3.consecutiveEarlySkips, 1);

      // playError must not write to SQLite profile
      final rawProfileBeforeError = db.getSetting('roam_profile_v1');
      final rErr = engine.feedback(
        sessionId: sid,
        track: firstBatch.tracks[3].track,
        event: RoamFeedbackType.playError,
      );
      expect(rErr.shouldRefreshUpcoming, isFalse);
      expect(rErr.consecutiveEarlySkips, 1);
      expect(db.getSetting('roam_profile_v1'), rawProfileBeforeError);

      // Repeated batches keep lastBatchPlaylistIds & lastBatchTags bounded (<=200, trimmed to 150)
      RoamBatchResponse latestBatch = firstBatch;
      var sawTrimTo150 = false;
      for (var i = 0; i < 12; i++) {
        latestBatch = await engine.nextBatch(sessionId: sid, batchSize: 20);
        final counts = engine.debugSessionBatchMapCounts(sid)!;
        expect(counts.playlistIds, lessThanOrEqualTo(200));
        expect(counts.tags, lessThanOrEqualTo(200));
        if (counts.playlistIds == 150 && counts.tags == 150) {
          sawTrimTo150 = true;
        }
      }
      expect(sawTrimTo150, isTrue);

      // Behavioral verification of map trimming: oldest track's cached tag was evicted, newest retained
      final newestTrack = latestBatch.tracks.last.track;
      final newestTag = latestBatch.tracks.last.reason.tags.first;
      engine.feedback(sessionId: sid, track: untouchedOldestTrack, event: RoamFeedbackType.like);
      engine.feedback(sessionId: sid, track: newestTrack, event: RoamFeedbackType.like);

      final persisted = RoamProfileStore(db: db).loadProfile();
      expect(persisted.tagWeights.containsKey(untouchedOldestTag), isFalse);
      expect(persisted.tagWeights[newestTag]?.score, greaterThan(0));
    });
  });

  group('RoamTelemetryTracker', () {
    PlayerSnapshot roamSnap(
      MusicTrack? track, {
      Duration position = Duration.zero,
      Duration duration = Duration.zero,
      bool isPlaying = true,
      String? queueContextId = 'roam:default:sess1234',
      PlaybackResolveStatus resolveStatus = const PlaybackResolveStatus(),
    }) {
      return PlayerSnapshot(
        queue: track != null ? [track] : const [],
        currentIndex: track != null ? 0 : -1,
        queueContextId: queueContextId,
        isPlaying: isPlaying,
        position: position,
        duration: duration,
        resolveStatus: resolveStatus,
      );
    }

    test('accumulates playing deltas (0 < delta < 3.0s), emits complete once at >= 80%, never double-reports', () {
      final tracker = RoamTelemetryTracker();
      final t1 = _track('t1', '晴天', '周杰伦');
      const dur = Duration(seconds: 100);

      expect(
        tracker.onSnapshot(
          roamSnap(t1, position: Duration.zero, duration: dur),
          hasActiveSession: true,
        ),
        isEmpty,
      );

      // Paused movement must not accumulate listened time
      expect(
        tracker.onSnapshot(
          roamSnap(t1, position: const Duration(seconds: 1), duration: dur, isPlaying: false),
          hasActiveSession: true,
        ),
        isEmpty,
      );

      // Advance 79s of playing time in 1s increments (from 1s to 80s -> listened = 79s)
      for (var sec = 2; sec <= 80; sec++) {
        final events = tracker.onSnapshot(
          roamSnap(t1, position: Duration(seconds: sec), duration: dur),
          hasActiveSession: true,
        );
        expect(events, isEmpty, reason: 'should not complete at listened=${sec - 1}s');
      }

      // Reaching 80s listened (ratio == 0.80) emits complete once
      final completed = tracker.onSnapshot(
        roamSnap(t1, position: const Duration(seconds: 81), duration: dur),
        hasActiveSession: true,
      );
      expect(completed.length, 1);
      expect(completed.single.track.id, 'wy:t1');
      expect(completed.single.event, RoamFeedbackType.complete);

      // Further ticks and flushCurrent do not double-report
      expect(
        tracker.onSnapshot(
          roamSnap(t1, position: const Duration(seconds: 82), duration: dur),
          hasActiveSession: true,
        ),
        isEmpty,
      );
      expect(tracker.flushCurrent(), isNull);
    });

    test('guards against seek jumps >= 3.0s and handles unknown duration thresholds (Review Focus #2)', () {
      // 1. Seek jump from 2s to 95s (delta == 93s >= 3.0s) must NOT add 93s
      final tracker = RoamTelemetryTracker();
      final tSeek = _track('t_seek', '稻香', '周杰伦');
      const dur = Duration(seconds: 100);

      expect(
        tracker.onSnapshot(
          roamSnap(tSeek, position: Duration.zero, duration: dur),
          hasActiveSession: true,
        ),
        isEmpty,
      );
      for (var sec = 1; sec <= 2; sec++) {
        expect(
          tracker.onSnapshot(
            roamSnap(tSeek, position: Duration(seconds: sec), duration: dur),
            hasActiveSession: true,
          ),
          isEmpty,
        );
      }

      // Seek jump 2s -> 95s (delta 93s >= 3.0s)
      expect(
        tracker.onSnapshot(
          roamSnap(tSeek, position: const Duration(seconds: 95), duration: dur),
          hasActiveSession: true,
        ),
        isEmpty,
      );
      // Boundary delta == 3.0s (95s -> 98s) must also be ignored
      expect(
        tracker.onSnapshot(
          roamSnap(tSeek, position: const Duration(seconds: 98), duration: dur),
          hasActiveSession: true,
        ),
        isEmpty,
      );
      final flushedSeek = tracker.flushCurrent();
      expect(flushedSeek, isNotNull);
      expect(flushedSeek!.track.id, 'wy:t_seek');
      expect(flushedSeek.event, RoamFeedbackType.skipEarly);

      // 2. Unknown duration (Duration.zero): steady 1s ticks complete at 90s
      final unknownTracker = RoamTelemetryTracker();
      final tUnknownComplete = _track('t_u1', '未知时长完播', '歌手A');
      expect(
        unknownTracker.onSnapshot(
          roamSnap(tUnknownComplete, position: Duration.zero, duration: Duration.zero),
          hasActiveSession: true,
        ),
        isEmpty,
      );
      for (var sec = 1; sec <= 89; sec++) {
        expect(
          unknownTracker.onSnapshot(
            roamSnap(tUnknownComplete, position: Duration(seconds: sec), duration: Duration.zero),
            hasActiveSession: true,
          ),
          isEmpty,
        );
      }
      final uCompleted = unknownTracker.onSnapshot(
        roamSnap(tUnknownComplete, position: const Duration(seconds: 90), duration: Duration.zero),
        hasActiveSession: true,
      );
      expect(uCompleted.length, 1);
      expect(uCompleted.single.track.id, 'wy:t_u1');
      expect(uCompleted.single.event, RoamFeedbackType.complete);

      // 3. Unknown duration: switching at 10s flushes skipEarly; switching at 20s flushes skipMid
      final tEarly = _track('t_u2', '未知早切', '歌手B');
      final tMid = _track('t_u3', '未知中切', '歌手C');
      final tNext = _track('t_u4', '下一首', '歌手D');

      expect(
        unknownTracker.onSnapshot(
          roamSnap(tEarly, position: Duration.zero, duration: Duration.zero),
          hasActiveSession: true,
        ),
        isEmpty, // tUnknownComplete was already reported
      );
      for (var sec = 1; sec <= 10; sec++) {
        expect(
          unknownTracker.onSnapshot(
            roamSnap(tEarly, position: Duration(seconds: sec), duration: Duration.zero),
            hasActiveSession: true,
          ),
          isEmpty,
        );
      }
      final switchedFromEarly = unknownTracker.onSnapshot(
        roamSnap(tMid, position: Duration.zero, duration: Duration.zero),
        hasActiveSession: true,
      );
      expect(switchedFromEarly.length, 1);
      expect(switchedFromEarly.single.track.id, 'wy:t_u2');
      expect(switchedFromEarly.single.event, RoamFeedbackType.skipEarly);

      for (var sec = 1; sec <= 20; sec++) {
        expect(
          unknownTracker.onSnapshot(
            roamSnap(tMid, position: Duration(seconds: sec), duration: Duration.zero),
            hasActiveSession: true,
          ),
          isEmpty,
        );
      }
      final switchedFromMid = unknownTracker.onSnapshot(
        roamSnap(tNext, position: Duration.zero, duration: Duration.zero),
        hasActiveSession: true,
      );
      expect(switchedFromMid.length, 1);
      expect(switchedFromMid.single.track.id, 'wy:t_u3');
      expect(switchedFromMid.single.event, RoamFeedbackType.skipMid);
    });

    test('emits playError once when resolveStatus.stage == error', () {
      final tracker = RoamTelemetryTracker();
      final tErr = _track('t_err', '无法解析的歌', '歌手E');

      expect(
        tracker.onSnapshot(
          roamSnap(
            tErr,
            resolveStatus: const PlaybackResolveStatus(stage: ResolveStage.resolving),
          ),
          hasActiveSession: true,
        ),
        isEmpty,
      );

      final errEvents = tracker.onSnapshot(
        roamSnap(
          tErr,
          resolveStatus: const PlaybackResolveStatus(stage: ResolveStage.error, error: 'no source'),
        ),
        hasActiveSession: true,
      );
      expect(errEvents.length, 1);
      expect(errEvents.single.track.id, 'wy:t_err');
      expect(errEvents.single.event, RoamFeedbackType.playError);

      // Repeated error snapshot or flush must not double-report
      expect(
        tracker.onSnapshot(
          roamSnap(
            tErr,
            resolveStatus: const PlaybackResolveStatus(stage: ResolveStage.error, error: 'no source'),
          ),
          hasActiveSession: true,
        ),
        isEmpty,
      );
      expect(tracker.flushCurrent(), isNull);
    });

    test('switching tracks flushes previous unreported track and resets counters for new track', () {
      final tracker = RoamTelemetryTracker();
      final t1 = _track('t_sw1', '早切曲', '歌手1');
      final t2 = _track('t_sw2', '中切曲', '歌手2');
      final t3 = _track('t_sw3', '短歌四分之一以上', '歌手3');
      final t4 = _track('t_sw4', '新歌重置', '歌手4');

      // t1: 10s of 200s (listened < 15 && ratio < 0.25) -> skipEarly
      tracker.onSnapshot(
        roamSnap(t1, position: Duration.zero, duration: const Duration(seconds: 200)),
        hasActiveSession: true,
      );
      for (var sec = 1; sec <= 10; sec++) {
        tracker.onSnapshot(
          roamSnap(t1, position: Duration(seconds: sec), duration: const Duration(seconds: 200)),
          hasActiveSession: true,
        );
      }

      final flush1 = tracker.onSnapshot(
        roamSnap(t2, position: Duration.zero, duration: const Duration(seconds: 200)),
        hasActiveSession: true,
      );
      expect(flush1.length, 1);
      expect(flush1.single.track.id, 'wy:t_sw1');
      expect(flush1.single.event, RoamFeedbackType.skipEarly);

      // t2: 20s of 200s (listened >= 15) -> skipMid
      for (var sec = 1; sec <= 20; sec++) {
        tracker.onSnapshot(
          roamSnap(t2, position: Duration(seconds: sec), duration: const Duration(seconds: 200)),
          hasActiveSession: true,
        );
      }
      final flush2 = tracker.onSnapshot(
        roamSnap(t3, position: Duration.zero, duration: const Duration(seconds: 40)),
        hasActiveSession: true,
      );
      expect(flush2.length, 1);
      expect(flush2.single.track.id, 'wy:t_sw2');
      expect(flush2.single.event, RoamFeedbackType.skipMid);

      // t3: 12s of 40s (listened < 15, but ratio == 0.30 >= 0.25) -> skipMid
      for (var sec = 1; sec <= 12; sec++) {
        tracker.onSnapshot(
          roamSnap(t3, position: Duration(seconds: sec), duration: const Duration(seconds: 40)),
          hasActiveSession: true,
        );
      }
      final flush3 = tracker.onSnapshot(
        roamSnap(t4, position: Duration.zero, duration: const Duration(seconds: 40)),
        hasActiveSession: true,
      );
      expect(flush3.length, 1);
      expect(flush3.single.track.id, 'wy:t_sw3');
      expect(flush3.single.event, RoamFeedbackType.skipMid);

      // t4 counter was reset to 0: only 1s listened -> skipEarly
      tracker.onSnapshot(
        roamSnap(t4, position: const Duration(seconds: 1), duration: const Duration(seconds: 40)),
        hasActiveSession: true,
      );
      final flush4 = tracker.flushCurrent();
      expect(flush4, isNotNull);
      expect(flush4!.track.id, 'wy:t_sw4');
      expect(flush4.event, RoamFeedbackType.skipEarly);
    });

    test('markReported prevents subsequent flushCurrent and track-switch flush from double-reporting', () {
      final tracker = RoamTelemetryTracker();
      final t1 = _track('t_mr1', '已喜欢曲', '歌手1');
      final t2 = _track('t_mr2', '后续曲', '歌手2');

      tracker.onSnapshot(
        roamSnap(t1, position: Duration.zero, duration: const Duration(seconds: 100)),
        hasActiveSession: true,
      );
      tracker.onSnapshot(
        roamSnap(t1, position: const Duration(seconds: 2), duration: const Duration(seconds: 100)),
        hasActiveSession: true,
      );

      tracker.markReported();
      expect(tracker.flushCurrent(), isNull);

      // Switching to t2 must not emit any flush for t1
      expect(
        tracker.onSnapshot(
          roamSnap(t2, position: Duration.zero, duration: const Duration(seconds: 100)),
          hasActiveSession: true,
        ),
        isEmpty,
      );

      // t2 itself is still tracked normally
      tracker.onSnapshot(
        roamSnap(t2, position: const Duration(seconds: 2), duration: const Duration(seconds: 100)),
        hasActiveSession: true,
      );
      final t2Flush = tracker.flushCurrent();
      expect(t2Flush, isNotNull);
      expect(t2Flush!.track.id, 'wy:t_mr2');
      expect(t2Flush.event, RoamFeedbackType.skipEarly);
    });

    test('resets and emits empty list when isRoamActive is false or hasActiveSession is false', () {
      final tracker = RoamTelemetryTracker();
      final t1 = _track('t_rst1', '切出漫游曲', '歌手1');

      tracker.onSnapshot(
        roamSnap(t1, position: Duration.zero, duration: const Duration(seconds: 100)),
        hasActiveSession: true,
      );
      tracker.onSnapshot(
        roamSnap(t1, position: const Duration(seconds: 2), duration: const Duration(seconds: 100)),
        hasActiveSession: true,
      );

      // Non-roam context resets state and emits nothing
      expect(
        tracker.onSnapshot(
          roamSnap(
            t1,
            position: const Duration(seconds: 3),
            duration: const Duration(seconds: 100),
            queueContextId: 'playlist:love',
          ),
          hasActiveSession: true,
        ),
        isEmpty,
      );
      expect(tracker.flushCurrent(), isNull);

      // Re-track, then drop active session
      tracker.onSnapshot(
        roamSnap(t1, position: Duration.zero, duration: const Duration(seconds: 100)),
        hasActiveSession: true,
      );
      tracker.onSnapshot(
        roamSnap(t1, position: const Duration(seconds: 2), duration: const Duration(seconds: 100)),
        hasActiveSession: true,
      );
      expect(
        tracker.onSnapshot(
          roamSnap(t1, position: const Duration(seconds: 3), duration: const Duration(seconds: 100)),
          hasActiveSession: false,
        ),
        isEmpty,
      );
      expect(tracker.flushCurrent(), isNull);
    });
  });

  group('RoamPrewarmCoordinator', () {
    RoamBatchResponse makeBatch(String sessionId, RoamMode mode, List<MusicTrack> tracks) {
      return RoamBatchResponse(
        sessionId: sessionId,
        mode: mode,
        tracks: tracks
            .map(
              (t) => RoamTrackItem(
                track: t,
                reason: const RoamTrackReason(route: RoamRouteKind.cooccur, label: '共现推荐'),
                score: 5.0,
              ),
            )
            .toList(),
        seedSummary: '测试摘要',
      );
    }

    test('keyFor sorts tags canonically without mutating caller list', () {
      final coordinator = RoamPrewarmCoordinator(
        startBatch: (_, _) async => makeBatch('s0', RoamMode.defaultMode, const []),
        prefetchTracks: (_) {},
        canPrewarm: () => true,
      );
      addTearDown(coordinator.dispose);

      final tagsA = ['民谣', '华语'];
      final tagsB = ['华语', '民谣'];
      expect(
        coordinator.keyFor(RoamMode.defaultMode, tagsA),
        equals(coordinator.keyFor(RoamMode.defaultMode, tagsB)),
      );
      expect(tagsA, equals(['民谣', '华语']));
      expect(
        coordinator.keyFor(RoamMode.explore, tagsA),
        isNot(equals(coordinator.keyFor(RoamMode.defaultMode, tagsA))),
      );
    });

    test('prewarmIfIdle caches batch, calls prefetchTracks, consumes once, and skips duplicate calls within TTL', () async {
      var now = DateTime(2026, 12, 30, 12, 0);
      var startCalls = 0;
      final prefetched = <List<MusicTrack>>[];
      var canPrewarmFlag = true;

      final coordinator = RoamPrewarmCoordinator(
        startBatch: (mode, tags) async {
          startCalls++;
          return makeBatch('sess_$startCalls', mode, [
            _track('pw_1_$startCalls', '预热曲1', '歌手1'),
            _track('pw_2_$startCalls', '预热曲2', '歌手2'),
          ]);
        },
        prefetchTracks: prefetched.add,
        canPrewarm: () => canPrewarmFlag,
        now: () => now,
      );
      addTearDown(coordinator.dispose);

      // Blocked when canPrewarm returns false
      canPrewarmFlag = false;
      await coordinator.prewarmIfIdle(mode: RoamMode.defaultMode, coldTags: const ['民谣', '华语']);
      expect(startCalls, 0);
      expect(prefetched, isEmpty);

      // Active prewarm caches and prefetches
      canPrewarmFlag = true;
      await coordinator.prewarmIfIdle(mode: RoamMode.defaultMode, coldTags: const ['民谣', '华语']);
      expect(startCalls, 1);
      expect(prefetched.length, 1);
      expect(prefetched.single.map((t) => t.id).toList(), ['wy:pw_1_1', 'wy:pw_2_1']);

      // Re-invoking within 15-min TTL with equivalent tag set skips duplicate network call
      now = now.add(const Duration(minutes: 10));
      await coordinator.prewarmIfIdle(mode: RoamMode.defaultMode, coldTags: const ['华语', '民谣']);
      expect(startCalls, 1);
      expect(prefetched.length, 1);

      // consumeIfFresh returns cached batch once and clears cache
      final consumed = coordinator.consumeIfFresh(
        mode: RoamMode.defaultMode,
        coldTags: const ['华语', '民谣'],
      );
      expect(consumed, isNotNull);
      expect(consumed!.sessionId, 'sess_1');
      expect(
        coordinator.consumeIfFresh(mode: RoamMode.defaultMode, coldTags: const ['华语', '民谣']),
        isNull,
      );

      // After consume, prewarmIfIdle fetches again; invalidate clears cached batch
      await coordinator.prewarmIfIdle(mode: RoamMode.defaultMode, coldTags: const ['华语', '民谣']);
      expect(startCalls, 2);
      coordinator.invalidate();
      expect(
        coordinator.consumeIfFresh(mode: RoamMode.defaultMode, coldTags: const ['华语', '民谣']),
        isNull,
      );
    });

    test('advancing clock past 15-minute TTL invalidates consumeIfFresh and triggers re-fetch', () async {
      var now = DateTime(2026, 12, 30, 12, 0);
      var startCalls = 0;

      final coordinator = RoamPrewarmCoordinator(
        startBatch: (mode, tags) async {
          startCalls++;
          return makeBatch('ttl_$startCalls', mode, [_track('ttl_t_$startCalls', '曲$startCalls', '歌手')]);
        },
        prefetchTracks: (_) {},
        canPrewarm: () => true,
        now: () => now,
      );
      addTearDown(coordinator.dispose);

      await coordinator.prewarmIfIdle(mode: RoamMode.explore, coldTags: const ['摇滚']);
      expect(startCalls, 1);

      // Still fresh at 14m59s
      now = now.add(const Duration(minutes: 14, seconds: 59));
      await coordinator.prewarmIfIdle(mode: RoamMode.explore, coldTags: const ['摇滚']);
      expect(startCalls, 1);

      // Past 15m TTL: consumeIfFresh returns null and prewarmIfIdle re-fetches
      now = now.add(const Duration(seconds: 2));
      expect(
        coordinator.consumeIfFresh(mode: RoamMode.explore, coldTags: const ['摇滚']),
        isNull,
      );

      await coordinator.prewarmIfIdle(mode: RoamMode.explore, coldTags: const ['摇滚']);
      expect(startCalls, 2);
      final refreshed = coordinator.consumeIfFresh(mode: RoamMode.explore, coldTags: const ['摇滚']);
      expect(refreshed, isNotNull);
      expect(refreshed!.sessionId, 'ttl_2');
    });

    test('single-flight guard prevents overlapping startBatch calls when invoked concurrently', () async {
      final gate = Completer<RoamBatchResponse>();
      var startCalls = 0;
      var prefetchCalls = 0;

      final coordinator = RoamPrewarmCoordinator(
        startBatch: (mode, tags) {
          startCalls++;
          return gate.future;
        },
        prefetchTracks: (_) => prefetchCalls++,
        canPrewarm: () => true,
      );
      addTearDown(coordinator.dispose);

      final f1 = coordinator.prewarmIfIdle(mode: RoamMode.defaultMode, coldTags: const ['华语']);
      final f2 = coordinator.prewarmIfIdle(mode: RoamMode.defaultMode, coldTags: const ['华语']);

      expect(startCalls, 1);

      gate.complete(makeBatch('sf_1', RoamMode.defaultMode, [_track('sf_t1', '并发曲', '歌手')]));
      await Future.wait([f1, f2]);

      expect(startCalls, 1);
      expect(prefetchCalls, 1);
      expect(
        coordinator.consumeIfFresh(mode: RoamMode.defaultMode, coldTags: const ['华语'])?.sessionId,
        'sf_1',
      );
    });

    test('dispose cancels pending scheduled Timer and drops late in-flight results without prefetchTracks (Review Focus #4)', () async {
      // 1. Scheduled timer is cancelled on dispose()
      var scheduledStartCalls = 0;
      var scheduledPrefetchCalls = 0;
      final timerCoordinator = RoamPrewarmCoordinator(
        startBatch: (mode, tags) async {
          scheduledStartCalls++;
          return makeBatch('timer_1', mode, [_track('tm_1', '定时曲', '歌手')]);
        },
        prefetchTracks: (_) => scheduledPrefetchCalls++,
        canPrewarm: () => true,
      );

      timerCoordinator.schedule(
        delay: const Duration(milliseconds: 30),
        getMode: () => RoamMode.defaultMode,
        getColdTags: () => const ['民谣'],
      );
      timerCoordinator.dispose();

      await Future<void>.delayed(const Duration(milliseconds: 80));
      expect(scheduledStartCalls, 0);
      expect(scheduledPrefetchCalls, 0);

      // 2. Late in-flight startBatch result is dropped after dispose() without calling prefetchTracks
      final entered = Completer<void>();
      final gate = Completer<RoamBatchResponse>();
      var inFlightPrefetchCalls = 0;
      final inFlightCoordinator = RoamPrewarmCoordinator(
        startBatch: (mode, tags) {
          if (!entered.isCompleted) entered.complete();
          return gate.future;
        },
        prefetchTracks: (_) => inFlightPrefetchCalls++,
        canPrewarm: () => true,
      );

      final pending = inFlightCoordinator.prewarmIfIdle(
        mode: RoamMode.defaultMode,
        coldTags: const ['民谣'],
      );
      await entered.future;

      inFlightCoordinator.dispose();
      gate.complete(makeBatch('late_1', RoamMode.defaultMode, [_track('lt_1', '迟到曲', '歌手')]));
      await pending;

      expect(inFlightPrefetchCalls, 0);
      expect(
        inFlightCoordinator.consumeIfFresh(mode: RoamMode.defaultMode, coldTags: const ['民谣']),
        isNull,
      );
    });

    test('schedule debounces, normalizes seed mode, recovers from errors, and drops invalidated in-flight batches', () async {
      var startCalls = 0;
      RoamMode? lastMode;
      var failNext = true;
      final debouncedStart = Completer<void>();
      final debouncedStored = Completer<void>();
      final coordinator = RoamPrewarmCoordinator(
        startBatch: (mode, tags) async {
          startCalls++;
          lastMode = mode;
          if (failNext) {
            failNext = false;
            throw StateError('transient failure');
          }
          if (!debouncedStart.isCompleted) debouncedStart.complete();
          return makeBatch('sched_$startCalls', mode, [_track('sc_$startCalls', '定时命中', '歌手')]);
        },
        prefetchTracks: (_) {
          if (!debouncedStored.isCompleted) debouncedStored.complete();
        },
        canPrewarm: () => true,
      );
      addTearDown(coordinator.dispose);

      // Error in startBatch is swallowed and single-flight lock resets cleanly
      await coordinator.prewarmIfIdle(mode: RoamMode.seed, coldTags: const ['华语']);
      expect(startCalls, 1);
      expect(lastMode, RoamMode.defaultMode);
      expect(
        coordinator.consumeIfFresh(mode: RoamMode.defaultMode, coldTags: const ['华语']),
        isNull,
      );

      // Two rapid schedule calls debounce so only the second timer fires
      coordinator.schedule(
        delay: const Duration(milliseconds: 25),
        getMode: () => RoamMode.explore,
        getColdTags: () => const ['摇滚'],
      );
      coordinator.schedule(
        delay: const Duration(milliseconds: 25),
        getMode: () => RoamMode.familiar,
        getColdTags: () => const ['民谣'],
      );
      await debouncedStart.future.timeout(const Duration(seconds: 2));
      await debouncedStored.future.timeout(const Duration(seconds: 2));
      expect(startCalls, 2);
      expect(lastMode, RoamMode.familiar);
      expect(
        coordinator.consumeIfFresh(mode: RoamMode.familiar, coldTags: const ['民谣'])?.sessionId,
        'sched_2',
      );

      // Calling invalidate() while startBatch is in flight drops the stale result
      final invEntered = Completer<void>();
      final invGate = Completer<RoamBatchResponse>();
      var invPrefetchCalls = 0;
      final invCoordinator = RoamPrewarmCoordinator(
        startBatch: (mode, tags) {
          if (!invEntered.isCompleted) invEntered.complete();
          return invGate.future;
        },
        prefetchTracks: (_) => invPrefetchCalls++,
        canPrewarm: () => true,
      );
      addTearDown(invCoordinator.dispose);

      final invPending = invCoordinator.prewarmIfIdle(
        mode: RoamMode.defaultMode,
        coldTags: const ['民谣'],
      );
      await invEntered.future;
      invCoordinator.invalidate();
      invGate.complete(makeBatch('stale_inv', RoamMode.defaultMode, [_track('si_1', '过期曲', '歌手')]));
      await invPending;

      expect(invPrefetchCalls, 0);
      expect(
        invCoordinator.consumeIfFresh(mode: RoamMode.defaultMode, coldTags: const ['民谣']),
        isNull,
      );
    });
  });

  group('RoamController race safety', () {
    RoamBatchResponse makeRoamBatch(
      String sessionId,
      RoamMode mode,
      List<MusicTrack> tracks, {
      String summary = '基于测试口味生成',
    }) {
      return RoamBatchResponse(
        sessionId: sessionId,
        mode: mode,
        seedSummary: summary,
        tracks: tracks
            .map(
              (t) => RoamTrackItem(
                track: t,
                reason: const RoamTrackReason(
                  route: RoamRouteKind.cooccur,
                  label: '同源歌单推荐',
                ),
                score: 5.0,
              ),
            )
            .toList(),
      );
    }

    ({
      ProviderContainer container,
      _FakeRoamAudioHandler audioHandler,
      _FakeRaceRoamEngine roamEngine,
      MobileDatabase db,
      Directory tmpDir,
    }) createHarness({
      Future<RoamBatchResponse> Function(RoamMode mode, MusicTrack? seedTrack, List<String> tags)?
          onStart,
      Future<RoamBatchResponse> Function(String sessionId, List<String> excludeFps, int batchSize)?
          onNextBatch,
      RoamFeedbackResponse Function(
        String sessionId,
        MusicTrack track,
        RoamFeedbackType event,
      )? onFeedback,
    }) {
      final tmpDir = Directory.systemTemp.createTempSync('any_listen_roam_race_');
      final db = MobileDatabase.open(':memory:');
      final cacheProxy = AudioCacheProxy(cacheDirPath: tmpDir.path);
      final catalog =
          CatalogEngine(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');
      final sourcePool = LxSourcePool(loadAsset: (_) async => '');
      final scorer = SourceScorer(db: db);
      final racer = SourceRacer();
      final resolver = TrackResolver(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
      );
      final audioHandler = _FakeRoamAudioHandler(db: db);
      final roamEngine = _FakeRaceRoamEngine(
        db: db,
        graphClient: _EmptyWyGraphClient(catalog: catalog),
        onStart: onStart,
        onNextBatch: onNextBatch,
        onFeedback: onFeedback,
      );
      final services = MobileAppServices(
        db: db,
        catalog: catalog,
        sourcePool: sourcePool,
        scorer: scorer,
        racer: racer,
        cacheProxy: cacheProxy,
        resolver: resolver,
        audioHandler: audioHandler,
        roamEngine: roamEngine,
        tempDirPath: tmpDir.path,
      );
      final container = ProviderContainer(
        overrides: [mobileServicesProvider.overrideWithValue(services)],
      );
      return (
        container: container,
        audioHandler: audioHandler,
        roamEngine: roamEngine,
        db: db,
        tmpDir: tmpDir,
      );
    }

    test('dispose during in-flight startRoam completes cleanly without StateError (Review Focus #4)',
        () async {
      // Case 1: start() resolves with a valid batch after ProviderContainer.dispose()
      final validEntered = Completer<void>();
      final validGate = Completer<RoamBatchResponse>();
      final h1 = createHarness(
        onStart: (mode, seedTrack, tags) {
          if (!validEntered.isCompleted) validEntered.complete();
          return validGate.future;
        },
      );
      addTearDown(() async {
        h1.container.dispose();
        await h1.audioHandler.disposeFake();
        h1.db.close();
        if (h1.tmpDir.existsSync()) h1.tmpDir.deleteSync(recursive: true);
      });

      final controller1 = h1.container.read(roamControllerProvider.notifier);
      final startFuture1 = controller1.startRoam();
      await validEntered.future;

      h1.container.dispose();
      validGate.complete(
        makeRoamBatch('sess_disp_ok', RoamMode.defaultMode, [
          _track('disp_1', '测试曲1', '歌手1'),
          _track('disp_2', '测试曲2', '歌手2'),
        ]),
      );

      final result1 = await startFuture1;
      expect(result1, isFalse);
      expect(h1.audioHandler.playTracksCalls, 0);

      // Case 2: start() fails with an error after ProviderContainer.dispose()
      final errEntered = Completer<void>();
      final errGate = Completer<RoamBatchResponse>();
      final h2 = createHarness(
        onStart: (mode, seedTrack, tags) {
          if (!errEntered.isCompleted) errEntered.complete();
          return errGate.future;
        },
      );
      addTearDown(() async {
        h2.container.dispose();
        await h2.audioHandler.disposeFake();
        h2.db.close();
        if (h2.tmpDir.existsSync()) h2.tmpDir.deleteSync(recursive: true);
      });

      final controller2 = h2.container.read(roamControllerProvider.notifier);
      final startFuture2 = controller2.startRoam();
      await errEntered.future;

      h2.container.dispose();
      errGate.completeError(const SocketException('network down during dispose'));

      final result2 = await startFuture2;
      expect(result2, isFalse);
    });

    test('dispose during in-flight replenishment completes cleanly without StateError (Review Focus #4)',
        () async {
      final uncaughtErrors = <Object>[];
      final done = Completer<void>();

      runZonedGuarded(
        () async {
          final replenishEntered = Completer<void>();
          final replenishGate = Completer<RoamBatchResponse>();
          final initialTracks = [
            for (var i = 0; i < 4; i++) _track('init_$i', '初始曲$i', '初始歌手$i'),
          ];
          final h = createHarness(
            onStart: (mode, seedTrack, tags) async =>
                makeRoamBatch('sess_repl_disp', mode, initialTracks),
            onNextBatch: (sessionId, excludeFps, batchSize) {
              if (!replenishEntered.isCompleted) replenishEntered.complete();
              return replenishGate.future;
            },
          );
          addTearDown(h.container.dispose);
          try {
            final controller = h.container.read(roamControllerProvider.notifier);
            final started = await controller.startRoam();
            expect(started, isTrue);

            // Initial queue has 4 tracks (remaining = 3 <= 4), triggering auto-replenish
            await replenishEntered.future;
            expect(h.container.read(roamControllerProvider).replenishing, isTrue);

            h.container.dispose();
            replenishGate.complete(
              makeRoamBatch('sess_repl_disp', RoamMode.defaultMode, [
                _track('late_repl_1', '迟到补充曲1', '补充歌手1'),
              ]),
            );

            // Allow async finally block and microtasks to settle
            await Future<void>.delayed(const Duration(milliseconds: 50));
          } finally {
            h.container.dispose();
            await h.audioHandler.disposeFake();
            h.db.close();
            if (h.tmpDir.existsSync()) h.tmpDir.deleteSync(recursive: true);
            if (!done.isCompleted) done.complete();
          }
        },
        (error, stack) {
          uncaughtErrors.add(error);
        },
      );

      await done.future;
      expect(uncaughtErrors, isEmpty);
    });

    test('pivot triggered during in-flight replenish is queued and never dropped (Review Focus #5)',
        () async {
      final replenishEntered = Completer<void>();
      final replenishGate = Completer<RoamBatchResponse>();
      final pivotDone = Completer<void>();
      var nextBatchCallCount = 0;

      final initialTracks = [
        for (var i = 0; i < 4; i++) _track('init_$i', '初始曲$i', '初始歌手$i'),
      ];
      final replenishTracks = [
        for (var i = 0; i < 5; i++) _track('repl_$i', '补充曲$i', '补充歌手$i'),
      ];
      final pivotTracks = [
        for (var i = 0; i < 5; i++) _track('pivot_$i', '新口味曲$i', '新口味歌手$i'),
      ];

      final h = createHarness(
        onStart: (mode, seedTrack, tags) async =>
            makeRoamBatch('sess_pivot_race', mode, initialTracks),
        onNextBatch: (sessionId, excludeFps, batchSize) {
          nextBatchCallCount++;
          if (nextBatchCallCount == 1) {
            if (!replenishEntered.isCompleted) replenishEntered.complete();
            return replenishGate.future;
          }
          final resp = makeRoamBatch(sessionId, RoamMode.defaultMode, pivotTracks);
          Future<void>.microtask(() {
            if (!pivotDone.isCompleted) pivotDone.complete();
          });
          return Future.value(resp);
        },
        onFeedback: (sessionId, track, event) => const RoamFeedbackResponse(
          shouldRefreshUpcoming: true,
          consecutiveEarlySkips: 0,
        ),
      );
      addTearDown(() async {
        h.container.dispose();
        await h.audioHandler.disposeFake();
        h.db.close();
        if (h.tmpDir.existsSync()) h.tmpDir.deleteSync(recursive: true);
      });

      final controller = h.container.read(roamControllerProvider.notifier);
      final started = await controller.startRoam();
      expect(started, isTrue);

      // 1st nextBatch (replenish) is now in flight
      await replenishEntered.future;
      expect(nextBatchCallCount, 1);
      expect(h.container.read(roamControllerProvider).replenishing, isTrue);

      // Trigger pivot via dislike while replenishment is still in flight
      await controller.roamDislikeCurrent();
      expect(nextBatchCallCount, 1);

      // Complete 1st nextBatch; queued pivot must run automatically afterwards
      replenishGate.complete(
        makeRoamBatch('sess_pivot_race', RoamMode.defaultMode, replenishTracks),
      );
      try {
        await pivotDone.future.timeout(const Duration(milliseconds: 300));
      } on TimeoutException {
        // Expected on unfixed controller when pivot is dropped; assertions below will fail.
      }
      await Future<void>.delayed(const Duration(milliseconds: 20));

      expect(nextBatchCallCount, 2);
      final uiState = h.container.read(roamControllerProvider);
      expect(uiState.pivotedNotice, '检测到连续切歌，已为你切换一批新口味');
      expect(uiState.replenishing, isFalse);

      final snap = h.audioHandler.snapshot;
      final upcomingIds = snap.queue.sublist(snap.currentIndex + 1).map((t) => t.id).toList();
      expect(upcomingIds, equals(pivotTracks.map((t) => t.id).toList()));

      // Disposing container cleanly cancels the 5s _noticeTimer without throwing
      h.container.dispose();
    });
  });
}

class _FailingHotChartCatalog extends CatalogEngine {
  _FailingHotChartCatalog({
    required this.shouldThrow,
    this.fallbackTracks = const [],
  }) : super(bundleCode: 'globalThis.initOnlineMetadataProvider = () => {};');

  final bool shouldThrow;
  final List<MusicTrack> fallbackTracks;
  int topSongsCalls = 0;
  String? lastSource;
  String? lastBoardId;

  @override
  Future<List<MusicTrack>> getTopSongsDetail({
    required String source,
    required String boardId,
    int page = 1,
    int limit = 50,
    bool forceRefresh = false,
  }) async {
    topSongsCalls++;
    lastSource = source;
    lastBoardId = boardId;
    if (shouldThrow) {
      throw StateError('hot chart unavailable');
    }
    return fallbackTracks;
  }
}

class _EmptyWyGraphClient extends WyGraphClient {
  _EmptyWyGraphClient({required super.catalog});

  @override
  Future<WySongMapping?> resolveWySong(MusicTrack track) async => null;

  @override
  Future<List<WySimiPlaylist>> getSimiPlaylists(String wySongId) async =>
      const [];

  @override
  Future<WyPlaylistTrackIndex?> getPlaylistTrackIds(
    String playlistId,
  ) async =>
      null;

  @override
  Future<List<MusicTrack>> getSongsDetailBatch(List<String> wySongIds) async => const [];

  @override
  Future<List<MusicTrack>> getSimiSongs(String wySongId) async => const [];

  @override
  Future<List<MusicTrack>> getArtistTopSongs(String wyArtistId) async => const [];

  @override
  Future<({List<MusicTrack> tracks, String? playlistId})> getTagDiscoveryTracks(String tag) async =>
      (tracks: const <MusicTrack>[], playlistId: null);
}

class _SuspendingWyGraphClient extends WyGraphClient {
  _SuspendingWyGraphClient({
    required super.catalog,
    required this.simiPlaylistsGate,
    required this.simiPlaylistsEntered,
    required this.discoveredTags,
  });

  final Completer<void> simiPlaylistsGate;
  final Completer<void> simiPlaylistsEntered;
  final List<String> discoveredTags;

  @override
  Future<WySongMapping?> resolveWySong(MusicTrack track) async {
    return WySongMapping(wySongId: track.musicId, wyArtistId: 'artist_1');
  }

  @override
  Future<List<WySimiPlaylist>> getSimiPlaylists(String wySongId) async {
    if (!simiPlaylistsEntered.isCompleted) {
      simiPlaylistsEntered.complete();
    }
    await simiPlaylistsGate.future;
    return const [
      WySimiPlaylist(id: 'pl_susp_1', name: '并发歌单1', trackCount: 20),
      WySimiPlaylist(id: 'pl_susp_2', name: '并发歌单2', trackCount: 20),
    ];
  }

  @override
  Future<WyPlaylistTrackIndex?> getPlaylistTrackIds(
    String playlistId,
  ) async {
    return WyPlaylistTrackIndex(
      id: playlistId,
      name: '并发歌单',
      trackIds: const ['501', '502', '503', '504'],
      tags: discoveredTags,
    );
  }

  @override
  Future<List<MusicTrack>> getSongsDetailBatch(List<String> wySongIds) async {
    return wySongIds
        .map((id) => _track('wy_$id', '发现曲$id', '发现歌手$id', musicId: id))
        .toList();
  }

  @override
  Future<List<MusicTrack>> getSimiSongs(String wySongId) async => const [];

  @override
  Future<List<MusicTrack>> getArtistTopSongs(String wyArtistId) async => const [];

  @override
  Future<({List<MusicTrack> tracks, String? playlistId})> getTagDiscoveryTracks(String tag) async =>
      (tracks: const <MusicTrack>[], playlistId: null);
}

class _TagRichWyGraphClient extends _EmptyWyGraphClient {
  _TagRichWyGraphClient({required super.catalog, required this.tracks});

  final List<MusicTrack> tracks;

  @override
  Future<({List<MusicTrack> tracks, String? playlistId})> getTagDiscoveryTracks(String tag) async {
    return (tracks: tracks, playlistId: 'wy:tag_$tag');
  }
}

class _CountingCandidateFetcher extends RoamCandidateFetcher {
  _CountingCandidateFetcher({required super.graphClient});

  int _seq = 0;

  @override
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
    for (var i = 0; i < batchSize; i++) {
      final idx = _seq++;
      final t = _track('wy_cnt_$idx', '批次曲$idx', '批次歌手$idx', musicId: '${20000 + idx}');
      candidates.add(
        ScoredCandidate(
          track: t,
          fingerprint: TrackNormalizer.trackFingerprint(t.name, t.singer),
          artist: TrackNormalizer.primaryArtist(t.singer),
          baseScore: 6.0 - i * 0.01,
          reason: RoamTrackReason(
            route: RoamRouteKind.cooccur,
            label: '同源歌单推荐',
            sourcePlaylistId: 'pl_cnt_$idx',
            tags: ['batch_tag_$idx'],
          ),
        ),
      );
    }
    return RoamCandidateFetchResult(
      candidates: candidates,
      learnedTags: const {},
      tagTargets: const ['民谣'],
      degraded: false,
    );
  }
}

class _FakeRoamAudioHandler implements AnyListenAudioHandler {
  _FakeRoamAudioHandler({required this.db}) : soundEffects = SoundEffectController(db: db);

  @override
  final MobileDatabase db;

  @override
  final SoundEffectController soundEffects;

  final StreamController<PlayerSnapshot> _stateController =
      StreamController<PlayerSnapshot>.broadcast();
  PlayerSnapshot _snapshot = const PlayerSnapshot();
  int playTracksCalls = 0;

  @override
  PlayerSnapshot get snapshot => _snapshot;

  @override
  Stream<PlayerSnapshot> get snapshotStream => _stateController.stream;

  void _emit(PlayerSnapshot next) {
    _snapshot = next;
    if (!_stateController.isClosed) {
      _stateController.add(next);
    }
  }

  @override
  Future<void> playTracks(
    List<MusicTrack> tracks, {
    int startIndex = 0,
    String? queueContextId,
    bool skipKnownUnplayable = false,
  }) async {
    playTracksCalls++;
    _emit(
      _snapshot.copyWith(
        queue: List<MusicTrack>.from(tracks),
        currentIndex: tracks.isEmpty ? -1 : startIndex.clamp(0, tracks.length - 1),
        queueContextId: queueContextId,
        clearQueueContext: queueContextId == null,
        isPlaying: tracks.isNotEmpty,
      ),
    );
  }

  @override
  void appendTracksToQueue(List<MusicTrack> tracks, {String? expectedContextId}) {
    if (expectedContextId != null && _snapshot.queueContextId != expectedContextId) return;
    final nextQueue = [..._snapshot.queue, ...tracks];
    _emit(_snapshot.copyWith(queue: nextQueue));
  }

  @override
  void replaceUpcomingQueue(List<MusicTrack> freshTracks, {String? expectedContextId}) {
    if (expectedContextId != null && _snapshot.queueContextId != expectedContextId) return;
    final keepEnd = (_snapshot.currentIndex + 1).clamp(0, _snapshot.queue.length);
    final nextQueue = [..._snapshot.queue.sublist(0, keepEnd), ...freshTracks];
    _emit(_snapshot.copyWith(queue: nextQueue));
  }

  @override
  Future<void> skipToNext() async {
    if (_snapshot.queue.isEmpty) return;
    final nextIdx = (_snapshot.currentIndex + 1) % _snapshot.queue.length;
    _emit(_snapshot.copyWith(currentIndex: nextIdx, isPlaying: true));
  }

  @override
  Future<void> play() async {
    _emit(_snapshot.copyWith(isPlaying: true));
  }

  @override
  Future<void> pause() async {
    _emit(_snapshot.copyWith(isPlaying: false));
  }

  Future<void> disposeFake() async {
    await _stateController.close();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeRaceRoamEngine extends RoamEngine {
  _FakeRaceRoamEngine({
    required super.db,
    required super.graphClient,
    this.onStart,
    this.onNextBatch,
    this.onFeedback,
  });

  final Future<RoamBatchResponse> Function(
    RoamMode mode,
    MusicTrack? seedTrack,
    List<String> coldStartTags,
  )? onStart;

  final Future<RoamBatchResponse> Function(
    String sessionId,
    List<String> excludeFingerprints,
    int batchSize,
  )? onNextBatch;

  final RoamFeedbackResponse Function(
    String sessionId,
    MusicTrack track,
    RoamFeedbackType event,
  )? onFeedback;

  @override
  Future<RoamBatchResponse> start({
    RoamMode mode = RoamMode.defaultMode,
    MusicTrack? seedTrack,
    List<String> coldStartTags = const [],
  }) {
    if (onStart != null) {
      return onStart!(mode, seedTrack, coldStartTags);
    }
    return super.start(mode: mode, seedTrack: seedTrack, coldStartTags: coldStartTags);
  }

  @override
  Future<RoamBatchResponse> nextBatch({
    required String sessionId,
    List<String> excludeFingerprints = const [],
    int batchSize = 14,
  }) {
    if (onNextBatch != null) {
      return onNextBatch!(sessionId, excludeFingerprints, batchSize);
    }
    return super.nextBatch(
      sessionId: sessionId,
      excludeFingerprints: excludeFingerprints,
      batchSize: batchSize,
    );
  }

  @override
  RoamFeedbackResponse feedback({
    required String sessionId,
    required MusicTrack track,
    required RoamFeedbackType event,
    List<String>? tags,
  }) {
    if (onFeedback != null) {
      return onFeedback!(sessionId, track, event);
    }
    return super.feedback(sessionId: sessionId, track: track, event: event, tags: tags);
  }
}
