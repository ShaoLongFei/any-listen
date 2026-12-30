import 'dart:math';

import 'package:flutter/foundation.dart';

import '../contracts/generated_constants.dart';
import '../storage/mobile_database.dart';

class SourceStats {
  SourceStats({
    this.attempts = 0,
    this.successes = 0,
    this.failures = 0,
    this.interruptions = 0,
    this.canceled = 0,
    this.consecutiveFailures = 0,
    this.recentAttempts = 0,
    this.recentSuccesses = 0,
    this.recentFailures = 0,
    this.recentInterruptions = 0,
    this.recentLastStatsAt = 0,
    this.latencySamples = 0,
    this.latencyTotalMs = 0,
    List<int>? latencySamplesMs,
    this.lastAttemptAt = 0,
    this.cooldownUntil = 0,
    this.lastStatsAt = 0,
  }) : latencySamplesMs = latencySamplesMs ?? <int>[];

  double attempts;
  double successes;
  double failures;
  double interruptions;
  int canceled;
  int consecutiveFailures;
  double recentAttempts;
  double recentSuccesses;
  double recentFailures;
  double recentInterruptions;
  int recentLastStatsAt;
  int latencySamples;
  double latencyTotalMs;
  List<int> latencySamplesMs;
  int lastAttemptAt;
  int cooldownUntil;
  int lastStatsAt;

  double get successRate => attempts <= 0 ? 0 : (successes / attempts).clamp(0.0, 1.0);

  double get avgLatencyMs => latencySamples <= 0 ? 0 : latencyTotalMs / latencySamples;

  Map<String, dynamic> toJson() => {
        'attempts': attempts,
        'successes': successes,
        'failures': failures,
        'interruptions': interruptions,
        'canceled': canceled,
        'consecutiveFailures': consecutiveFailures,
        'recentAttempts': recentAttempts,
        'recentSuccesses': recentSuccesses,
        'recentFailures': recentFailures,
        'recentInterruptions': recentInterruptions,
        'recentLastStatsAt': recentLastStatsAt,
        'latencySamples': latencySamples,
        'latencyTotalMs': latencyTotalMs,
        'latencySamplesMs': latencySamplesMs,
        'lastAttemptAt': lastAttemptAt,
        'cooldownUntil': cooldownUntil,
        'lastStatsAt': lastStatsAt,
      };

  static SourceStats fromJson(Map<String, dynamic> j) => SourceStats(
        attempts: (j['attempts'] as num?)?.toDouble() ?? 0,
        successes: (j['successes'] as num?)?.toDouble() ?? 0,
        failures: (j['failures'] as num?)?.toDouble() ?? 0,
        interruptions: (j['interruptions'] as num?)?.toDouble() ?? 0,
        canceled: (j['canceled'] as num?)?.toInt() ?? 0,
        consecutiveFailures: (j['consecutiveFailures'] as num?)?.toInt() ?? 0,
        recentAttempts: (j['recentAttempts'] as num?)?.toDouble() ?? 0,
        recentSuccesses: (j['recentSuccesses'] as num?)?.toDouble() ?? 0,
        recentFailures: (j['recentFailures'] as num?)?.toDouble() ?? 0,
        recentInterruptions: (j['recentInterruptions'] as num?)?.toDouble() ?? 0,
        recentLastStatsAt: (j['recentLastStatsAt'] as num?)?.toInt() ?? 0,
        latencySamples: (j['latencySamples'] as num?)?.toInt() ?? 0,
        latencyTotalMs: (j['latencyTotalMs'] as num?)?.toDouble() ?? 0,
        latencySamplesMs: (j['latencySamplesMs'] as List?)
                ?.map((e) => (e as num).toInt())
                .toList() ??
            <int>[],
        lastAttemptAt: (j['lastAttemptAt'] as num?)?.toInt() ?? 0,
        cooldownUntil: (j['cooldownUntil'] as num?)?.toInt() ?? 0,
        lastStatsAt: (j['lastStatsAt'] as num?)?.toInt() ?? 0,
      );
}

class ScoredCandidate {
  const ScoredCandidate({
    required this.sourceId,
    required this.score,
    required this.exploration,
  });

  final String sourceId;
  final double score;
  final bool exploration;
}

/// Port of `packages/shared/app/modules/resources/sourceScore.ts`.
/// Tracks long-term (7d) & short-term (30m) source health, exponential cooldown,
/// and picks up to [limit] candidates with deterministic top-1 + exploration.
class SourceScorer {
  SourceScorer({MobileDatabase? db, Random? random})
      : _db = db,
        _rng = random ?? Random() {
    if (_db != null) {
      for (final entry in _db.loadAllSourceScores().entries) {
        _stats[entry.key] = SourceStats.fromJson(entry.value);
      }
    }
  }

