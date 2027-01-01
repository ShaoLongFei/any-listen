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

class _QueueEntry {
  _QueueEntry({
    required this.itemId,
    required this.position,
    required this.track,
  });

  final String itemId;
  double position;
  MusicTrack track;
}

/// Manages the active playback queue with:
/// - Cached immutable `List<MusicTrack>` snapshot replaced ONLY on write (preserving
///   `identical(a.queue, b.queue)` short-circuiting for `_LowFreqPlayerBox`).
/// - O(1) `Map<String, int>` index by track ID for shuffle / navigation lookups.
/// - Incremental SQLite persistence on `queue_items` (sparse `REAL` ordering) and
///   `player_state` (persisting `queueContextId`, `loopMode`, `shuffleOrder`,
///   `currentItemId`, `currentTrackKey`).
class PlaybackQueueController {
  PlaybackQueueController({
    required this.db,
    Random? rng,
  }) : _rng = rng ?? Random();

  final MobileDatabase db;
  final Random _rng;

  List<_QueueEntry> _entries = <_QueueEntry>[];
  List<MusicTrack> _cachedQueue = const <MusicTrack>[];
  Map<String, int> _indexByTrackId = const <String, int>{};
  int _currentIndex = -1;
  String? _queueContextId;
  PlaybackLoopMode _loopMode = PlaybackLoopMode.listLoop;
  List<String> _shuffleOrder = <String>[];
  int _itemSeq = 0;

  /// Cached unmodifiable queue reference — identity changes ONLY when queue mutates.
  List<MusicTrack> get queue => _cachedQueue;
  int get currentIndex => _currentIndex;
  String? get queueContextId => _queueContextId;
  PlaybackLoopMode get loopMode => _loopMode;
  List<String> get shuffleOrder => List<String>.unmodifiable(_shuffleOrder);

  MusicTrack? get currentTrack =>
      (_currentIndex >= 0 && _currentIndex < _cachedQueue.length)
          ? _cachedQueue[_currentIndex]
          : null;

  String? get currentItemId =>
      (_currentIndex >= 0 && _currentIndex < _entries.length)
          ? _entries[_currentIndex].itemId
          : null;

  /// O(1) index lookup by track ID or canonical trackKey.
  int indexOfTrackId(String trackId) {
    final direct = _indexByTrackId[trackId];
    if (direct != null) return direct;
    final canonical = db.resolveCanonicalTrackKey(trackId);
    return _indexByTrackId[canonical] ?? -1;
  }

  String _allocateItemId(MusicTrack track) {
    final ts = DateTime.now().millisecondsSinceEpoch;
    return 'qi_${ts}_${_itemSeq++}_${track.trackKey}';
  }

  void _rebuildCachedSnapshot() {
    _cachedQueue = List<MusicTrack>.unmodifiable(
      _entries.map((e) => e.track),
    );
    final idxMap = <String, int>{};
    for (var i = 0; i < _entries.length; i++) {
      final t = _entries[i].track;
      idxMap[t.id] = i;
      idxMap[t.trackKey] = i;
    }
    _indexByTrackId = idxMap;
  }

  static QueueOriginKind? _inferOriginKind(String? contextId) {
    if (contextId == null || contextId.isEmpty) return null;
    if (contextId.startsWith('roam:')) return QueueOriginKind.roam;
    if (contextId.startsWith('chart:')) return QueueOriginKind.chart;
    if (contextId.startsWith('songlist:')) return QueueOriginKind.onlinePlaylist;
    if (contextId.startsWith('download:')) return QueueOriginKind.download;
    if (contextId.startsWith('search:')) return QueueOriginKind.search;
    if (contextId.startsWith('playlist:') || contextId.startsWith('library:')) {
      return QueueOriginKind.library;
    }
    return QueueOriginKind.manual;
  }

  void _persistPlayerPointer() {
    final cur = currentTrack;
    db.savePlayerState(
      currentItemId: currentItemId,
      clearCurrentItem: currentItemId == null,
      currentTrackKey: cur?.trackKey,
      clearCurrentTrack: cur == null,
      queueContextId: _queueContextId,
      clearQueueContext: _queueContextId == null,
      originKind: _inferOriginKind(_queueContextId),
      clearOrigin: _queueContextId == null,
      originId: _queueContextId,
      loopMode: _loopMode,
      shuffleOrder: _shuffleOrder,
    );
    db.setSetting('queue_current_index', (_currentIndex < 0 ? 0 : _currentIndex).toString());
    db.setSetting('loop_mode', _loopMode.name);
  }

