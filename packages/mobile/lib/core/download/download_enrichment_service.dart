import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import '../js_runtime/host_crypto.dart';
import '../models/music_models.dart';
import '../net/network_probe.dart';
import 'download_models.dart';
import 'download_store.dart';
import 'download_types.dart';

/// Handles cover and lyric fetching, persistence, and background backfill for
/// offline downloads. All persistence and file operations go through [store].
class DownloadEnrichmentService {
  DownloadEnrichmentService({
    required this.store,
    this.networkProbe,
    this.fetchCoverBytes,
    this.resolveCoverUrl,
    this.resolveLyric,
    required this.isDisposed,
    required this.onSnapshotDirty,
  });

  final DownloadStore store;
  final NetworkProbeService? networkProbe;
  final DownloadCoverFetcher? fetchCoverBytes;
  final DownloadCoverUrlResolver? resolveCoverUrl;
  final DownloadLyricResolver? resolveLyric;
  final bool Function() isDisposed;
  final void Function() onSnapshotDirty;

  bool _backfillingCovers = false;
  String? _queuedBackfillCollectionId;
  bool _queuedBackfillForce = false;
  final Set<String> _coverBackfillAttemptedKeys = {};

  /// Normalizes a candidate cover URL, rejecting placeholders like `no_pic`,
  /// `/undefined/`, and `/null/`, expanding `{size}` to `400`, and prepending
  /// `https:` for protocol-relative URLs.
  static String? normalizeCoverUrl(String? raw) {
    final trimmed = _normalizeOptional(raw);
    if (trimmed == null) return null;
    final lower = trimmed.toLowerCase();
    if (lower == 'no_pic' ||
        lower.contains('/undefined/') ||
        lower.endsWith('/undefined') ||
        lower.contains('/null/')) {
      return null;
    }
    var out = trimmed;
    if (out.contains('{size}')) {
      out = out.replaceAll('{size}', '400');
    }
    if (out.startsWith('//')) {
      out = 'https:$out';
    }
    if (!out.startsWith('http://') && !out.startsWith('https://')) {
      return null;
    }
    return out;
  }

  /// Detects image file extension from magic bytes, defaulting to `'jpg'`.
  static String detectImageExt(Uint8List bytes) {
    if (bytes.length >= 4 &&
        bytes[0] == 0x89 &&
        bytes[1] == 0x50 &&
        bytes[2] == 0x4e &&
        bytes[3] == 0x47) {
      return 'png';
    }
    if (bytes.length >= 12 &&
        bytes[0] == 0x52 &&
        bytes[1] == 0x49 &&
        bytes[2] == 0x46 &&
        bytes[3] == 0x46 &&
        bytes[8] == 0x57 &&
        bytes[9] == 0x45 &&
        bytes[10] == 0x42 &&
        bytes[11] == 0x50) {
      return 'webp';
    }
    return 'jpg';
  }