  static const int halfLifeMs = ContractConstants.sourceHalfLifeMs;
  static const int recentHalfLifeMs = ContractConstants.sourceRecentHalfLifeMs;
  static const double explorationWeight = ContractConstants.sourceExplorationWeight;
  static const int explorationSampleLimit = ContractConstants.sourceExplorationSampleLimit;
  static const int baseCooldownMs = ContractConstants.sourceBaseCooldownMs;
  static const int maxCooldownMs = ContractConstants.sourceMaxCooldownMs;
  static const double latencyTargetMs = ContractConstants.sourceLatencyTargetMs + 0.0;
  static const List<int> _backoffMultipliers = ContractConstants.sourceBackoffMultipliers;

  static int computeBackoffCooldownMs(
    int consecutiveFailures, {
    int baseCooldownMs = ContractConstants.sourceBaseCooldownMs,
    int maxCooldownMs = ContractConstants.sourceMaxCooldownMs,
  }) {
    final n = max(1, consecutiveFailures);
    final mult = _backoffMultipliers[min(n - 1, _backoffMultipliers.length - 1)];
    return min(maxCooldownMs, baseCooldownMs * mult);
  }

  /// Lightweight cold-start prior weights for bundled LX sources when no live telemetry
  /// exists yet on a brand-new install (real observed stats immediately override priors).
  static const Map<String, double> coldStartPriors = {
    'fish': 0.95,
    'helloworld': 0.92,
    'qingliang': 0.82,
    'xinglan': 0.72,
    'huibq': 0.68,
    'qdy': 0.64,
    'yuningxi': 0.60,
    'xinghai': 0.56,
    'hyw': 0.54,
    'jiexiang': 0.50,
    'changqing': 0.44,
    'feichangdao': 0.40,
    'juhe': 0.35,
  };

  final MobileDatabase? _db;
  final Random _rng;
  final Map<String, SourceStats> _stats = {};

  static String scoreKey(String sourceId, String platform, String quality) =>
      '$sourceId::$platform::$quality';

  Map<String, SourceStats> get allStats => Map.unmodifiable(_stats);

  SourceStats? getStats(String sourceId, String platform, String quality) =>
      _stats[scoreKey(sourceId, platform, quality)];

  @visibleForTesting
  void seedStatsForTest(
    String sourceId,
    String platform,
    String quality,
    SourceStats stats,
  ) {
    _stats[scoreKey(sourceId, platform, quality)] = stats;
  }

  static double _decay(int ageMs, int halfLife) =>
      ageMs <= 0 ? 1.0 : pow(0.5, ageMs / halfLife).toDouble();

  static double? _percentile(List<int> values, double p) {
    if (values.isEmpty) return null;
    final sorted = List<int>.from(values)..sort();
    final idx = (sorted.length - 1) * p.clamp(0.0, 1.0);
    final lo = idx.floor();
    final hi = idx.ceil();
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
  }

  static double _scoreWindow(
    double attempts,
    double successes,
    double failures,
    double interruptions,
    double latencyScore,
    double confidenceTarget,
  ) {
    final successRate = (successes + 1) / (attempts + 2);
    final observed = successes + failures + interruptions;
    final interruptionRate = observed > 0 ? interruptions / observed : 0.0;
    final confidence = min(1.0, attempts / confidenceTarget);
    return max(
      0.001,
      (successRate * 0.6 + latencyScore * 0.25 + (1 - interruptionRate) * 0.15) *
          (0.35 + confidence * 0.65),
    );
  }