  /// Restores queue items, current index, loop mode, `queueContextId`, and
  /// `shuffleOrder` from `app.sqlite`.
  void restoreFromDb() {
    final persistedItems = db.getQueueItems(bucket: QueueBucket.main);
    final playerState = db.getPlayerState();

    // Respect legacy setting keys if tests seeded settings directly before restoreFromDb.
    final legacyLoop = db.getSetting('loop_mode');
    final restoredLoop = legacyLoop != null && legacyLoop.isNotEmpty
        ? PlaybackLoopMode.values.firstWhere(
            (m) => m.name == legacyLoop,
            orElse: () => playerState.loopMode,
          )
        : playerState.loopMode;

    _entries = persistedItems
        .map(
          (item) => _QueueEntry(
            itemId: item.itemId,
            position: item.position,
            track: item.track,
          ),
        )
        .toList();
    _rebuildCachedSnapshot();

    var safeIdx = -1;
    if (_entries.isNotEmpty) {
      if (playerState.currentItemId != null) {
        final byItem = _entries.indexWhere(
          (e) => e.itemId == playerState.currentItemId,
        );
        if (byItem >= 0) safeIdx = byItem;
      }
      if (safeIdx < 0 && playerState.currentTrackKey != null) {
        final byTrack = indexOfTrackId(playerState.currentTrackKey!);
        if (byTrack >= 0) safeIdx = byTrack;
      }
      if (safeIdx < 0) {
        final savedIndex =
            int.tryParse(db.getSetting('queue_current_index') ?? '') ?? 0;
        safeIdx = savedIndex.clamp(0, _entries.length - 1);
      }
    }

    _currentIndex = safeIdx;
    _queueContextId = playerState.queueContextId;
    _loopMode = restoredLoop;
    _shuffleOrder = <String>[];
    if (_loopMode == PlaybackLoopMode.shuffle && _entries.isNotEmpty) {
      if (playerState.shuffleOrder.isNotEmpty) {
        _shuffleOrder = List<String>.from(playerState.shuffleOrder);
        _syncShuffleOrderWithQueue();
      } else {
        _rebuildShuffleOrder(anchorTrackId: currentTrack?.id);
      }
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

    final now = DateTime.now().millisecondsSinceEpoch;
    _entries = < _QueueEntry >[
      for (var i = 0; i < tracks.length; i++)
        _QueueEntry(
          itemId: _allocateItemId(tracks[i]),
          position: (i + 1) * MobileDatabase.sparsePositionStep,
          track: tracks[i],
        ),
    ];
    _rebuildCachedSnapshot();
    _currentIndex = idx;
    _queueContextId = queueContextId;
    _shuffleOrder = <String>[];
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _rebuildShuffleOrder(anchorTrackId: _cachedQueue[idx].id);
    }

    final originKind = _inferOriginKind(queueContextId);
    db.replaceQueueItems(
      [
        for (final entry in _entries)
          PersistedQueueItem(
            itemId: entry.itemId,
            bucket: QueueBucket.main,
            position: entry.position,
            track: entry.track,
            originKind: originKind,
            originId: queueContextId,
            addedAt: now,
          ),
      ],
      onlyBucket: QueueBucket.main,
    );
    _persistPlayerPointer();
    return idx;
  }

