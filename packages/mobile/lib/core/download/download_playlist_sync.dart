import 'dart:math' as math;

import '../models/music_models.dart';
import '../storage/mobile_database.dart';
import 'download_models.dart';
import 'download_scheduler.dart';
import 'download_store.dart';
import 'download_types.dart';

typedef EnqueueOrBindTrackFn = void Function({
  required MusicTrack track,
  required String requestedQuality,
  required bool targetSingle,
  required String? targetCollectionId,
  required bool allowCellular,
  required int now,
});

/// Synchronizes auto-sync user playlists with offline download collections,
/// ignoring system lists (`default` and `last_played`).
class DownloadPlaylistSync {
  DownloadPlaylistSync({
    required this.store,
    required this.scheduler,
    required this.enqueueOrBindTrack,
    required this.removeCollection,
  });

  static const Set<String> ignoredPlaylistIds = {'default', 'last_played'};

  final DownloadStore store;
  final DownloadScheduler scheduler;
  final EnqueueOrBindTrackFn enqueueOrBindTrack;
  final Future<int> Function(String collectionId) removeCollection;

  Future<void> onUserPlaylistTracksAdded(
    String listId,
    List<MusicTrack> tracks,
  ) async {
    if (scheduler.isDisposed ||
        ignoredPlaylistIds.contains(listId) ||
        tracks.isEmpty) {
      return;
    }
    final colIds = store.findAutoSyncCollectionIdsByUserListId(listId);
    if (colIds.isEmpty) return;

    final now = DateTime.now().millisecondsSinceEpoch;
    for (final colId in colIds) {
      final col = store.getCollection(colId);
      if (col == null) continue;
      final existingTracks = store.getCollectionTracks(colId);
      final existingKeys = existingTracks.map((e) => e.trackKey).toSet();
      var nextPos = existingTracks.isEmpty
          ? MobileDatabase.sparsePositionStep
          : existingTracks.map((e) => e.position).reduce(math.max) +
              MobileDatabase.sparsePositionStep;

      final addedRows = <DownloadCollectionTrackRecord>[];
      for (final track in tracks) {
        final trackKey = buildTrackKey(track);
        if (!existingKeys.add(trackKey)) continue;

        final existingDownloaded = store.getDownloadedTrack(trackKey);
        final alreadySatisfied = existingDownloaded != null &&
            downloadQualityRank(existingDownloaded.actualQuality) >=
                downloadQualityRank(col.preferredQuality) &&
            store.audioFileExists(existingDownloaded.audioFileKey);

        addedRows.add(
          DownloadCollectionTrackRecord(
            collectionId: colId,
            trackKey: trackKey,
            position: nextPos,
            track: track,
            status: alreadySatisfied
                ? DownloadTaskStatus.completed
                : scheduler.initialTaskStatus(allowCellular: false),
            addedAt: now,
          ),
        );
        nextPos += MobileDatabase.sparsePositionStep;
      }

      if (addedRows.isNotEmpty) {
        store.upsertCollection(
          DownloadCollectionRecord(
            collectionId: col.collectionId,
            kind: col.kind,
            sourceListId: col.sourceListId,
            sourcePlatform: col.sourcePlatform,
            name: col.name,
            author: col.author,
            description: col.description,
            coverFileKey: col.coverFileKey,
            coverUrl: col.coverUrl,
            preferredQuality: col.preferredQuality,
            autoSync: col.autoSync,
            totalCount: existingKeys.length,
            createdAt: col.createdAt,
            updatedAt: now,
          ),
          addedRows,
        );
      }

      for (final track in tracks) {
        enqueueOrBindTrack(
          track: track,
          requestedQuality: col.preferredQuality,
          targetSingle: false,
          targetCollectionId: colId,
          allowCellular: false,
          now: now,
        );
      }
    }

    scheduler.emitNow();
    scheduler.pump();
  }

  Future<void> onUserPlaylistTracksRemoved(
    String listId,
    List<MusicTrack> tracks,
  ) async {
    if (scheduler.isDisposed ||
        ignoredPlaylistIds.contains(listId) ||
        tracks.isEmpty) {
      return;
    }
    final colIds = store.findAutoSyncCollectionIdsByUserListId(listId);
    if (colIds.isEmpty) return;

    final trackKeys = tracks.map(buildTrackKey).toSet();
    final cleanups = <Future<void>>[];
    for (final colId in colIds) {
      for (final task in store.listTasks()) {
        if (trackKeys.contains(task.trackKey) &&
            !task.targetSingle &&
            task.targetCollections.length == 1 &&
            task.targetCollections.first == colId) {
          scheduler.cancelRetryTimer(task.taskId);
          final cleanup = scheduler.cancelActiveTask(
            task.taskId,
            DownloadCancelReason.canceled,
          );
          if (cleanup != null) cleanups.add(cleanup);
        }
      }
      for (final trackKey in trackKeys) {
        store.detachTrackFromCollection(colId, trackKey);
      }
    }

    if (cleanups.isNotEmpty) {
      await scheduler.awaitCleanups(cleanups);
    }
    if (!scheduler.isDisposed) {
      scheduler.emitNow();
    }
  }

  Future<void> onUserPlaylistRenamed(String listId, String name) async {
    if (scheduler.isDisposed || ignoredPlaylistIds.contains(listId)) return;
    final trimmed = name.trim();
    if (trimmed.isEmpty) return;

    final colIds = <String>{
      ...store.findAutoSyncCollectionIdsByUserListId(listId),
      if (store.getCollection('user:$listId') != null) 'user:$listId',
    };
    for (final colId in colIds) {
      store.updateCollectionMeta(colId, name: trimmed);
    }
    if (colIds.isNotEmpty) {
      scheduler.emitNow();
    }
  }

  Future<void> onUserPlaylistDeleted(String listId) async {
    if (scheduler.isDisposed || ignoredPlaylistIds.contains(listId)) return;
    final colIds = store.findAutoSyncCollectionIdsByUserListId(listId);
    if (colIds.isEmpty) return;
    for (final colId in colIds) {
      await removeCollection(colId);
    }
  }
}
