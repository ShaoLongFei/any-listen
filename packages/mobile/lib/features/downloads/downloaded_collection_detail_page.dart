import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_models.dart';
import '../../core/download/download_service.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../widgets/cover_art_image.dart';
import 'download_quality_sheet.dart';
import 'downloads_screen.dart';

/// 100% offline-capable detail page for a downloaded playlist or chart snapshot.
class DownloadedCollectionDetailPage extends ConsumerStatefulWidget {
  const DownloadedCollectionDetailPage({
    super.key,
    required this.collectionId,
    this.initialCollection,
  });

  final String collectionId;
  final DownloadCollectionRecord? initialCollection;

  @override
  ConsumerState<DownloadedCollectionDetailPage> createState() =>
      _DownloadedCollectionDetailPageState();
}

class _DownloadedCollectionDetailPageState
    extends ConsumerState<DownloadedCollectionDetailPage> {
  bool _syncingOnline = false;

  DownloadCollectionMeta _metaFor(DownloadCollectionRecord col) {
    return DownloadCollectionMeta(
      collectionId: col.collectionId,
      kind: col.kind,
      sourceListId: col.sourceListId,
      sourcePlatform: col.sourcePlatform,
      name: col.name,
      author: col.author,
      description: col.description,
      coverUrl: col.coverUrl,
    );
  }

  Future<void> _openQualitySheet(
    DownloadCollectionRecord col,
    List<DownloadCollectionTrackRecord> tracks,
  ) {
    return DownloadQualitySheet.showForCollection(
      context,
      ref,
      collectionMeta: _metaFor(col),
      tracks: tracks.map((ct) => ct.toMusicTrack()).toList(),
      isUserPlaylist: col.kind == 'user',
    );
  }

  Future<void> _syncSnapshotOnline(DownloadCollectionRecord col) async {
    if (_syncingOnline || col.sourcePlatform == null) return;
    setState(() => _syncingOnline = true);
    final services = ref.read(mobileServicesProvider);
    final messenger = ScaffoldMessenger.of(context);
    try {
      List<MusicTrack> freshTracks;
      String? freshCover = col.coverUrl;
      String? freshAuthor = col.author;
      String? freshDesc = col.description;
      if (col.kind == 'chart') {
        freshTracks = await services.catalog.getTopSongsDetail(
          source: col.sourcePlatform!,
          boardId: col.sourceListId,
          forceRefresh: true,
        );
      } else {
        final (summary, loaded) = await services.catalog.getSonglistDetail(
          source: col.sourcePlatform!,
          id: col.sourceListId,
          forceRefresh: true,
        );
        freshTracks = loaded;
        freshCover = summary.img ?? freshCover;
        freshAuthor = summary.author ?? freshAuthor;
        freshDesc = summary.desc ?? freshDesc;
      }
      if (!mounted) return;
      await DownloadQualitySheet.showForCollection(
        context,
        ref,
        collectionMeta: DownloadCollectionMeta(
          collectionId: col.collectionId,
          kind: col.kind,
          sourceListId: col.sourceListId,
          sourcePlatform: col.sourcePlatform,
          name: col.name,
          author: freshAuthor,
          description: freshDesc,
          coverUrl: freshCover,
        ),
        tracks: freshTracks,
        isUserPlaylist: false,
      );
    } catch (e) {
      if (!mounted) return;
      final msg = FriendlyError.report(
        e,
        scope: 'downloads',
        db: services.db,
        fallback: '同步更新失败，请检查网络连接',
      );
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(msg)));
    } finally {
      if (mounted) {
        setState(() => _syncingOnline = false);
      }
    }
  }

  void _playCompleted(
    MobileAppServices services,
    List<DownloadCollectionTrackRecord> tracks, {
    String? startTrackKey,
  }) {
    final completed = tracks
        .where(
          (ct) =>
              ct.status == DownloadTaskStatus.completed &&
              ct.downloadedTrack != null,
        )
        .toList();
    if (completed.isEmpty) return;

    var startIndex = 0;
    if (startTrackKey != null) {
      final found = completed.indexWhere((ct) => ct.trackKey == startTrackKey);
      if (found >= 0) startIndex = found;
    }

    unawaited(
      services.audioHandler.playTracks(
        completed.map((ct) => ct.downloadedTrack!.toMusicTrack()).toList(),
        startIndex: startIndex,
      ),
    );
    final skipped = tracks.length - completed.length;
    if (startTrackKey == null && skipped > 0 && mounted) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text('已开始播放 ${completed.length} 首已离线曲目（跳过 $skipped 首未完成）'),
          ),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    final overview = ref.watch(downloadOverviewProvider).asData?.value ??
        services.downloadService.snapshot;
    final activeTrackId =
        ref.watch(playerSnapshotProvider).asData?.value.currentTrack?.id;
    final collection = overview.collections
            .where((c) => c.collectionId == widget.collectionId)
            .firstOrNull ??
        services.downloadStore.getCollection(widget.collectionId) ??
        widget.initialCollection;

    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;

    if (collection == null ||
        services.downloadStore.getCollection(widget.collectionId) == null) {
      return SkinBackgroundShell(
        child: Scaffold(
          backgroundColor: Colors.transparent,
          appBar: AppBar(title: Text(collection?.name ?? '离线歌单')),
          body: const Center(
            child: Text('该已下载歌单已被移除'),
          ),
        ),
      );
    }

    final tracks =
        services.downloadStore.getCollectionTracks(collection.collectionId);
    final completedCount = tracks
        .where(
          (ct) =>
              ct.status == DownloadTaskStatus.completed &&
              ct.downloadedTrack != null,
        )
        .length;
    final failedCount =
        tracks.where((ct) => ct.status == DownloadTaskStatus.failed).length;
    final canSyncOnline = (collection.kind == 'online' ||
            collection.kind == 'chart') &&
        collection.sourcePlatform != null &&
        collection.sourcePlatform!.isNotEmpty;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          title: Text(collection.name),
          actions: [
            IconButton(
              tooltip: '管理音质 / 同步',
              icon: const Icon(Icons.tune_rounded),
              onPressed: () => _openQualitySheet(collection, tracks),
            ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
          children: [
            // Header tonal card
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: cs.surfaceContainerLow,
                borderRadius: BorderRadius.circular(22),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      CoverArtImage(
                        url: collection.coverUrl,
                        localFilePath:
                            localCollectionCoverPath(services, collection),
                        width: 78,
                        height: 78,
                        borderRadius: 16,
                        iconSize: 30,
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              collection.name,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              style: JournalTheme.displaySerif(
                                fontSize: 19,
                                color: cs.onSurface,
                              ),
                            ),
                            if (collection.author != null &&
                                collection.author!.trim().isNotEmpty) ...[
                              const SizedBox(height: 3),
                              Text(
                                collection.author!,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: cs.onSurfaceVariant,
                                ),
                              ),
                            ],
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 6,
                              runSpacing: 4,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                DownloadStatusBadge(
                                  label: collectionSyncBadgeLabel(collection),
                                  icon: collection.autoSync
                                      ? Icons.sync_rounded
                                      : Icons.inventory_2_outlined,
                                  backgroundColor: collection.autoSync
                                      ? cs.primaryContainer
                                          .withValues(alpha: 0.8)
                                      : cs.secondaryContainer
                                          .withValues(alpha: 0.8),
                                  foregroundColor: collection.autoSync
                                      ? cs.onPrimaryContainer
                                      : cs.onSecondaryContainer,
                                ),
                                DownloadStatusBadge(
                                  label: formatDownloadQualityBadge(
                                    collection.preferredQuality,
                                  ),
                                  backgroundColor: tokens.washSoft,
                                  foregroundColor: tokens.muted,
                                ),
                              ],
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '已离线 $completedCount/${tracks.length} 首 · ${formatDownloadBytes(collection.totalSizeBytes)}',
                              style: JournalTheme.monoMeta(
                                fontSize: 11.5,
                                color: cs.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      FilledButton.icon(
                        onPressed: completedCount > 0
                            ? () => _playCompleted(services, tracks)
                            : null,
                        icon: const Icon(Icons.play_arrow_rounded, size: 18),
                        label: const Text('播放全部'),
                      ),
                      if (failedCount > 0)
                        FilledButton.tonalIcon(
                          onPressed: () async {
                            await services.downloadService
                                .retryCollectionFailed(collection.collectionId);
                            if (context.mounted) {
                              ScaffoldMessenger.of(context)
                                ..hideCurrentSnackBar()
                                ..showSnackBar(
                                  SnackBar(
                                    content: Text('已将 $failedCount 首失败曲目重新加入队列'),
                                  ),
                                );
                            }
                          },
                          icon: const Icon(Icons.refresh_rounded, size: 18),
                          label: Text('重试失败 ($failedCount)'),
                        ),
                      OutlinedButton.icon(
                        onPressed: () => _openQualitySheet(collection, tracks),
                        icon: const Icon(Icons.tune_rounded, size: 18),
                        label: const Text('管理音质 / 同步'),
                      ),
                      if (canSyncOnline)
                        OutlinedButton.icon(
                          onPressed: _syncingOnline
                              ? null
                              : () => _syncSnapshotOnline(collection),
                          icon: _syncingOnline
                              ? SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: cs.primary,
                                  ),
                                )
                              : const Icon(Icons.sync_rounded, size: 18),
                          label: Text(_syncingOnline ? '获取中…' : '同步更新'),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            if (tracks.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 42),
                child: Center(
                  child: Text(
                    '此离线歌单暂无曲目',
                    style: TextStyle(color: cs.onSurfaceVariant),
                  ),
                ),
              )
            else
              ...List.generate(tracks.length, (idx) {
                final ct = tracks[idx];
                final track = ct.downloadedTrack?.toMusicTrack() ??
                    ct.toMusicTrack();
                final isCompleted = ct.status == DownloadTaskStatus.completed &&
                    ct.downloadedTrack != null;
                final isActive = activeTrackId == track.id;
                final statusBadge = _badgeForTrack(ct, cs, tokens);

                return Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Material(
                    color: isActive
                        ? cs.secondaryContainer.withValues(alpha: 0.55)
                        : Colors.transparent,
                    borderRadius: BorderRadius.circular(14),
                    clipBehavior: Clip.antiAlias,
                    child: InkWell(
                      onTap: () {
                        if (isCompleted) {
                          _playCompleted(
                            services,
                            tracks,
                            startTrackKey: ct.trackKey,
                          );
                        } else if (ct.status == DownloadTaskStatus.failed) {
                          unawaited(
                            services.downloadService.retryCollectionFailed(
                              collection.collectionId,
                              onlyTrackKey: ct.trackKey,
                            ),
                          );
                          ScaffoldMessenger.of(context)
                            ..hideCurrentSnackBar()
                            ..showSnackBar(
                              const SnackBar(content: Text('已重新加入下载队列')),
                            );
                        } else {
                          ScaffoldMessenger.of(context)
                            ..hideCurrentSnackBar()
                            ..showSnackBar(
                              const SnackBar(content: Text('该曲目尚未下载完成')),
                            );
                        }
                      },
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 9,
                        ),
                        child: Row(
                          children: [
                            SizedBox(
                              width: 26,
                              child: Text(
                                '${idx + 1}'.padLeft(2, '0'),
                                style: JournalTheme.monoMeta(
                                  fontSize: 12,
                                  color: isActive
                                      ? cs.primary
                                      : cs.onSurfaceVariant,
                                  fontWeight: isActive
                                      ? FontWeight.w700
                                      : FontWeight.w500,
                                ),
                              ),
                            ),
                            CoverArtImage(
                              url: ct.downloadedTrack?.coverUrl ?? track.picUrl,
                              localFilePath: localDownloadCoverPath(
                                services,
                                ct.downloadedTrack,
                              ),
                              width: 46,
                              height: 46,
                              borderRadius: 11,
                              iconSize: 20,
                            ),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    track.name,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 14.5,
                                      fontWeight: isActive
                                          ? FontWeight.w700
                                          : FontWeight.w600,
                                      color: isCompleted
                                          ? (isActive
                                              ? cs.primary
                                              : cs.onSurface)
                                          : cs.onSurfaceVariant,
                                    ),
                                  ),
                                  const SizedBox(height: 3),
                                  Row(
                                    children: [
                                      statusBadge,
                                      const SizedBox(width: 6),
                                      Expanded(
                                        child: Text(
                                          track.singer,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: TextStyle(
                                            fontSize: 12,
                                            color: cs.onSurfaceVariant,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                            if (!collection.autoSync)
                              IconButton(
                                tooltip: '从歌单移除',
                                visualDensity: VisualDensity.compact,
                                icon: Icon(
                                  Icons.remove_circle_outline_rounded,
                                  size: 19,
                                  color: cs.onSurfaceVariant,
                                ),
                                onPressed: () => services.downloadService
                                    .detachTrackFromCollection(
                                  collection.collectionId,
                                  ct.trackKey,
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                );
              }),
          ],
        ),
      ),
    );
  }

  Widget _badgeForTrack(
    DownloadCollectionTrackRecord ct,
    ColorScheme cs,
    AppSkinTokens tokens,
  ) {
    if (ct.status == DownloadTaskStatus.completed &&
        ct.downloadedTrack != null) {
      return DownloadStatusBadge(
        label: formatDownloadQualityBadge(ct.downloadedTrack!.actualQuality),
        backgroundColor: cs.primaryContainer.withValues(alpha: 0.72),
        foregroundColor: cs.onPrimaryContainer,
      );
    }
    switch (ct.status) {
      case DownloadTaskStatus.failed:
        return DownloadStatusBadge(
          label: '下载失败',
          backgroundColor: cs.errorContainer,
          foregroundColor: cs.onErrorContainer,
        );
      case DownloadTaskStatus.downloading:
      case DownloadTaskStatus.resolving:
        return DownloadStatusBadge(
          label: '下载中',
          backgroundColor: cs.primaryContainer.withValues(alpha: 0.7),
          foregroundColor: cs.onPrimaryContainer,
        );
      case DownloadTaskStatus.waitingWifi:
        return DownloadStatusBadge(
          label: '等待 Wi-Fi',
          backgroundColor: cs.tertiaryContainer,
          foregroundColor: cs.onTertiaryContainer,
        );
      case DownloadTaskStatus.paused:
        return DownloadStatusBadge(
          label: '已暂停',
          backgroundColor: tokens.washSoft,
          foregroundColor: tokens.muted,
        );
      case DownloadTaskStatus.queued:
      case DownloadTaskStatus.completed:
        return DownloadStatusBadge(
          label: '排队中',
          backgroundColor: cs.secondaryContainer,
          foregroundColor: cs.onSecondaryContainer,
        );
    }
  }
}
