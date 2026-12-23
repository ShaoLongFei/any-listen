import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:path/path.dart' as p;

import 'package:any_listen_mobile/core/player/sound_effect_controller.dart';
import 'package:any_listen_mobile/core/storage/mobile_database.dart';

void main() {
  test('interpolateEqGainAtHz maps 10-band desktop presets smoothly onto JamesDSP 15-band axis', () {
    final subwoofer = kBuiltInEqPresets.firstWhere((e) => e.id == 'subwoofer');
    expect(interpolateEqGainAtHz(62, subwoofer.bandsDb), closeTo(7.0, 0.01));
    expect(interpolateEqGainAtHz(60, subwoofer.bandsDb), greaterThan(7.0));
    expect(interpolateEqGainAtHz(60, subwoofer.bandsDb), lessThan(8.0));
    expect(interpolateEqGainAtHz(3600, subwoofer.bandsDb), closeTo(0.0, 0.01));

    final vocal = kBuiltInEqPresets.firstWhere((e) => e.id == 'vocal');
    expect(interpolateEqGainAtHz(910, vocal.bandsDb), greaterThan(3.0));
    expect(interpolateEqGainAtHz(60, vocal.bandsDb), lessThan(-5.0));
  });

  test('SoundEffectController persists JamesDSP EQ, DBB, Stereo, Crossfeed, Reverb, Tube, PostGain & resets cleanly',
      () async {
    final dir = Directory.systemTemp.createTempSync('any_listen_fx_test_');
    final dbPath = p.join(dir.path, 'fx.sqlite');

    try {
      final db1 = MobileDatabase.open(dbPath);
      final fx1 = SoundEffectController(db: db1);
      expect(fx1.state.enabled, isFalse);
      expect(fx1.state.hasAnyActiveEffect, isFalse);

      final rock = kBuiltInEqPresets.firstWhere((e) => e.id == 'rock');
      await fx1.applyEqPreset(rock);
      await fx1.setBassGainDb(8.5);
      await fx1.setStereoLevel(0.65);
      await fx1.setCrossfeed(CrossfeedMode.hrtfSurround1);
      await fx1.setReverb(ReverbPreset.largeHall);
      await fx1.setTubeDriveDb(4.5);
      await fx1.setPostGainDb(-3.0);
      expect(fx1.state.postGainDb, 0.0);
      await fx1.setPostGainDb(3.0);
      await fx1.setSpeed(1.25);
      await fx1.setPitch(0.95);
      fx1.saveCustomPreset('我的摇滚');

      expect(fx1.state.enabled, isTrue);
      expect(fx1.state.hasAnyActiveEffect, isTrue);
      expect(fx1.state.toJamesDsp15Bands().length, 15);
      expect(fx1.state.customPresets.length, 1);
      expect(fx1.state.customPresets.first.name, '我的摇滚');
      fx1.dispose();
      db1.close();

      // Reopen database & verify full persistence
      final db2 = MobileDatabase.open(dbPath);
      final fx2 = SoundEffectController(db: db2);
      expect(fx2.state.enabled, isTrue);
      expect(fx2.state.bandGainsDb.length, 10);
      expect(fx2.state.bassGainDb, closeTo(8.5, 0.001));
      expect(fx2.state.stereoLevel, closeTo(0.65, 0.001));
      expect(fx2.state.crossfeed, CrossfeedMode.hrtfSurround1);
      expect(fx2.state.reverb, ReverbPreset.largeHall);
      expect(fx2.state.tubeDriveDb, closeTo(4.5, 0.001));
      expect(fx2.state.postGainDb, closeTo(3.0, 0.001));
      expect(fx2.state.speed, closeTo(1.25, 0.001));
      expect(fx2.state.pitch, closeTo(0.95, 0.001));
      expect(fx2.state.customPresets.length, 1);

      fx2.deleteCustomPreset(fx2.state.customPresets.first.id);
      expect(fx2.state.customPresets, isEmpty);

      await fx2.resetAll();
      expect(fx2.state.enabled, isFalse);
      expect(fx2.state.hasAnyActiveEffect, isFalse);
      expect(fx2.state.bassGainDb, 0.0);
      expect(fx2.state.stereoLevel, 0.0);
      expect(fx2.state.crossfeed, CrossfeedMode.off);
      expect(fx2.state.reverb, ReverbPreset.none);
      expect(fx2.state.tubeDriveDb, 0.0);
      expect(fx2.state.postGainDb, 0.0);
      expect(fx2.state.speed, 1.0);
      expect(fx2.state.pitch, 1.0);
      fx2.dispose();
      db2.close();
    } finally {
      dir.deleteSync(recursive: true);
    }
  });
}