  double scoreStats(SourceStats? stats, {int? nowMs}) {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final s = stats ?? SourceStats();
    final latency = _percentile(s.latencySamplesMs, ContractConstants.sourceLatencyPercentile) ??
        (s.latencySamples > 0 ? s.latencyTotalMs / s.latencySamples : latencyTargetMs);
    final latencyScore = exp(-max(0.0, latency) / latencyTargetMs);

    final slowAnchor = s.lastStatsAt > 0 ? s.lastStatsAt : s.lastAttemptAt;
    final slowAge = slowAnchor > 0 ? max(0, now - slowAnchor) : 0;
    final slowDecay = _decay(slowAge, halfLifeMs);
    var baseScore = _scoreWindow(
      s.attempts * slowDecay,
      s.successes * slowDecay,
      s.failures * slowDecay,
      s.interruptions * slowDecay,
      latencyScore,
      10,
    );

    if (s.recentAttempts > 0 && s.recentLastStatsAt > 0) {
      final fastAge = max(0, now - s.recentLastStatsAt);
      final fastDecay = _decay(fastAge, recentHalfLifeMs);
      final fastAttempts = s.recentAttempts * fastDecay;
      if (fastAttempts >= ContractConstants.sourceFastBlendMinAttempts) {
        final fastScore = _scoreWindow(
          fastAttempts,
          s.recentSuccesses * fastDecay,
          s.recentFailures * fastDecay,
          s.recentInterruptions * fastDecay,
          latencyScore,
          3,
        );
        final fastWeight = min(
          ContractConstants.sourceFastBlendMaxWeight,
          (fastAttempts / ContractConstants.sourceFastBlendFullAttempts) *
              ContractConstants.sourceFastBlendMaxWeight,
        );
        baseScore = baseScore * (1 - fastWeight) + fastScore * fastWeight;
      }
    }

    if (s.consecutiveFailures > 0) {
      baseScore *= pow(
        ContractConstants.sourceConsecutiveFailureDecay,
        min(s.consecutiveFailures, ContractConstants.sourceConsecutiveFailureCap),
      ).toDouble();
    }
    return max(0.001, baseScore);
  }

  bool _isExploration(SourceStats? s, int now) {
    if (s == null) return true;
    return s.attempts < explorationSampleLimit ||
        s.lastAttemptAt == 0 ||
        now - s.lastAttemptAt > halfLifeMs;
  }

  List<ScoredCandidate> selectCandidates({
    required List<String> candidateSourceIds,
    required String platform,
    required String quality,
    int limit = 3,
    bool urgent = true,
    bool allowCooldownEscape = true,
    int? nowMs,
  }) {
    if (candidateSourceIds.isEmpty || limit <= 0) return const [];
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;

    var available = candidateSourceIds.where((id) {
      final s = getStats(id, platform, quality);
      return (s?.cooldownUntil ?? 0) <= now;
    }).toList();

    if (available.isEmpty && allowCooldownEscape) {
      available = List<String>.from(candidateSourceIds)
        ..sort((a, b) {
          final ca = getStats(a, platform, quality)?.cooldownUntil ?? 0;
          final cb = getStats(b, platform, quality)?.cooldownUntil ?? 0;
          return ca.compareTo(cb);
        });
      available = available.take(min(limit, available.length)).toList();
    }
    if (available.isEmpty) return const [];

    final scoreMap = {
      for (final id in available) id: scoreStats(getStats(id, platform, quality), nowMs: now),
    };
    final coldOrStale = available
        .where((id) => _isExploration(getStats(id, platform, quality), now))
        .toSet();

    final remaining = List<String>.from(available);
    final selected = <ScoredCandidate>[];

    void take(String id, bool explore) {
      remaining.remove(id);
      selected.add(ScoredCandidate(sourceId: id, score: scoreMap[id] ?? 0.001, exploration: explore));
    }

    String weightedPick(List<String> pool, List<double> weights) {
      final total = weights.fold<double>(0, (sum, w) => sum + max(0, w));
      if (total <= 0) return pool[_rng.nextInt(pool.length)];
      var cursor = _rng.nextDouble() * total;
      for (var i = 0; i < pool.length; i++) {
        cursor -= max(0, weights[i]);
        if (cursor <= 0) return pool[i];
      }
      return pool.last;
    }

    // 1. Deterministically lock #1 highest-scoring proven candidate
    final descProven = remaining.where((id) => !coldOrStale.contains(id)).toList()
      ..sort((a, b) => (scoreMap[b] ?? 0).compareTo(scoreMap[a] ?? 0));
    if (descProven.isNotEmpty && selected.length < limit) {
      take(descProven.first, false);
    }

    // 2. In urgent mode lock #2 & #3 proven candidates as well
    if (urgent && descProven.length > 1 && selected.length < limit) {
      take(descProven[1], false);
    }
    if (urgent && descProven.length > 2 && selected.length < limit) {
      take(descProven[2], false);
    }

    // 2b. On a brand-new install with no proven sources yet, deterministically lead
    //     with the highest cold-start prior source(s) so track #1 avoids slow/dead sources.
    if (descProven.isEmpty && selected.isEmpty) {
      final priorRanked = remaining.where(coldStartPriors.containsKey).toList()
        ..sort((a, b) => (coldStartPriors[b] ?? 0).compareTo(coldStartPriors[a] ?? 0));
      final priorLockCount =
          urgent ? min(3, min(limit, priorRanked.length)) : min(1, priorRanked.length);
      for (var i = 0; i < priorLockCount && selected.length < limit; i++) {
        take(priorRanked[i], true);
      }
    }

    // 3. Reserve 1 exploration slot when cold/stale candidates exist
    final explorePool = remaining.where(coldOrStale.contains).toList();
    if (explorePool.isNotEmpty && selected.length < limit) {
      final picked = weightedPick(
        explorePool,
        explorePool
            .map((id) {
              final prior = coldStartPriors[id] ?? 0.5;
              final base =
                  explorationWeight + 1.0 / (1.0 + (getStats(id, platform, quality)?.attempts ?? 0));
              return base * (0.4 + prior);
            })
            .toList(),
      );
      take(picked, true);
    }

    // 4. Fill remaining slots weighted by score (biased by prior when still cold)
    while (remaining.isNotEmpty && selected.length < limit) {
      final picked = weightedPick(
        remaining,
        remaining.map((id) {
          final base = scoreMap[id] ?? 0.001;
          final s = getStats(id, platform, quality);
          if (s == null || s.attempts < 1) {
            return base * (0.3 + (coldStartPriors[id] ?? 0.5));
          }
          return base;
        }).toList(),
      );
      take(picked, coldOrStale.contains(picked));
    }

    return selected;
  }

