import 'dart:async';

import 'package:flutter_test/flutter_test.dart';

import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/player/prefetch_scheduler.dart';
import 'package:koda_mobile/core/storage/mobile_database.dart';

MusicTrack _t(String id) => MusicTrack(
      id: id,
      name: 'Track $id',
      singer: 'Artist',
      source: 'kg',
      musicId: id,
    );

void main() {
  test('PrefetchScheduler enforces 6-way concurrency and owner priority (queue > roam > playlist > discover)',
      () async {
    final startedOrder = <String>[];
    final completers = <String, Completer<void>>{};
    var maxObservedConcurrency = 0;
    var active = 0;

    final scheduler = PrefetchScheduler(
      maxConcurrentAudio: 6,
      prefetchAudio: (track) async {
        active++;
        if (active > maxObservedConcurrency) maxObservedConcurrency = active;
        startedOrder.add(track.id);
        final c = Completer<void>();
        completers[track.id] = c;
        try {
          await c.future;
        } finally {
          active--;
        }
      },
    );

    // Claim lower-priority owners first, then higher-priority owners
    scheduler.claim('discover:kg', [_t('d1'), _t('d2')]);
    scheduler.claim('collection:top', [_t('p1'), _t('p2')]);
    scheduler.claim('roam', [_t('r1'), _t('r2')]);
    scheduler.claim('queue', [_t('q1'), _t('q2'), _t('q3')]);

    // First 6 slots fill immediately; discover starts first because it was claimed first,
    // then remaining 4 slots fill from collection & roam, capped at maxConcurrentAudio = 6.
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(maxObservedConcurrency, 6);
    expect(startedOrder.length, 6);

    // Complete one in-flight task -> next picked MUST be highest priority ('queue' -> q1)
    completers[startedOrder.first]!.complete();
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(startedOrder[6], 'kg:q1');

    // Complete all remaining
    while (completers.values.any((c) => !c.isCompleted)) {
      for (final c in List<Completer<void>>.from(completers.values)) {
        if (!c.isCompleted) c.complete();
      }
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }

    expect(startedOrder.toSet(), {
      'kg:d1',
      'kg:d2',
      'kg:p1',
      'kg:p2',
      'kg:r1',
      'kg:r2',
      'kg:q1',
      'kg:q2',
      'kg:q3',
    });

    // Calling resetQualityCache re-runs active owners
    startedOrder.clear();
    completers.clear();
    scheduler.resetQualityCache();
    await Future<void>.delayed(const Duration(milliseconds: 10));
    // Now queue is picked FIRST because all owners are already registered!
    expect(startedOrder.take(3).toList(), ['kg:q1', 'kg:q2', 'kg:q3']);

    for (final c in List<Completer<void>>.from(completers.values)) {
      if (!c.isCompleted) c.complete();
    }
    scheduler.dispose();
  });

  test('PrefetchScheduler yields launching new audio prefetches during urgent foreground playback',
      () async {
    final started = <String>[];
    final scheduler = PrefetchScheduler(
      maxConcurrentAudio: 3,
      prefetchAudio: (track) async {
        started.add(track.id);
      },
    );

    scheduler.beginUrgentPlayback();
    scheduler.claim('queue', [_t('u1'), _t('u2')]);
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(started, isEmpty);

    scheduler.endUrgentPlayback();
    await Future<void>.delayed(const Duration(milliseconds: 10));
    expect(started, ['kg:u1', 'kg:u2']);
    scheduler.dispose();
  });

  test('MobileDatabase defaults preferred_quality to 128k at schema user_version 1', () {
    final db = MobileDatabase.open(':memory:');
    expect(db.getSetting('preferred_quality'), '128k');
    expect(
      db.appDb.select('PRAGMA user_version').first.values.first,
      MobileDatabase.schemaVersion,
    );
    expect(db.getBoolSetting('download_wifi_only'), isFalse);
    db.close();
  });
}
