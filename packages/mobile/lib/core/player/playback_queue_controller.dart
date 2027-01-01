import 'dart:math';

import '../models/music_models.dart';
import '../storage/mobile_database.dart';

/// Result returned by [PlaybackQueueController.removeAt].
class QueueRemoveResult {
  const QueueRemoveResult({
    required this.changed,
    required this.becameEmpty,
    required this.shouldReloadCurrent,
    required this.currentIndex,
  });

  final bool changed;
  final bool becameEmpty;
  final bool shouldReloadCurrent;
  final int currentIndex;
}

/// Manages the active playback queue, Fisher-Yates shuffle bag, loop mode,
/// and SQLite persistence (`queue_current_index`, `loop_mode`, `play_list_music_info`).
class PlaybackQueueController {
  PlaybackQueueController({
    required this.db,
    Random? rng,
  }) : _rng = rng ?? Random();

  final MobileDatabase db;
  final Random _rng;

  List<MusicTrack> _queue = const [];
  int _currentIndex = -1;
  String? _queueContextId;
  PlaybackLoopMode _loopMode = PlaybackLoopMode.listLoop;
  List<String> _shuffleOrder = <String>[];

  List<MusicTrack> get queue => List.unmodifiable(_queue);
  int get currentIndex => _currentIndex;
  String? get queueContextId => _queueContextId;
  PlaybackLoopMode get loopMode => _loopMode;

  MusicTrack? get currentTrack =>
      (_currentIndex >= 0 && _currentIndex < _queue.length) ? _queue[_currentIndex] : null;

  /// Restores queue entries, current index, and loop mode from SQLite.
  void restoreFromDb() {
    final savedQueue = db.getPlayQueue();
    final savedIndex = int.tryParse(db.getSetting('queue_current_index') ?? '') ?? 0;
    final savedLoop = db.getSetting('loop_mode') ?? 'listLoop';
    final restoredLoop = PlaybackLoopMode.values.firstWhere(
      (m) => m.name == savedLoop,
      orElse: () => PlaybackLoopMode.listLoop,
    );
    final safeIdx = savedQueue.isEmpty ? -1 : savedIndex.clamp(0, savedQueue.length - 1);

    _queue = List<MusicTrack>.from(savedQueue);
    _currentIndex = safeIdx;
    _loopMode = restoredLoop;
    _shuffleOrder = <String>[];
    if (_loopMode == PlaybackLoopMode.shuffle && _queue.isNotEmpty) {
      _rebuildShuffleOrder(anchorTrackId: currentTrack?.id);
    }
  }