  void recordAttempt({
    required String sourceId,
    required String platform,
    required String quality,
    required String outcome, // 'success' | 'failure' | 'interrupted' | 'canceled'
    int? latencyMs,
    int? nowMs,
  }) {
    final now = nowMs ?? DateTime.now().millisecondsSinceEpoch;
    final key = scoreKey(sourceId, platform, quality);
    final s = _stats.putIfAbsent(key, SourceStats.new);
    s.lastAttemptAt = now;

    if (outcome == 'canceled') {
      s.canceled += 1;
      _db?.saveSourceScore(key, s.toJson());
      return;
    }

    // Decay existing counters before accumulating
    if (s.lastStatsAt > 0) {
      final d = _decay(max(0, now - s.lastStatsAt), halfLifeMs);
      s.attempts *= d;
      s.successes *= d;
      s.failures *= d;
      s.interruptions *= d;
    }
    if (s.recentLastStatsAt > 0) {
      final d = _decay(max(0, now - s.recentLastStatsAt), recentHalfLifeMs);
      s.recentAttempts *= d;
      s.recentSuccesses *= d;
      s.recentFailures *= d;
      s.recentInterruptions *= d;
    }

    s.attempts += 1;
    s.recentAttempts += 1;
    s.lastStatsAt = now;
    s.recentLastStatsAt = now;

    if (outcome == 'success') {
      s.successes += 1;
      s.recentSuccesses += 1;
      s.consecutiveFailures = 0;
      s.cooldownUntil = 0;
      if (latencyMs != null && latencyMs >= 0) {
        s.latencySamples += 1;
        s.latencyTotalMs += latencyMs;
        s.latencySamplesMs.add(latencyMs);
        if (s.latencySamplesMs.length > 20) {
          s.latencySamplesMs.removeAt(0);
        }
      }
    } else {
      if (outcome == 'interrupted') {
        s.interruptions += 1;
        s.recentInterruptions += 1;
      } else {
        s.failures += 1;
        s.recentFailures += 1;
      }
      s.consecutiveFailures += 1;
      // Don't hard-ban a proven healthy source on a single isolated track miss;
      // require 2+ consecutive failures before applying cooldown backoff.
      final isProven = s.successes >= 2 && s.successRate >= 0.5;
      if (!isProven || s.consecutiveFailures >= 2) {
        final effectiveFailures = isProven ? s.consecutiveFailures - 1 : s.consecutiveFailures;
        s.cooldownUntil = now + computeBackoffCooldownMs(effectiveFailures);
      }
    }

    _db?.saveSourceScore(key, s.toJson());
  }

  /// Releases cooldowns incurred during a track-wide failure (when every wave/source
  /// failed for an unplayable track) so one dead song never poisons healthy sources.
  void releaseTrackWideCooldown(
    Iterable<String> compositeSourceIds,
    String platform,
    String fallbackQuality,
  ) {
    for (final composite in compositeSourceIds) {
      final parts = composite.split('@');
      final rawSourceId = parts.first;
      final tier = parts.length > 1 ? parts[1] : fallbackQuality;
      final key = scoreKey(rawSourceId, platform, tier);
      final s = _stats[key];
      if (s == null) continue;
      if (s.consecutiveFailures > 0) {
        s.consecutiveFailures -= 1;
      }
      if (s.successes >= 1 || s.consecutiveFailures <= 1) {
        s.cooldownUntil = 0;
      }
      _db?.saveSourceScore(key, s.toJson());
    }
  }
}
