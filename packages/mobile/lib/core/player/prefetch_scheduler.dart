import 'dart:async';
import 'dart:math' as math;

import '../models/music_models.dart';

/// Desktop-parity priority background prefetch scheduler (mirrors `prepare.ts` + `trackPrefetch.ts`):
/// - Priority owner lanes: `queue` (0) > `roam` (1) > `playlist`/`chart`/`search` (2) > `discover` (3)
/// - Up to [maxConcurrentAudio] (default 6) parallel background audio downloads
/// - Up to [maxConcurrentAssets] (default 4) parallel track asset prefetches (cover + lyric + hot comments)
class PrefetchScheduler {
  PrefetchScheduler({
    required this._prefetchAudio,
    this._prefetchAssets,
    int maxConcurrentAudio = 6,
    int maxConcurrentAssets = 4,
    this.maxTracksPerOwner = 40,
  })  : _maxConcurrentAudio = math.max(0, maxConcurrentAudio),
        _maxConcurrentAssets = math.max(0, maxConcurrentAssets);

  final Future<void> Function(MusicTrack track) _prefetchAudio;
  final Future<void> Function(MusicTrack track, {required bool includeComments})? _prefetchAssets;
  int _maxConcurrentAudio;
  int _maxConcurrentAssets;
  final int maxTracksPerOwner;

  int get maxConcurrentAudio => _maxConcurrentAudio;
  int get maxConcurrentAssets => _maxConcurrentAssets;

  /// Dynamically adjusts audio & asset prefetch concurrency (e.g. from `NetworkProbeService`).
  /// Values are clamped to >= 0 and active queues are immediately pumped if slots opened.
  void updateConcurrency({
    int? maxConcurrentAudio,
    int? maxConcurrentAssets,
  }) {
    if (_disposed) return;
    var pumpAudio = false;
    var pumpAssets = false;
    if (maxConcurrentAudio != null) {
      final clamped = math.max(0, maxConcurrentAudio);
      if (clamped != _maxConcurrentAudio) {
        _maxConcurrentAudio = clamped;
        pumpAudio = clamped > 0;
      }
    }
    if (maxConcurrentAssets != null) {
      final clamped = math.max(0, maxConcurrentAssets);
      if (clamped != _maxConcurrentAssets) {
        _maxConcurrentAssets = clamped;
        pumpAssets = clamped > 0;
      }
    }
    if (pumpAudio) _pumpAudio();
    if (pumpAssets) _pumpAssets();
  }

  final Map<String, List<MusicTrack>> _owners = {};
  final Set<String> _audioInFlight = {};
  final Set<String> _audioDone = {};
  int _activeAudio = 0;

  final List<({MusicTrack track, bool includeComments})> _assetQueue = [];
  final Set<String> _assetQueuedOrDone = {};
  int _activeAssets = 0;

  int _urgentHoldCount = 0;
  bool _disposed = false;

  /// Temporarily holds launching new background audio prefetches while a foreground
  /// user-initiated track resolution is racing on QuickJS / network.
  void beginUrgentPlayback() {
    _urgentHoldCount++;
  }

  void endUrgentPlayback() {
    if (_urgentHoldCount > 0) _urgentHoldCount--;
    if (_urgentHoldCount == 0) {
      _pumpAudio();
    }
  }

  static int ownerPriority(String owner) {
    if (owner == 'queue') return 0;
    if (owner == 'roam') return 1;
    if (owner.startsWith('playlist') ||
        owner.startsWith('chart') ||
        owner.startsWith('library') ||
        owner.startsWith('collection') ||
        owner.startsWith('search')) {
      return 2;
    }
    return 3;
  }

  /// Replaces the desired prefetch track list for [owner] and immediately pumps up to 6 concurrent workers.
  void claim(String owner, List<MusicTrack> tracks, {int? limit}) {
    if (_disposed) return;
    final cap = math.min(limit ?? maxTracksPerOwner, maxTracksPerOwner);
    final filtered = <MusicTrack>[];
    final seen = <String>{};
    for (final t in tracks) {
      if (t.id.isEmpty) continue;
      if (seen.add(t.id)) {
        filtered.add(t);
        if (filtered.length >= cap) break;
      }
    }
    if (filtered.isEmpty) {
      _owners.remove(owner);
    } else {
      _owners[owner] = filtered;
    }
    _pumpAudio();
  }