  /// Replaces the queue and persists it, optionally skipping recently unplayable tracks.
  /// Returns the selected starting index, or `-1` if [tracks] is empty.
  int playTracks(
    List<MusicTrack> tracks, {
    int startIndex = 0,
    String? queueContextId,
    bool skipKnownUnplayable = false,
    bool Function(String trackId)? isUnplayable,
  }) {
    if (tracks.isEmpty) return -1;
    var idx = startIndex.clamp(0, tracks.length - 1);
    if (skipKnownUnplayable && isUnplayable != null && tracks.length > 1) {
      for (var step = 0; step < 5 && step < tracks.length; step++) {
        final candidate = (idx + step) % tracks.length;
        if (!isUnplayable(tracks[candidate].id)) {
          idx = candidate;
          break;
        }
      }
    }

    _queue = List<MusicTrack>.from(tracks);
    _currentIndex = idx;
    _queueContextId = queueContextId;
    _shuffleOrder = <String>[];
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _rebuildShuffleOrder(anchorTrackId: _queue[idx].id);
    }
    db.savePlayQueue(_queue, currentIndex: idx);
    return idx;
  }

  /// Appends deduplicated tracks when [expectedContextId] matches (if provided).
  bool appendTracks(List<MusicTrack> tracks, {String? expectedContextId}) {
    if (tracks.isEmpty) return false;
    if (expectedContextId != null && _queueContextId != expectedContextId) return false;
    final existingIds = _queue.map((t) => t.id).toSet();
    final fresh = tracks.where((t) => !existingIds.contains(t.id)).toList();
    if (fresh.isEmpty) return false;

    _queue = [..._queue, ...fresh];
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _syncShuffleOrderWithQueue();
    }
    db.savePlayQueue(_queue, currentIndex: _currentIndex < 0 ? 0 : _currentIndex);
    return true;
  }

  /// Keeps tracks through [currentIndex] and replaces all upcoming tracks with [freshTracks].
  bool replaceUpcoming(List<MusicTrack> freshTracks, {String? expectedContextId}) {
    if (freshTracks.isEmpty) return false;
    if (expectedContextId != null && _queueContextId != expectedContextId) return false;

    final prefix = (_currentIndex >= 0 && _currentIndex < _queue.length)
        ? _queue.sublist(0, _currentIndex + 1)
        : <MusicTrack>[];
    final prefixIds = prefix.map((t) => t.id).toSet();
    final deduped = freshTracks.where((t) => !prefixIds.contains(t.id)).toList();
    _queue = [...prefix, ...deduped];
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _syncShuffleOrderWithQueue();
    }
    db.savePlayQueue(_queue, currentIndex: _currentIndex < 0 ? 0 : _currentIndex);
    return true;
  }

  /// Inserts or moves [track] immediately after the current track without shifting
  /// the currently playing track after itself.
  int addToQueueNext(MusicTrack track) {
    final currentTrackId = currentTrack?.id;
    if (currentTrackId != null && currentTrackId == track.id) {
      return _currentIndex;
    }

    final nextQueue = List<MusicTrack>.from(_queue)
      ..removeWhere((t) => t.id == track.id);
    final curIdx = currentTrackId != null
        ? nextQueue.indexWhere((t) => t.id == currentTrackId)
        : -1;
    final insertAt = (curIdx + 1).clamp(0, nextQueue.length);
    nextQueue.insert(insertAt, track);
    final nextIndex = curIdx < 0 ? 0 : curIdx;

    _queue = nextQueue;
    _currentIndex = nextIndex;
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _syncShuffleOrderWithQueue();
      if (currentTrackId != null) {
        _shuffleOrder.remove(track.id);
        final curPos = _shuffleOrder.indexOf(currentTrackId);
        if (curPos >= 0) {
          _shuffleOrder.insert(curPos + 1, track.id);
        } else {
          _shuffleOrder.add(track.id);
        }
      }
    }
    db.savePlayQueue(_queue, currentIndex: nextIndex);
    return nextIndex;
  }

  /// Removes the track at [index], preserving the current track pointer when possible.
  QueueRemoveResult removeAt(int index) {
    if (index < 0 || index >= _queue.length) {
      return QueueRemoveResult(
        changed: false,
        becameEmpty: false,
        shouldReloadCurrent: false,
        currentIndex: _currentIndex,
      );
    }

    final nextQueue = List<MusicTrack>.from(_queue)..removeAt(index);
    var nextIdx = _currentIndex;
    var becameEmpty = false;
    var shouldReloadCurrent = false;

    if (nextQueue.isEmpty) {
      nextIdx = -1;
      becameEmpty = true;
      _queueContextId = null;
      _shuffleOrder = <String>[];
    } else if (index < nextIdx) {
      nextIdx -= 1;
    } else if (index == nextIdx) {
      nextIdx = nextIdx.clamp(0, nextQueue.length - 1);
      shouldReloadCurrent = true;
    }

    _queue = nextQueue;
    _currentIndex = nextIdx;
    if (_loopMode == PlaybackLoopMode.shuffle && nextQueue.isNotEmpty) {
      _syncShuffleOrderWithQueue();
    }
    db.savePlayQueue(_queue, currentIndex: nextIdx < 0 ? 0 : nextIdx);
    return QueueRemoveResult(
      changed: true,
      becameEmpty: becameEmpty,
      shouldReloadCurrent: shouldReloadCurrent,
      currentIndex: nextIdx,
    );
  }

  /// Reorders the queue using Flutter `ReorderableListView` index semantics
  /// (when `oldIndex < newIndex`, `newIndex` is decremented by 1 before insertion).
  void reorder(int oldIndex, int newIndex) {
    if (oldIndex < 0 || oldIndex >= _queue.length) return;
    if (newIndex < 0 || newIndex > _queue.length) return;
    if (oldIndex < newIndex) {
      newIndex -= 1;
    }
    final nextQueue = List<MusicTrack>.from(_queue);
    final moved = nextQueue.removeAt(oldIndex);
    final targetIndex = newIndex.clamp(0, nextQueue.length);
    nextQueue.insert(targetIndex, moved);
    final curTrackId = currentTrack?.id;
    final nextIdx =
        curTrackId != null ? nextQueue.indexWhere((t) => t.id == curTrackId) : _currentIndex;

    _queue = nextQueue;
    _currentIndex = nextIdx;
    db.savePlayQueue(_queue, currentIndex: nextIdx < 0 ? 0 : nextIdx);
  }

  /// Clears the queue, current index, context ID, and shuffle bag.
  void clear() {
    _queue = const [];
    _currentIndex = -1;
    _queueContextId = null;
    _shuffleOrder = <String>[];
    db.savePlayQueue(const [], currentIndex: 0);
  }

  /// Cycles loop mode: `listLoop -> singleLoop -> shuffle -> listLoop` and persists it.
  PlaybackLoopMode cycleLoopMode() {
    final next = switch (_loopMode) {
      PlaybackLoopMode.listLoop => PlaybackLoopMode.singleLoop,
      PlaybackLoopMode.singleLoop => PlaybackLoopMode.shuffle,
      PlaybackLoopMode.shuffle => PlaybackLoopMode.listLoop,
    };
    _loopMode = next;
    db.setSetting('loop_mode', next.name);
    if (next == PlaybackLoopMode.shuffle) {
      _rebuildShuffleOrder(anchorTrackId: currentTrack?.id);
    } else {
      _shuffleOrder = <String>[];
    }
    return next;
  }

  /// Updates the current index if within bounds and optionally persists `queue_current_index`.
  bool setCurrentIndex(int index, {bool persist = true}) {
    if (index < 0 || index >= _queue.length) return false;
    _currentIndex = index;
    if (persist) {
      db.setSetting('queue_current_index', index.toString());
    }
    return true;
  }

  /// Replaces the track at [index] in place when bounds and `id` match, preserving
  /// `currentIndex` and shuffle order (e.g. for async cover-art enrichment).
  bool updateTrackAt(int index, MusicTrack updated) {
    if (index < 0 || index >= _queue.length) return false;
    if (_queue[index].id != updated.id) return false;
    final nextQueue = List<MusicTrack>.from(_queue);
    nextQueue[index] = updated;
    _queue = nextQueue;
    return true;
  }

  /// Seeds queue state directly for unit tests without writing to SQLite.
  void seedForTest(
    List<MusicTrack> tracks, {
    int currentIndex = 0,
    PlaybackLoopMode loopMode = PlaybackLoopMode.listLoop,
    String? queueContextId,
  }) {
    final safeIdx = tracks.isEmpty ? -1 : currentIndex.clamp(0, tracks.length - 1);
    _queue = List<MusicTrack>.from(tracks);
    _currentIndex = safeIdx;
    _loopMode = loopMode;
    _queueContextId = queueContextId;
    _shuffleOrder = <String>[];
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _rebuildShuffleOrder(anchorTrackId: currentTrack?.id);
    }
  }

  /// Non-mutating peek at the next [count] upcoming tracks respecting active loop & shuffle mode.
  /// Returns an empty list in [PlaybackLoopMode.singleLoop] so bandwidth isn't wasted prefetching.
  List<MusicTrack> peekUpcomingTracks(int count) {
    final len = _queue.length;
    if (len <= 1 || count <= 0 || _currentIndex < 0 || _loopMode == PlaybackLoopMode.singleLoop) {
      return const [];
    }
    final result = <MusicTrack>[];
    final curId = currentTrack?.id;
    final seen = <String>{?curId};

    if (_loopMode == PlaybackLoopMode.shuffle && _shuffleOrder.isNotEmpty) {
      final byId = <String, MusicTrack>{for (final t in _queue) t.id: t};
      final pos = curId != null ? _shuffleOrder.indexOf(curId) : -1;
      final start = pos >= 0 ? pos : 0;
      for (var step = 1; step < _shuffleOrder.length && result.length < count; step++) {
        final id = _shuffleOrder[(start + step) % _shuffleOrder.length];
        final track = byId[id];
        if (track != null && seen.add(track.id)) {
          result.add(track);
        }
      }
      return result;
    }

    for (var offset = 1; offset < len && result.length < count; offset++) {
      final t = _queue[(_currentIndex + offset) % len];
      if (seen.add(t.id)) {
        result.add(t);
      }
    }
    return result;
  }

  /// Non-mutating peek at the next track index for predictive prefetching.
  /// Returns `-1` when queue has <= 1 track or when [PlaybackLoopMode.singleLoop] is active.
  int peekNextIndex() {
    final len = _queue.length;
    if (len <= 1 || _currentIndex < 0 || _loopMode == PlaybackLoopMode.singleLoop) {
      return -1;
    }
    if (_loopMode != PlaybackLoopMode.shuffle) {
      return (_currentIndex + 1) % len;
    }
    if (_shuffleOrder.isEmpty) {
      return (_currentIndex + 1) % len;
    }
    final curId = currentTrack?.id;
    final pos = curId != null ? _shuffleOrder.indexOf(curId) : -1;
    if (pos >= 0 && pos + 1 < _shuffleOrder.length) {
      final idx = _queue.indexWhere((t) => t.id == _shuffleOrder[pos + 1]);
      if (idx >= 0 && idx != _currentIndex) return idx;
    }
    return (_currentIndex + 1) % len;
  }

  /// Computes the next track index according to the active loop mode and shuffle bag.
  int resolveNextIndex() {
    final len = _queue.length;
    if (len == 0) return -1;
    if (len == 1) return 0;
    if (_loopMode != PlaybackLoopMode.shuffle) {
      return (_currentIndex + 1) % len;
    }

    _syncShuffleOrderWithQueue();
    final curId = currentTrack?.id;
    final pos = curId != null ? _shuffleOrder.indexOf(curId) : -1;
    String nextId;
    if (pos >= 0 && pos + 1 < _shuffleOrder.length) {
      nextId = _shuffleOrder[pos + 1];
    } else {
      // Completed a full shuffle cycle: build a fresh bag whose first track is never curId.
      _rebuildShuffleOrder(avoidFirstTrackId: curId);
      nextId = _shuffleOrder.first;
    }
    final idx = _queue.indexWhere((t) => t.id == nextId);
    if (idx >= 0 && idx != _currentIndex) return idx;
    return (_currentIndex + 1) % len;
  }

  /// Computes the previous track index, walking back through shuffle history in shuffle mode.
  int resolvePreviousIndex() {
    final len = _queue.length;
    if (len == 0) return -1;
    if (len == 1) return 0;
    if (_loopMode != PlaybackLoopMode.shuffle) {
      return (_currentIndex - 1 + len) % len;
    }

    _syncShuffleOrderWithQueue();
    final curId = currentTrack?.id;
    final pos = curId != null ? _shuffleOrder.indexOf(curId) : -1;
    final prevId = pos > 0 ? _shuffleOrder[pos - 1] : _shuffleOrder.last;
    final idx = _queue.indexWhere((t) => t.id == prevId);
    if (idx >= 0 && idx != _currentIndex) return idx;
    return (_currentIndex - 1 + len) % len;
  }

  /// Fisher-Yates shuffle that anchors [anchorTrackId] at index 0 when provided,
  /// or avoids placing [avoidFirstTrackId] at index 0 when wrapping into a new cycle.
  void _rebuildShuffleOrder({String? anchorTrackId, String? avoidFirstTrackId}) {
    final ids = _queue.map((t) => t.id).toList();
    if (ids.length <= 1) {
      _shuffleOrder = ids;
      return;
    }
    if (anchorTrackId != null && ids.contains(anchorTrackId)) {
      final rest = ids.where((id) => id != anchorTrackId).toList();
      _fisherYates(rest);
      _shuffleOrder = <String>[anchorTrackId, ...rest];
      return;
    }
    _fisherYates(ids);
    if (avoidFirstTrackId != null && ids.first == avoidFirstTrackId) {
      final swapIdx = 1 + _rng.nextInt(ids.length - 1);
      final tmp = ids[0];
      ids[0] = ids[swapIdx];
      ids[swapIdx] = tmp;
    }
    _shuffleOrder = ids;
  }

  void _fisherYates(List<String> list) {
    for (var i = list.length - 1; i > 0; i--) {
      final j = _rng.nextInt(i + 1);
      final tmp = list[i];
      list[i] = list[j];
      list[j] = tmp;
    }
  }

  void _syncShuffleOrderWithQueue() {
    final queueIds = _queue.map((t) => t.id).toList();
    if (queueIds.length <= 1) {
      _shuffleOrder = queueIds;
      return;
    }
    if (_shuffleOrder.isEmpty) {
      _rebuildShuffleOrder(anchorTrackId: currentTrack?.id);
      return;
    }
    final queueSet = queueIds.toSet();
    final kept = _shuffleOrder.where(queueSet.contains).toList();
    final keptSet = kept.toSet();
    final added = queueIds.where((id) => !keptSet.contains(id)).toList();
    if (added.isNotEmpty) {
      _fisherYates(added);
      kept.addAll(added);
    }
    _shuffleOrder = kept;
  }
}