  /// Best-effort background backfill for already-downloaded tracks, pending
  /// collection tracks, and collections whose cover URL or local cover file
  /// was missing or broken.
  Future<int> backfillMissingCovers({
    String? prioritizeCollectionId,
    int maxPerRun = 300,
    bool force = false,
  }) async {
    if (isDisposed()) return 0;
    if (fetchCoverBytes == null && resolveCoverUrl == null) return 0;
    final probe = networkProbe;
    if (probe != null && probe.snapshot.transport == NetworkTransport.offline) {
      return 0;
    }
    if (_backfillingCovers) {
      if (prioritizeCollectionId != null) {
        _queuedBackfillCollectionId = prioritizeCollectionId;
      }
      if (force) {
        _queuedBackfillForce = true;
      }
      return 0;
    }

    _backfillingCovers = true;
    var updated = 0;
    try {
      if (force) {
        if (prioritizeCollectionId != null) {
          final colTracks = store.getCollectionTracks(prioritizeCollectionId);
          for (final ct in colTracks) {
            _coverBackfillAttemptedKeys.remove(ct.trackKey);
          }
        } else {
          _coverBackfillAttemptedKeys.clear();
        }
      }

      // 1. Prioritize downloaded tracks belonging to the requested collection
      final prioritizedKeys = <String>{};
      final prioritizedDownloaded = <DownloadedTrackRecord>[];
      if (prioritizeCollectionId != null) {
        for (final ct in store.getCollectionTracks(prioritizeCollectionId)) {
          final dt = ct.downloadedTrack;
          if (dt != null && prioritizedKeys.add(dt.trackKey)) {
            final hasLocal = dt.coverFileKey != null &&
                dt.coverFileKey!.isNotEmpty &&
                store.coverFileExists(dt.coverFileKey!);
            if (!hasLocal && !_coverBackfillAttemptedKeys.contains(dt.trackKey)) {
              prioritizedDownloaded.add(dt);
            }
          }
        }
      }

      final remainingDownloaded = store.listAllDownloadedTracks().where((rec) {
        if (prioritizedKeys.contains(rec.trackKey)) return false;
        if (_coverBackfillAttemptedKeys.contains(rec.trackKey)) return false;
        final hasLocal = rec.coverFileKey != null &&
            rec.coverFileKey!.isNotEmpty &&
            store.coverFileExists(rec.coverFileKey!);
        return !hasLocal;
      });

      final candidates = <DownloadedTrackRecord>[
        ...prioritizedDownloaded,
        ...remainingDownloaded,
      ].take(maxPerRun).toList();

      const batchSize = 3;
      for (var i = 0; i < candidates.length && !isDisposed(); i += batchSize) {
        if (probe != null &&
            probe.snapshot.transport == NetworkTransport.offline) {
          break;
        }
        final batch = candidates.skip(i).take(batchSize).toList();
        final results = await Future.wait<bool>(
          batch.map((rec) async {
            if (isDisposed()) return false;
            final track = rec.toMusicTrack();
            final resolved = await resolveAndPersistCover(
              track,
              existingCoverUrl: rec.coverUrl,
            );
            final resolvedUrl = resolved.coverUrl;
            final persistedKey = resolved.fileKey;

            if (isDisposed()) {
              if (resolved.newlyCreated) {
                store.deleteUnreferencedCoverBestEffort(persistedKey);
              }
              return false;
            }
            if (persistedKey == null) {
              _coverBackfillAttemptedKeys.add(rec.trackKey);
            }
            if (resolvedUrl == null && persistedKey == null) return false;

            final current = store.getDownloadedTrack(rec.trackKey);
            if (current == null) {
              if (resolved.newlyCreated) {
                store.deleteUnreferencedCoverBestEffort(persistedKey);
              }
              return false;
            }

            final currentHasLocal = current.coverFileKey != null &&
                current.coverFileKey!.isNotEmpty &&
                store.coverFileExists(current.coverFileKey!);
            if (currentHasLocal &&
                current.coverUrl != null &&
                current.coverUrl!.isNotEmpty) {
              if (resolved.newlyCreated &&
                  persistedKey != current.coverFileKey) {
                store.deleteUnreferencedCoverBestEffort(persistedKey);
              }
              return false;
            }

            final currentPicValid = normalizeCoverUrl(track.picUrl) != null;
            final nextTrackJson = resolvedUrl != null &&
                    (!currentPicValid || track.picUrl != resolvedUrl)
                ? jsonEncode(track.copyWith(picUrl: resolvedUrl).toJson())
                : null;
            if (persistedKey == null &&
                current.coverUrl == resolvedUrl &&
                nextTrackJson == null) {
              return false;
            }

            store.updateTrackCover(
              rec.trackKey,
              coverFileKey: persistedKey,
              coverUrl: resolvedUrl,
              trackJson: nextTrackJson,
            );
            return true;
          }),
        );
        final batchUpdated = results.where((ok) => ok).length;
        if (batchUpdated > 0) {
          updated += batchUpdated;
          onSnapshotDirty();
        }
      }

      // 2. Backfill pending/failed/paused collection tracks (not yet in downloaded_tracks)
      if (!isDisposed() && resolveCoverUrl != null) {
        final collections = store.getOverview().collections;
        final orderedCols = <DownloadCollectionRecord>[
          if (prioritizeCollectionId != null)
            ...collections.where((c) => c.collectionId == prioritizeCollectionId),
          ...collections.where((c) => c.collectionId != prioritizeCollectionId),
        ];
        final pendingTargets =
            <({String collectionId, DownloadCollectionTrackRecord row})>[];
        for (final col in orderedCols) {
          for (final ct in store.getCollectionTracks(col.collectionId)) {
            if (ct.downloadedTrack != null) continue;
            if (_coverBackfillAttemptedKeys.contains('col:${ct.trackKey}')) {
              continue;
            }
            if (normalizeCoverUrl(ct.toMusicTrack().picUrl) != null) continue;
            pendingTargets.add((collectionId: col.collectionId, row: ct));
          }
        }

        final cappedPending = pendingTargets.take(maxPerRun).toList();
        for (var i = 0; i < cappedPending.length && !isDisposed(); i += batchSize) {
          if (probe != null &&
              probe.snapshot.transport == NetworkTransport.offline) {
            break;
          }
          final batch = cappedPending.skip(i).take(batchSize).toList();
          final results = await Future.wait<bool>(
            batch.map((item) async {
              if (isDisposed()) return false;
              final track = item.row.toMusicTrack();
              final resolvedUrl = await _resolveEffectiveCoverUrl(track);
              if (isDisposed()) return false;
              if (resolvedUrl == null) {
                _coverBackfillAttemptedKeys.add('col:${item.row.trackKey}');
                return false;
              }
              final nextJson = jsonEncode(
                track.copyWith(picUrl: resolvedUrl).toJson(),
              );
              store.updateCollectionTrackJson(
                item.collectionId,
                item.row.trackKey,
                nextJson,
              );
              return true;
            }),
          );
          final batchUpdated = results.where((ok) => ok).length;
          if (batchUpdated > 0) {
            updated += batchUpdated;
            onSnapshotDirty();
          }
        }
      }

      // 3. Backfill collection covers (e.g. user playlists created without coverUrl)
      if (!isDisposed()) {
        var colUpdated = false;
        for (final col in store.getOverview().collections) {
          if (isDisposed()) break;
          final hasLocalCol = col.coverFileKey != null &&
              col.coverFileKey!.isNotEmpty &&
              store.coverFileExists(col.coverFileKey!);
          if (hasLocalCol) continue;

          String? colCoverUrl = normalizeCoverUrl(col.coverUrl);
          String? colCoverKey;
          if (colCoverUrl != null) {
            colCoverKey = await _fetchAndPersistCover(colCoverUrl);
          }
          if (colCoverKey == null) {
            final colTracks = store.getCollectionTracks(col.collectionId);
            for (final ct in colTracks) {
              final dt = ct.downloadedTrack;
              if (dt != null &&
                  dt.coverFileKey != null &&
                  dt.coverFileKey!.isNotEmpty &&
                  store.coverFileExists(dt.coverFileKey!)) {
                colCoverKey = dt.coverFileKey;
                colCoverUrl ??= normalizeCoverUrl(dt.coverUrl);
                break;
              }
              colCoverUrl ??= normalizeCoverUrl(dt?.coverUrl) ??
                  normalizeCoverUrl(ct.toMusicTrack().picUrl);
            }
          }
          if (isDisposed()) break;
          if (colCoverKey != null ||
              (colCoverUrl != null && colCoverUrl != col.coverUrl)) {
            if (store.getCollection(col.collectionId) != null) {
              store.updateCollectionMeta(
                col.collectionId,
                coverFileKey: colCoverKey,
                coverUrl: colCoverUrl,
              );
              colUpdated = true;
              updated++;
            }
          }
        }
        if (colUpdated && !isDisposed()) {
          onSnapshotDirty();
        }
      }
    } finally {
      _backfillingCovers = false;
    }

    if (!isDisposed() &&
        (_queuedBackfillCollectionId != null || _queuedBackfillForce)) {
      final nextColId = _queuedBackfillCollectionId;
      final nextForce = _queuedBackfillForce;
      _queuedBackfillCollectionId = null;
      _queuedBackfillForce = false;
      updated += await backfillMissingCovers(
        prioritizeCollectionId: nextColId,
        maxPerRun: maxPerRun,
        force: nextForce,
      );
    }
    return updated;
  }

