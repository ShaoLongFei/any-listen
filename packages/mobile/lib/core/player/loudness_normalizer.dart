import 'dart:math' as math;

/// Target loudness and anti-clipping constants matching Desktop/Web
/// (`packages/view-main/src/modules/player/audio/loudnessNormalizer.ts`).
class LoudnessConstants {
  const LoudnessConstants._();

  static const double defaultTargetLufs = -14.0;
  static const double minGainDb = -12.0;
  static const double maxGainDb = 9.0;
  static const double limiterHeadroomDb = -1.0;
  static const double defaultReplayGainReferenceLufs = -18.0;
  static const double absoluteSilenceGateLufs = -70.0;

  static const double defaultAttackTimeSec = 0.8;
  static const double defaultReleaseTimeSec = 2.5;

  /// SQLite `settings` table key for persisting loudness normalization toggle locally.
  static const String enabledSettingKey = 'loudness_normalization_enabled';
}

/// Optional track ReplayGain / integrated LUFS metadata.
class ReplayGainMetadata {
  const ReplayGainMetadata({
    this.trackGainDb,
    this.trackPeak,
    this.integratedLufs,
    this.referenceLufs,
  });

  /// ReplayGain track gain in dB (referenced to [referenceLufs], default -18 LUFS).
  final double? trackGainDb;

  /// Linear sample/true peak (e.g. 0.98). Used for anti-clipping headroom limiting.
  final double? trackPeak;

  /// Direct integrated loudness in LUFS if known.
  final double? integratedLufs;

  /// Reference loudness for [trackGainDb] (defaults to -18 LUFS per ReplayGain 2.0 / EBU R128).
  final double? referenceLufs;
}

/// Immutable gain computation output from [LoudnessNormalizer].
class LoudnessNormalizationResult {
  const LoudnessNormalizationResult({
    required this.enabled,
    required this.targetLufs,
    required this.gainDb,
    required this.linearGain,
    required this.wasPeakLimited,
  });

  static const LoudnessNormalizationResult unity = LoudnessNormalizationResult(
    enabled: false,
    targetLufs: LoudnessConstants.defaultTargetLufs,
    gainDb: 0.0,
    linearGain: 1.0,
    wasPeakLimited: false,
  );

  final bool enabled;
  final double targetLufs;
  final double gainDb;
  final double linearGain;
  final bool wasPeakLimited;
}

/// Predictive next-track prefetch trigger predicate shared by Mobile playback.
/// Fires at `<= 25s` remaining, or immediately for tracks shorter than `35s`.
bool shouldTriggerPredictivePrefetch({
  required Duration position,
  required Duration duration,
  required bool isPlaying,
  Duration remainingThreshold = const Duration(seconds: 25),
  Duration shortTrackThreshold = const Duration(seconds: 35),
}) {
  if (!isPlaying) return false;
  if (duration <= Duration.zero) return false;
  if (duration < shortTrackThreshold) return true;
  final safePos = position.isNegative ? Duration.zero : position;
  final remaining = duration - safePos;
  return remaining <= remainingThreshold;
}

/// Pure Dart cross-platform LUFS loudness normalization & anti-clipping math engine.
class LoudnessNormalizer {
  const LoudnessNormalizer({
    this.targetLufs = LoudnessConstants.defaultTargetLufs,
    this.minGainDb = LoudnessConstants.minGainDb,
    this.maxGainDb = LoudnessConstants.maxGainDb,
    this.headroomDb = LoudnessConstants.limiterHeadroomDb,
  });

  final double targetLufs;
  final double minGainDb;
  final double maxGainDb;
  final double headroomDb;

  /// Converts decibels to linear amplitude gain.
  static double dbToLinear(double db) {
    if (!db.isFinite) {
      return db == double.negativeInfinity ? 0.0 : 1.0;
    }
    return math.pow(10.0, db / 20.0).toDouble();
  }

  /// Converts linear amplitude to decibels (returns `-infinity` for silence).
  static double linearToDb(double linear) {
    if (!linear.isFinite || linear <= 1e-12) return double.negativeInfinity;
    return 20.0 * (math.log(linear) / math.ln10);
  }

  /// Clamps gain in dB into `[minDb, maxDb]` (default `[-12 dB, +9 dB]`).
  static double clampGainDb(
    double gainDb, {
    double minDb = LoudnessConstants.minGainDb,
    double maxDb = LoudnessConstants.maxGainDb,
  }) {
    if (!gainDb.isFinite) return 0.0;
    if (gainDb < minDb) return minDb;
    if (gainDb > maxDb) return maxDb;
    return gainDb;
  }

