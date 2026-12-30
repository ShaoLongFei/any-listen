import 'package:any_listen_mobile/core/comments/comment_aggregator.dart';
import 'package:any_listen_mobile/core/contracts/generated_constants.dart';
import 'package:any_listen_mobile/core/download/download_models.dart';
import 'package:any_listen_mobile/core/roam/roam_engine.dart';
import 'package:any_listen_mobile/core/roam/roam_models.dart';
import 'package:any_listen_mobile/core/sources/source_racer.dart';
import 'package:any_listen_mobile/core/sources/source_scorer.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('P2.3 drift regressions', () {
    test('Drift #1: familiar roam route quotas align with ContractConstants', () {
      expect(kRoamRouteQuotas[RoamMode.familiar]![RoamRouteKind.simiSong], 0.05);
      expect(kRoamRouteQuotas[RoamMode.familiar]![RoamRouteKind.tagExplore], 0.05);
    });

    test('Drift #2: platform comment timeout is 6000ms', () {
      expect(kPlatformCommentTimeout, const Duration(milliseconds: 6000));
    });

    test('Drift #3: RoamNormalize folds fullwidth ASCII/space and ellipsis', () {
      expect(RoamNormalize.normalizeText('ＡＢＣ　１２３…'), 'abc123');
      expect(RoamNormalize.normalizeTitle('晴天（Ｌｉｖｅ）…'), '晴天');
      expect(RoamNormalize.isNoiseTrack('晴天 ＤＪ版'), isTrue);
      expect(RoamNormalize.isNoiseTrack('晴天 ＤＪ版', ['晴天 DJ版']), isFalse);
      expect(RoamNormalize.decayWeight(0, 1000), ContractConstants.roamDecayFallbackWeight);
    });

    test('AudioStreamValidator.isAllowedMime treats empty parsed MIME as allowed', () {
      expect(AudioStreamValidator.isAllowedMime('; charset=utf-8'), isTrue);
      expect(AudioStreamValidator.isAllowedMime('audio/mpeg; charset=utf-8'), isTrue);
      expect(AudioStreamValidator.isAllowedMime('text/html'), isFalse);
    });

    test('SourceScorer.computeBackoffCooldownMs matches backoff schedule', () {
      expect(SourceScorer.computeBackoffCooldownMs(0), 30000);
      expect(SourceScorer.computeBackoffCooldownMs(1), 30000);
      expect(SourceScorer.computeBackoffCooldownMs(2), 120000);
      expect(SourceScorer.computeBackoffCooldownMs(3), 600000);
      expect(SourceScorer.computeBackoffCooldownMs(4), 1800000);
      expect(SourceScorer.computeBackoffCooldownMs(5), 7200000);
      expect(SourceScorer.computeBackoffCooldownMs(99), 7200000);
    });

    test('SourceScorer.seedStatsForTest injects stats for scoring and selection', () {
      final scorer = SourceScorer();
      const now = 1_700_000_000_000;
      scorer.seedStatsForTest(
        'fast_src',
        'wy',
        '320k',
        SourceStats(
          attempts: 10,
          successes: 10,
          latencySamples: 10,
          latencyTotalMs: 2000,
          latencySamplesMs: List<int>.filled(10, 200),
          lastAttemptAt: now,
          lastStatsAt: now,
        ),
      );
      scorer.seedStatsForTest(
        'slow_src',
        'wy',
        '320k',
        SourceStats(
          attempts: 10,
          successes: 2,
          failures: 8,
          consecutiveFailures: 3,
          latencySamples: 2,
          latencyTotalMs: 12000,
          latencySamplesMs: const [6000, 6000],
          lastAttemptAt: now,
          lastStatsAt: now,
        ),
      );

      final fastScore = scorer.scoreStats(scorer.getStats('fast_src', 'wy', '320k'), nowMs: now);
      final slowScore = scorer.scoreStats(scorer.getStats('slow_src', 'wy', '320k'), nowMs: now);
      expect(fastScore, greaterThan(slowScore));

      final selected = scorer.selectCandidates(
        candidateSourceIds: const ['slow_src', 'fast_src'],
        platform: 'wy',
        quality: '320k',
        limit: 2,
        nowMs: now,
      );
      expect(selected.first.sourceId, 'fast_src');
    });

    test('download qualities stay aligned with ContractConstants while preserving extended fallbacks', () {
      expect(kDownloadableQualities, ContractConstants.downloadableQualities);
      expect(downloadQualityFallbackChain('192k'), ['192k', '128k']);
      expect(downloadQualityFallbackChain('wav'), ['wav', '320k', '128k']);
      expect(downloadQualityFallbackChain('dolby'), ['dolby', 'flac24bit', 'flac', '320k', '128k']);
      expect(downloadQualityFallbackChain('master'), ['master', 'flac24bit', 'flac', '320k', '128k']);
    });
  });
}