  Future<({String? coverUrl, String? fileKey, bool newlyCreated})>
      resolveAndPersistCover(
    MusicTrack track, {
    String? existingCoverUrl,
  }) async {
    final directUrl = normalizeCoverUrl(track.picUrl) ??
        normalizeCoverUrl(existingCoverUrl);
    if (directUrl != null) {
      final fetched = await _fetchAndPersistCoverWithStatus(directUrl);
      if (fetched != null) {
        return (
          coverUrl: directUrl,
          fileKey: fetched.fileKey,
          newlyCreated: fetched.newlyCreated,
        );
      }
      if (isDisposed()) {
        return (coverUrl: null, fileKey: null, newlyCreated: false);
      }
      // Direct URL failed to download (e.g. expired/404/HTML): try fresh resolution.
      final freshUrl = await _resolveEffectiveCoverUrl(
        track,
        ignoreDirect: true,
      );
      if (freshUrl != null && freshUrl != directUrl && !isDisposed()) {
        final freshFetched = await _fetchAndPersistCoverWithStatus(freshUrl);
        return (
          coverUrl: freshUrl,
          fileKey: freshFetched?.fileKey,
          newlyCreated: freshFetched?.newlyCreated ?? false,
        );
      }
      return (coverUrl: directUrl, fileKey: null, newlyCreated: false);
    }

    final resolvedUrl = await _resolveEffectiveCoverUrl(
      track,
      ignoreDirect: true,
    );
    if (resolvedUrl == null || isDisposed()) {
      return (coverUrl: null, fileKey: null, newlyCreated: false);
    }
    final fetched = await _fetchAndPersistCoverWithStatus(resolvedUrl);
    return (
      coverUrl: resolvedUrl,
      fileKey: fetched?.fileKey,
      newlyCreated: fetched?.newlyCreated ?? false,
    );
  }

