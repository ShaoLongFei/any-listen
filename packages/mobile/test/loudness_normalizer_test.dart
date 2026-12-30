import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

import 'package:any_listen_mobile/core/player/loudness_normalizer.dart';
import 'package:any_listen_mobile/core/player/sound_effect_controller.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';

void main() {
  group('LoudnessNormalizer math & anti-clipping limiter', () {
    const normalizer = LoudnessNormalizer();

    test('dbToLinear, linearToDb, and clampGainDb enforce [-12 dB, +9 dB] bounds', () {
      expect(LoudnessNormalizer.dbToLinear(0.0), closeTo(1.0, 1e-9));
      expect(LoudnessNormalizer.dbToLinear(-6.0), closeTo(0.5011872, 1e-5));
      expect(LoudnessNormalizer.dbToLinear(6.0), closeTo(1.9952623, 1e-5));
      expect(LoudnessNormalizer.dbToLinear(double.negativeInfinity), 0.0);

      expect(LoudnessNormalizer.linearToDb(1.0), closeTo(0.0, 1e-9));
      expect(LoudnessNormalizer.linearToDb(0.0), double.negativeInfinity);

      expect(LoudnessNormalizer.clampGainDb(-20.0), LoudnessConstants.minGainDb);
      expect(LoudnessNormalizer.clampGainDb(25.0), LoudnessConstants.maxGainDb);
      expect(LoudnessNormalizer.clampGainDb(-3.5), -3.5);
      expect(LoudnessNormalizer.clampGainDb(double.nan), 0.0);
    });

    test('normalizes to -14 LUFS from ReplayGain, integratedLufs, and measuredLufs', () {
      // Loud track at -8 LUFS -> -6 dB attenuation
      final loud = normalizer.compute(measuredLufs: -8.0);
      expect(loud.enabled, isTrue);
      expect(loud.gainDb, closeTo(-6.0, 1e-6));
      expect(loud.linearGain, closeTo(0.5011872, 1e-5));
      expect(loud.wasPeakLimited, isFalse);

      // Quiet track at -28 LUFS -> clamped at +9 dB max boost
      final quiet = normalizer.compute(measuredLufs: -28.0);
      expect(quiet.gainDb, closeTo(LoudnessConstants.maxGainDb, 1e-6));

      // Extremely loud track at -1 LUFS -> clamped at -12 dB min gain
      final extreme = normalizer.compute(measuredLufs: -1.0);
      expect(extreme.gainDb, closeTo(LoudnessConstants.minGainDb, 1e-6));

      // ReplayGain 2.0 (-18 LUFS ref): trackGainDb = -4 dB => track is -14 LUFS => 0 dB gain
      final rgMatch = normalizer.compute(
        replayGain: const ReplayGainMetadata(trackGainDb: -4.0),
      );
      expect(rgMatch.gainDb, closeTo(0.0, 1e-6));
      expect(rgMatch.linearGain, closeTo(1.0, 1e-6));

      // Integrated LUFS takes precedence over measuredLufs
      final integrated = normalizer.compute(
        replayGain: const ReplayGainMetadata(integratedLufs: -20.0, trackPeak: 0.3),
        measuredLufs: -10.0,
      );
      expect(integrated.gainDb, closeTo(6.0, 1e-6));
    });

    test('anti-clipping headroom limiter caps boost at -1 dBFS ceiling', () {
      // Peak at -1 dBFS (~0.89125): requesting +4 dB boost must be limited to 0 dB
      final peakAtCeiling = LoudnessNormalizer.dbToLinear(-1.0);
      final limited = normalizer.compute(
        replayGain: ReplayGainMetadata(trackGainDb: 4.0, trackPeak: peakAtCeiling),
      );
      expect(limited.wasPeakLimited, isTrue);
      expect(limited.gainDb, closeTo(0.0, 1e-4));

      // Peak exceeding full scale (1.12 -> +0.98 dBFS): attenuates to protect -1 dBFS headroom
      final hotPeak = normalizer.compute(
        replayGain: const ReplayGainMetadata(integratedLufs: -16.0, trackPeak: 1.12),
      );
      expect(hotPeak.wasPeakLimited, isTrue);
      expect(hotPeak.gainDb, lessThan(-1.9));
    });

    test('disabled state returns unity gain and smoothGainDb attacks faster than release', () {
      final disabled = normalizer.compute(enabled: false, measuredLufs: -8.0);
      expect(disabled.enabled, isFalse);
      expect(disabled.gainDb, 0.0);
      expect(disabled.linearGain, 1.0);

      final down = LoudnessNormalizer.smoothGainDb(0.0, -6.0, 0.2);
      final up = LoudnessNormalizer.smoothGainDb(0.0, 6.0, 0.2);
      expect(down.abs(), greaterThan(up.abs()));
    });

    test('applyVolumeScale and computeJamesDspPostGainDb compose safely without clipping', () {
      final atten = normalizer.compute(measuredLufs: -8.0); // -6 dB
      expect(normalizer.applyVolumeScale(1.0, atten), closeTo(0.5011872, 1e-4));
      expect(normalizer.applyVolumeScale(0.5, atten), closeTo(0.2505936, 1e-4));

      final boost = normalizer.compute(
        replayGain: const ReplayGainMetadata(integratedLufs: -20.0, trackPeak: 0.3),
      ); // +6 dB
      expect(normalizer.applyVolumeScale(1.0, boost, jamesDspHandlesBoost: false), 1.0);
      expect(normalizer.applyVolumeScale(0.8, boost, jamesDspHandlesBoost: true), closeTo(0.8, 1e-6));
      expect(
        normalizer.computeJamesDspPostGainDb(userPostGainDb: 2.0, result: boost),
        closeTo(8.0, 1e-6),
      );
      expect(
        normalizer.computeJamesDspPostGainDb(userPostGainDb: 10.0, result: boost),
        closeTo(12.0, 1e-6),
      );
    });
  });

  group('Predictive prefetch trigger predicate', () {
    test('fires at <= 25s remaining and immediately for tracks < 35s', () {
      // Paused or zero duration never fires
      expect(
        shouldTriggerPredictivePrefetch(
          position: const Duration(seconds: 180),
          duration: const Duration(seconds: 200),
          isPlaying: false,
        ),
        isFalse,
      );
      expect(
        shouldTriggerPredictivePrefetch(
          position: Duration.zero,
          duration: Duration.zero,
          isPlaying: true,
        ),
        isFalse,
      );

      // Short tracks (< 35s) trigger immediately
      expect(
        shouldTriggerPredictivePrefetch(
          position: Duration.zero,
          duration: const Duration(seconds: 34),
          isPlaying: true,
        ),
        isTrue,
      );

      // Normal tracks (>= 35s) trigger only when remaining <= 25s
      expect(
        shouldTriggerPredictivePrefetch(
          position: const Duration(seconds: 174),
          duration: const Duration(seconds: 200),
          isPlaying: true,
        ),
        isFalse,
      );
      expect(
        shouldTriggerPredictivePrefetch(
          position: const Duration(seconds: 175),
          duration: const Duration(seconds: 200),
          isPlaying: true,
        ),
        isTrue,
      );
    });
  });

  group('SoundEffectController loudness normalization persistence', () {
    test('defaults to enabled=true and persists toggle locally in SQLite', () async {
      final dir = Directory.systemTemp.createTempSync('any_listen_lufs_test_');
      final dbPath = p.join(dir.path, 'lufs.sqlite');

      try {
        final db1 = MobileDatabase.open(dbPath);
        final fx1 = SoundEffectController(db: db1);
        expect(fx1.state.loudnessNormalizationEnabled, isTrue);
        expect(fx1.state.loudnessTargetLufs, LoudnessConstants.defaultTargetLufs);

        await fx1.setLoudnessNormalizationEnabled(false);
        expect(fx1.state.loudnessNormalizationEnabled, isFalse);
        expect(db1.getSetting(LoudnessConstants.enabledSettingKey), 'false');
        fx1.dispose();
        db1.close();

        final db2 = MobileDatabase.open(dbPath);
        final fx2 = SoundEffectController(db: db2);
        expect(fx2.state.loudnessNormalizationEnabled, isFalse);

        await fx2.setLoudnessNormalizationEnabled(true);
        expect(fx2.state.loudnessNormalizationEnabled, isTrue);
        expect(db2.getSetting(LoudnessConstants.enabledSettingKey), 'true');
        fx2.dispose();
        db2.close();
      } finally {
        dir.deleteSync(recursive: true);
      }
    });
  });
}