  /// Releases an owner slot (e.g. when leaving a detail page). Already-running downloads finish cleanly into cache.
  void release(String owner) {
    _owners.remove(owner);
  }

  /// Clears completion memory (e.g. when preferred audio quality changes in Settings) and re-pumps active owners.
  void resetQualityCache() {
    _audioDone.clear();
    _pumpAudio();
  }

  /// Removes a single track from completion memory so predictive next-track warmup can retry it cleanly.
  void forgetCompleted(String trackId) {
    if (trackId.isEmpty) return;
    _audioDone.remove(trackId);
  }

  /// Schedules background asset prefetch (cover + synced lyric, and optionally full 5-platform Top 50 comments).
  void scheduleAssets(
    MusicTrack track, {
    bool includeComments = false,
  }) {
    if (_disposed || track.id.isEmpty || _prefetchAssets == null) return;
    final key = '${track.id}::${includeComments ? "full" : "lite"}';
    final fullKey = '${track.id}::full';
    if (_assetQueuedOrDone.contains(key) || _assetQueuedOrDone.contains(fullKey)) {
      return;
    }
    _assetQueuedOrDone.add(key);
    if (_assetQueuedOrDone.length > 300) {
      _assetQueuedOrDone.remove(_assetQueuedOrDone.first);
    }
    _assetQueue.add((track: track, includeComments: includeComments));
    _pumpAssets();
  }

  /// Picks the highest-priority pending track across all active owners.
  MusicTrack? _pickNextPendingAudio() {
    MusicTrack? bestTrack;
    var bestScore = 1 << 30;

    for (final entry in _owners.entries) {
      final base = ownerPriority(entry.key) * 100;
      final list = entry.value;
      for (var i = 0; i < list.length; i++) {
        final track = list[i];
        if (_audioDone.contains(track.id) || _audioInFlight.contains(track.id)) {
          continue;
        }
        final score = base + i;
        if (score < bestScore) {
          bestScore = score;
          bestTrack = track;
        }
        break; // list is already ordered by index
      }
    }
    return bestTrack;
  }

  void _pumpAudio() {
    if (_disposed || _urgentHoldCount > 0) return;
    while (_activeAudio < _maxConcurrentAudio && _urgentHoldCount == 0) {
      final next = _pickNextPendingAudio();
      if (next == null) break;
      _audioInFlight.add(next.id);
      _activeAudio++;
      unawaited(() async {
        try {
          await _prefetchAudio(next);
          _audioDone.add(next.id);
          if (_audioDone.length > 400) {
            _audioDone.remove(_audioDone.first);
          }
        } catch (_) {
          // Mark attempted so a broken track doesn't starve the remaining queue in an infinite loop
          _audioDone.add(next.id);
        } finally {
          _audioInFlight.remove(next.id);
          _activeAudio--;
          _pumpAudio();
        }
      }());
    }
  }

  void _pumpAssets() {
    if (_disposed || _prefetchAssets == null) return;
    while (_activeAssets < _maxConcurrentAssets && _assetQueue.isNotEmpty) {
      final item = _assetQueue.removeAt(0);
      _activeAssets++;
      unawaited(() async {
        try {
          await _prefetchAssets(item.track, includeComments: item.includeComments);
        } catch (_) {
          // Silent background asset prefetch
        } finally {
          _activeAssets--;
          _pumpAssets();
        }
      }());
    }
  }

  int get activeAudioCount => _activeAudio;
  int get activeAssetCount => _activeAssets;
  bool get isUrgentPlayback => _urgentHoldCount > 0;

  void dispose() {
    _disposed = true;
    _owners.clear();
    _assetQueue.clear();
  }
}