  /// Asymmetric exponential gain smoother (faster attack than release to avoid pumping).
  static double smoothGainDb(
    double currentDb,
    double targetDb,
    double dtSec, {
    double attackTimeSec = LoudnessConstants.defaultAttackTimeSec,
    double releaseTimeSec = LoudnessConstants.defaultReleaseTimeSec,
  }) {
    if (!currentDb.isFinite) return clampGainDb(targetDb);
    if (!targetDb.isFinite) return currentDb;
    final dt = dtSec.isFinite && dtSec > 0 ? dtSec : 0.0;
    if (dt == 0.0) return currentDb;
    final tau = targetDb < currentDb
        ? math.max(0.05, attackTimeSec)
        : math.max(0.1, releaseTimeSec);
    final alpha = 1.0 - math.exp(-dt / tau);
    return currentDb + (targetDb - currentDb) * alpha;
  }

  /// Computes normalized gain targeting [targetLufs] (default `-14 LUFS`) with
  /// anti-clipping headroom limiting (`-1 dBFS`) and `[-12 dB, +9 dB]` bounds.
  LoudnessNormalizationResult compute({
    bool enabled = true,
    ReplayGainMetadata? replayGain,
    double? measuredLufs,
  }) {
    if (!enabled) {
      return LoudnessNormalizationResult(
        enabled: false,
        targetLufs: targetLufs,
        gainDb: 0.0,
        linearGain: 1.0,
        wasPeakLimited: false,
      );
    }

    var rawGainDb = 0.0;
    if (replayGain?.integratedLufs != null && replayGain!.integratedLufs!.isFinite) {
      rawGainDb = targetLufs - replayGain.integratedLufs!;
    } else if (replayGain?.trackGainDb != null && replayGain!.trackGainDb!.isFinite) {
      final refLufs =
          (replayGain.referenceLufs != null && replayGain.referenceLufs!.isFinite)
              ? replayGain.referenceLufs!
              : LoudnessConstants.defaultReplayGainReferenceLufs;
      rawGainDb = replayGain.trackGainDb! + (targetLufs - refLufs);
    } else if (measuredLufs != null &&
        measuredLufs.isFinite &&
        measuredLufs > LoudnessConstants.absoluteSilenceGateLufs) {
      rawGainDb = targetLufs - measuredLufs;
    }

    var wasPeakLimited = false;
    final peak = replayGain?.trackPeak;
    if (peak != null && peak.isFinite && peak > 0.0) {
      final peakDb = linearToDb(peak);
      final maxSafeGainDb = headroomDb - peakDb;
      if (rawGainDb > maxSafeGainDb) {
        rawGainDb = maxSafeGainDb;
        wasPeakLimited = true;
      }
    }

    final clampedDb = clampGainDb(rawGainDb, minDb: minGainDb, maxDb: maxGainDb);
    return LoudnessNormalizationResult(
      enabled: true,
      targetLufs: targetLufs,
      gainDb: clampedDb,
      linearGain: dbToLinear(clampedDb),
      wasPeakLimited: wasPeakLimited,
    );
  }

  /// Applies [result] to a `[0.0, 1.0]` playback volume scalar (e.g. `just_audio` /
  /// AudioSession ducking), clamping safely to `[0.0, 1.0]` to prevent digital clipping.
  double applyVolumeScale(
    double baseVolume,
    LoudnessNormalizationResult result, {
    bool jamesDspHandlesBoost = false,
  }) {
    final safeBase = baseVolume.isFinite ? baseVolume.clamp(0.0, 1.0) : 1.0;
    if (!result.enabled) return safeBase;
    // When JamesDSP handles positive postGainDb (with JLimiter), only apply attenuation
    // on the stream volume so boost isn't clipped at 1.0 or double-applied.
    final factor = jamesDspHandlesBoost && result.linearGain > 1.0
        ? 1.0
        : result.linearGain.clamp(0.0, 1.0);
    return (safeBase * factor).clamp(0.0, 1.0);
  }

  /// Computes combined non-negative JamesDSP `postGainDb` (protected by JLimiter)
  /// from user post-gain plus any positive loudness normalization makeup gain.
  double computeJamesDspPostGainDb({
    required double userPostGainDb,
    required LoudnessNormalizationResult result,
  }) {
    final safeUser = userPostGainDb.isFinite ? userPostGainDb.clamp(0.0, 12.0) : 0.0;
    if (!result.enabled || result.gainDb <= 0.0) return safeUser;
    return (safeUser + result.gainDb).clamp(0.0, 12.0);
  }
}