  /// Incrementally appends deduplicated tracks when [expectedContextId] matches.
  bool appendTracks(List<MusicTrack> tracks, {String? expectedContextId}) {
    if (tracks.isEmpty) return false;
    if (expectedContextId != null && _queueContextId != expectedContextId) {
      return false;
    }
    final existingIds = _entries.map((e) => e.track.id).toSet();
    final fresh = tracks.where((t) => existingIds.add(t.id)).toList();
    if (fresh.isEmpty) return false;

    final originKind = _inferOriginKind(_queueContextId);
    var prevPos = _entries.isEmpty ? null : _entries.last.position;
    for (final track in fresh) {
      final itemId = _allocateItemId(track);
      final pos = db.insertQueueItemIncremental(
        itemId: itemId,
        track: track,
        bucket: QueueBucket.main,
        prevPosition: prevPos,
        nextPosition: null,
        originKind: originKind,
        originId: _queueContextId,
      );
      _entries.add(_QueueEntry(itemId: itemId, position: pos, track: track));
      prevPos = pos;
    }
    _rebuildCachedSnapshot();
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _syncShuffleOrderWithQueue();
    }
    _persistPlayerPointer();
    return true;
  }

  /// Keeps tracks through [currentIndex] and replaces all upcoming tracks with [freshTracks].
  bool replaceUpcoming(
    List<MusicTrack> freshTracks, {
    String? expectedContextId,
  }) {
    if (freshTracks.isEmpty) return false;
    if (expectedContextId != null && _queueContextId != expectedContextId) {
      return false;
    }

    final keepCount = (_currentIndex >= 0 && _currentIndex < _entries.length)
        ? _currentIndex + 1
        : 0;
    final removedTail = _entries.sublist(keepCount);
    for (final old in removedTail) {
      db.removeQueueItemIncremental(old.itemId);
    }
    final prefix = _entries.sublist(0, keepCount);
    final prefixIds = prefix.map((e) => e.track.id).toSet();
    final deduped = freshTracks.where((t) => prefixIds.add(t.id)).toList();

    final originKind = _inferOriginKind(_queueContextId);
    var prevPos = prefix.isEmpty ? null : prefix.last.position;
    final appended = <_QueueEntry>[];
    for (final track in deduped) {
      final itemId = _allocateItemId(track);
      final pos = db.insertQueueItemIncremental(
        itemId: itemId,
        track: track,
        bucket: QueueBucket.main,
        prevPosition: prevPos,
        nextPosition: null,
        originKind: originKind,
        originId: _queueContextId,
      );
      appended.add(_QueueEntry(itemId: itemId, position: pos, track: track));
      prevPos = pos;
    }

    _entries = [...prefix, ...appended];
    _rebuildCachedSnapshot();
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _syncShuffleOrderWithQueue();
    }
    _persistPlayerPointer();
    return true;
  }

  /// Inserts or moves [track] immediately after the current track using incremental
  /// sparse `REAL` persistence (no full-table wipe).
  int addToQueueNext(MusicTrack track) {
    final currentTrackId = currentTrack?.id;
    if (currentTrackId != null && currentTrackId == track.id) {
      return _currentIndex;
    }

    // Remove any existing occurrence incrementally.
    final existingIdx = _entries.indexWhere((e) => e.track.id == track.id);
    if (existingIdx >= 0) {
      final removed = _entries.removeAt(existingIdx);
      db.removeQueueItemIncremental(removed.itemId);
    }

    final curIdx = currentTrackId != null
        ? _entries.indexWhere((e) => e.track.id == currentTrackId)
        : -1;
    final insertAt = (curIdx + 1).clamp(0, _entries.length);
    final prevPos = insertAt > 0 ? _entries[insertAt - 1].position : null;
    final nextPos =
        insertAt < _entries.length ? _entries[insertAt].position : null;

    final itemId = _allocateItemId(track);
    final newPos = db.insertQueueItemIncremental(
      itemId: itemId,
      track: track,
      bucket: QueueBucket.main,
      prevPosition: prevPos,
      nextPosition: nextPos,
      originKind: QueueOriginKind.manual,
    );

    // If rebalance happened inside SQLite, sync local positions.
    if (prevPos != null &&
        nextPos != null &&
        (nextPos - prevPos).abs() <
            MobileDatabase.sparsePositionRebalanceThreshold) {
      _entries.insert(
        insertAt,
        _QueueEntry(itemId: itemId, position: newPos, track: track),
      );
      _refreshPositionsFromDb();
    } else {
      _entries.insert(
        insertAt,
        _QueueEntry(itemId: itemId, position: newPos, track: track),
      );
    }

    final nextIndex = curIdx < 0 ? 0 : curIdx;
    _currentIndex = nextIndex;
    _rebuildCachedSnapshot();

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
    _persistPlayerPointer();
    return nextIndex;
  }

  /// Removes the track at [index] incrementally (single SQLite row `DELETE`).
  QueueRemoveResult removeAt(int index) {
    if (index < 0 || index >= _entries.length) {
      return QueueRemoveResult(
        changed: false,
        becameEmpty: false,
        shouldReloadCurrent: false,
        currentIndex: _currentIndex,
      );
    }

    final removed = _entries.removeAt(index);
    db.removeQueueItemIncremental(removed.itemId);

    var nextIdx = _currentIndex;
    var becameEmpty = false;
    var shouldReloadCurrent = false;

    if (_entries.isEmpty) {
      nextIdx = -1;
      becameEmpty = true;
      _queueContextId = null;
      _shuffleOrder = <String>[];
    } else if (index < nextIdx) {
      nextIdx -= 1;
    } else if (index == nextIdx) {
      nextIdx = nextIdx.clamp(0, _entries.length - 1);
      shouldReloadCurrent = true;
    }

    _currentIndex = nextIdx;
    _rebuildCachedSnapshot();
    if (_loopMode == PlaybackLoopMode.shuffle && _entries.isNotEmpty) {
      _syncShuffleOrderWithQueue();
    }
    _persistPlayerPointer();
    return QueueRemoveResult(
      changed: true,
      becameEmpty: becameEmpty,
      shouldReloadCurrent: shouldReloadCurrent,
      currentIndex: nextIdx,
    );
  }

  /// Reorders the queue incrementally using Flutter `ReorderableListView` index
  /// semantics with sparse `REAL` midpoint update + rebalance guard.
  void reorder(int oldIndex, int newIndex) {
    if (oldIndex < 0 || oldIndex >= _entries.length) return;
    if (newIndex < 0 || newIndex > _entries.length) return;
    if (oldIndex < newIndex) {
      newIndex -= 1;
    }
    if (oldIndex == newIndex) return;

    final curTrackId = currentTrack?.id;
    final moved = _entries.removeAt(oldIndex);
    final targetIndex = newIndex.clamp(0, _entries.length);
    final prevPos = targetIndex > 0 ? _entries[targetIndex - 1].position : null;
    final nextPos =
        targetIndex < _entries.length ? _entries[targetIndex].position : null;

    final newPos = db.moveQueueItemIncremental(
      itemId: moved.itemId,
      bucket: QueueBucket.main,
      targetIndex: targetIndex,
      prevPosition: prevPos,
      nextPosition: nextPos,
    );
    moved.position = newPos;
    _entries.insert(targetIndex, moved);
    if (prevPos != null &&
        nextPos != null &&
        (nextPos - prevPos).abs() <
            MobileDatabase.sparsePositionRebalanceThreshold) {
      _refreshPositionsFromDb();
    }

    _rebuildCachedSnapshot();
    _currentIndex =
        curTrackId != null ? indexOfTrackId(curTrackId) : _currentIndex;
    _persistPlayerPointer();
  }

  void _refreshPositionsFromDb() {
    final persisted = db.getQueueItems(bucket: QueueBucket.main);
    final posById = {for (final p in persisted) p.itemId: p.position};
    for (final e in _entries) {
      final updatedPos = posById[e.itemId];
      if (updatedPos != null) e.position = updatedPos;
    }
  }

  /// Clears the queue, current index, context ID, and shuffle bag.
  void clear() {
    _entries = <_QueueEntry>[];
    _rebuildCachedSnapshot();
    _currentIndex = -1;
    _queueContextId = null;
    _shuffleOrder = <String>[];
    db.replaceQueueItems(const <PersistedQueueItem>[], onlyBucket: QueueBucket.main);
    _persistPlayerPointer();
  }

  /// Cycles loop mode: `listLoop -> singleLoop -> shuffle -> listLoop` and persists it.
  PlaybackLoopMode cycleLoopMode() {
    final next = switch (_loopMode) {
      PlaybackLoopMode.listLoop => PlaybackLoopMode.singleLoop,
      PlaybackLoopMode.singleLoop => PlaybackLoopMode.shuffle,
      PlaybackLoopMode.shuffle => PlaybackLoopMode.listLoop,
    };
    _loopMode = next;
    if (next == PlaybackLoopMode.shuffle) {
      _rebuildShuffleOrder(anchorTrackId: currentTrack?.id);
    } else {
      _shuffleOrder = <String>[];
    }
    _persistPlayerPointer();
    return next;
  }

  /// Updates the current index if within bounds and optionally persists pointer state.
  bool setCurrentIndex(int index, {bool persist = true}) {
    if (index < 0 || index >= _entries.length) return false;
    _currentIndex = index;
    if (persist) {
      _persistPlayerPointer();
    }
    return true;
  }

  /// Replaces the track at [index] in place when bounds and `id` match, preserving
  /// `currentIndex` and shuffle order (e.g. for async cover-art enrichment).
  bool updateTrackAt(int index, MusicTrack updated) {
    if (index < 0 || index >= _entries.length) return false;
    if (_entries[index].track.id != updated.id) return false;
    _entries[index].track = updated;
    _rebuildCachedSnapshot();
    return true;
  }

  /// Seeds queue state directly for unit tests without writing to SQLite.
  void seedForTest(
    List<MusicTrack> tracks, {
    int currentIndex = 0,
    PlaybackLoopMode loopMode = PlaybackLoopMode.listLoop,
    String? queueContextId,
  }) {
    final safeIdx =
        tracks.isEmpty ? -1 : currentIndex.clamp(0, tracks.length - 1);
    _entries = <_QueueEntry>[
      for (var i = 0; i < tracks.length; i++)
        _QueueEntry(
          itemId: 'test_$i',
          position: (i + 1) * MobileDatabase.sparsePositionStep,
          track: tracks[i],
        ),
    ];
    _rebuildCachedSnapshot();
    _currentIndex = safeIdx;
    _loopMode = loopMode;
    _queueContextId = queueContextId;
    _shuffleOrder = <String>[];
    if (_loopMode == PlaybackLoopMode.shuffle) {
      _rebuildShuffleOrder(anchorTrackId: currentTrack?.id);
    }
  }

  /// Non-mutating peek at the next [count] upcoming tracks respecting active loop & shuffle mode.
  List<MusicTrack> peekUpcomingTracks(int count) {
    final len = _cachedQueue.length;
    if (len <= 1 ||
        count <= 0 ||
        _currentIndex < 0 ||
        _loopMode == PlaybackLoopMode.singleLoop) {
      return const [];
    }
    final result = <MusicTrack>[];
    final curId = currentTrack?.id;
    final seen = <String>{?curId};

    if (_loopMode == PlaybackLoopMode.shuffle && _shuffleOrder.isNotEmpty) {
      final pos = curId != null ? _shuffleOrder.indexOf(curId) : -1;
      final start = pos >= 0 ? pos : 0;
      for (var step = 1;
          step < _shuffleOrder.length && result.length < count;
          step++) {
        final id = _shuffleOrder[(start + step) % _shuffleOrder.length];
        final idx = indexOfTrackId(id);
        if (idx >= 0 && seen.add(_cachedQueue[idx].id)) {
          result.add(_cachedQueue[idx]);
        }
      }
      return result;
    }

    for (var offset = 1; offset < len && result.length < count; offset++) {
      final t = _cachedQueue[(_currentIndex + offset) % len];
      if (seen.add(t.id)) {
        result.add(t);
      }
    }
    return result;
  }

  /// Non-mutating peek at the next track index for predictive prefetching.
  int peekNextIndex() {
    final len = _cachedQueue.length;
    if (len <= 1 ||
        _currentIndex < 0 ||
        _loopMode == PlaybackLoopMode.singleLoop) {
      return -1;
    }
    if (_loopMode != PlaybackLoopMode.shuffle || _shuffleOrder.isEmpty) {
      return (_currentIndex + 1) % len;
    }
    final curId = currentTrack?.id;
    final pos = curId != null ? _shuffleOrder.indexOf(curId) : -1;
    if (pos >= 0 && pos + 1 < _shuffleOrder.length) {
      final idx = indexOfTrackId(_shuffleOrder[pos + 1]);
      if (idx >= 0 && idx != _currentIndex) return idx;
    }
    return (_currentIndex + 1) % len;
  }

  /// Computes the next track index according to the active loop mode and shuffle bag.
  int resolveNextIndex() {
    final len = _cachedQueue.length;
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
      _rebuildShuffleOrder(avoidFirstTrackId: curId);
      nextId = _shuffleOrder.first;
    }
    final idx = indexOfTrackId(nextId);
    if (idx >= 0 && idx != _currentIndex) return idx;
    return (_currentIndex + 1) % len;
  }

  /// Computes the previous track index, walking back through shuffle history in shuffle mode.
  int resolvePreviousIndex() {
    final len = _cachedQueue.length;
    if (len == 0) return -1;
    if (len == 1) return 0;
    if (_loopMode != PlaybackLoopMode.shuffle) {
      return (_currentIndex - 1 + len) % len;
    }

    _syncShuffleOrderWithQueue();
    final curId = currentTrack?.id;
    final pos = curId != null ? _shuffleOrder.indexOf(curId) : -1;
    final prevId = pos > 0 ? _shuffleOrder[pos - 1] : _shuffleOrder.last;
    final idx = indexOfTrackId(prevId);
    if (idx >= 0 && idx != _currentIndex) return idx;
    return (_currentIndex - 1 + len) % len;
  }

  void _rebuildShuffleOrder({
    String? anchorTrackId,
    String? avoidFirstTrackId,
  }) {
    final ids = _cachedQueue.map((t) => t.id).toList();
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
    final queueIds = _cachedQueue.map((t) => t.id).toList();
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