  Future<void> fetchAndPersistCollectionCover(
    String collectionId,
    String coverUrl,
  ) async {
    final key = await _fetchAndPersistCover(coverUrl);
    if (key == null || isDisposed()) return;
    if (store.getCollection(collectionId) == null) return;
    store.updateCollectionMeta(collectionId, coverFileKey: key);
    onSnapshotDirty();
  }

  Future<({bool hasLyric, bool newlyCreated})> fetchAndPersistLyricWithStatus(
    MusicTrack track,
  ) async {
    if (store.hasDownloadedLyric(track.id)) {
      return (hasLyric: true, newlyCreated: false);
    }
    final resolver = resolveLyric;
    if (resolver == null || isDisposed()) {
      return (hasLyric: false, newlyCreated: false);
    }
    try {
      final result = await resolver(track);
      if (result == null || result.lyric.trim().isEmpty || isDisposed()) {
        return (hasLyric: false, newlyCreated: false);
      }
      store.saveDownloadedLyric(
        track.id,
        name: track.name,
        singer: track.singer,
        interval: track.interval,
        lyric: result.lyric,
        tlyric: result.tlyric,
        rlyric: result.rlyric,
      );
      return (hasLyric: true, newlyCreated: true);
    } catch (_) {
      return (hasLyric: false, newlyCreated: false);
    }
  }

  Future<String?> _resolveEffectiveCoverUrl(
    MusicTrack track, {
    String? existingCoverUrl,
    bool ignoreDirect = false,
  }) async {
    if (!ignoreDirect) {
      final direct = normalizeCoverUrl(track.picUrl) ??
          normalizeCoverUrl(existingCoverUrl);
      if (direct != null) return direct;
    }
    final resolver = resolveCoverUrl;
    if (resolver == null || isDisposed()) return null;
    try {
      final queryTrack = ignoreDirect ? track.copyWith(picUrl: '') : track;
      final resolved = await resolver(queryTrack);
      return normalizeCoverUrl(resolved);
    } catch (_) {
      return null;
    }
  }

  Future<String?> _fetchAndPersistCover(String url) async {
    final result = await _fetchAndPersistCoverWithStatus(url);
    return result?.fileKey;
  }

  Future<({String fileKey, bool newlyCreated})?> _fetchAndPersistCoverWithStatus(
    String url,
  ) async {
    final fetcher = fetchCoverBytes;
    if (fetcher == null || isDisposed()) return null;
    try {
      final bytes = await fetcher(url);
      if (bytes == null || bytes.isEmpty || isDisposed()) return null;
      store.ensureDirectories();
      final ext = detectImageExt(bytes);
      final fileKey = '${HostCrypto.sha256(url).substring(0, 24)}.$ext';
      final finalFile = store.coverFileFor(fileKey);
      if (finalFile.existsSync() && finalFile.lengthSync() > 0) {
        return (fileKey: fileKey, newlyCreated: false);
      }
      final partFile = File('${finalFile.path}.part');
      try {
        partFile.writeAsBytesSync(bytes, flush: true);
        if (finalFile.existsSync()) finalFile.deleteSync();
        partFile.renameSync(finalFile.path);
        return (fileKey: fileKey, newlyCreated: true);
      } catch (_) {
        store.deleteFileBestEffort(partFile);
        return null;
      }
    } catch (_) {
      return null;
    }
  }

  static String? _normalizeOptional(String? value) {
    if (value == null) return null;
    final trimmed = value.trim();
    return trimmed.isEmpty ? null : trimmed;
  }
}
