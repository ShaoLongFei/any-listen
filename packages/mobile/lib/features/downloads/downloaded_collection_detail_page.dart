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
import '../player_sheet/play_detail_sheet.dart';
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
  bool _selectionMode = false;
  final Set<String> _selectedTrackKeys = <String>{};
  bool _removing = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        ref.read(mobileServicesProvider).downloadService.backfillMissingCovers(),
      );
    });
  }

  void _enterSelectionMode([String? initialTrackKey]) {
    setState(() {
      _selectionMode = true;
      _selectedTrackKeys.clear();
      if (initialTrackKey != null) {
        _selectedTrackKeys.add(initialTrackKey);
      }
    });
  }

  void _exitSelectionMode() {
    setState(() {
      _selectionMode = false;
      _selectedTrackKeys.clear();
    });
  }

  void _toggleSelect(String trackKey) {
    setState(() {
      if (_selectedTrackKeys.contains(trackKey)) {
        _selectedTrackKeys.remove(trackKey);
      } else {
        _selectedTrackKeys.add(trackKey);
      }
    });
  }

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

  Future<void> _confirmRemoveSelected(
    DownloadCollectionRecord col,
    List<DownloadCollectionTrackRecord> tracks,
  ) async {
    final validKeys = tracks
        .map((ct) => ct.trackKey)
        .where(_selectedTrackKeys.contains)
        .toList();
    if (validKeys.isEmpty || _removing) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('从离线歌单移除'),
        content: Text(
          '确定从「${col.name}」移除选中的 ${validKeys.length} 首曲目？未被其他已下载歌单或单曲引用的本地文件将一并清理。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: Theme.of(ctx).colorScheme.error,
              foregroundColor: Theme.of(ctx).colorScheme.onError,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _removing = true);
    final services = ref.read(mobileServicesProvider);
    try {
      for (final key in validKeys) {
        await services.downloadService.detachTrackFromCollection(
          col.collectionId,
          key,
        );
      }
      if (!mounted) return;
      _exitSelectionMode();
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(content: Text('已从歌单移除 ${validKeys.length} 首曲目')),
        );
    } finally {
      if (mounted) setState(() => _removing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    final overview = ref.watch(downloadOverviewProvider).asData?.value ??
        services.downloadService.snapshot;
    final playerSnap = ref.watch(playerSnapshotProvider).asData?.value;
    final activeTrackId = playerSnap?.currentTrack?.id;
    final isPlaying = playerSnap?.isPlaying ?? false;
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
    final canMultiDelete = !collection.autoSync && tracks.isNotEmpty;
    final allTrackKeys = tracks.map((ct) => ct.trackKey).toSet();
    final activeSelected = _selectedTrackKeys.intersection(allTrackKeys);
    final allSelected =
        allTrackKeys.isNotEmpty && activeSelected.length == allTrackKeys.length;
    final headerCover = resolveCollectionCover(services, collection);

    return PopScope(
      canPop: !_selectionMode,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _selectionMode) {
          _exitSelectionMode();
        }
      },
      child: SkinBackgroundShell(
        child: Scaffold(
          backgroundColor: Colors.transparent,
          appBar: AppBar(
            leading: _selectionMode
                ? IconButton(
                    tooltip: '退出多选',
                    icon: const Icon(Icons.close_rounded),
                    onPressed: _exitSelectionMode,
                  )
                : null,
            title: Text(
              _selectionMode ? '已选 ${activeSelected.length} 项' : collection.name,
            ),
            actions: _selectionMode
                ? [
                    TextButton(
                      onPressed: tracks.isEmpty
                          ? null
                          : () {
                              setState(() {
                                if (allSelected) {
                                  _selectedTrackKeys.clear();
                                } else {
                                  _selectedTrackKeys
                                    ..clear()
                                    ..addAll(allTrackKeys);
                                }
                              });
                            },
                      child: Text(allSelected ? '取消全选' : '全选'),
                    ),
                    const SizedBox(width: 6),
                  ]
                : [
                    if (canMultiDelete)
                      IconButton(
                        tooltip: '多选删除',
                        icon: const Icon(Icons.checklist_rounded),
                        onPressed: () => _enterSelectionMode(),
                      ),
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
                          url: headerCover.url,
                          localFilePath: headerCover.localPath,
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
                                  .retryCollectionFailed(
                                collection.collectionId,
                              );
                              if (context.mounted) {
                                ScaffoldMessenger.of(context)
                                  ..hideCurrentSnackBar()
                                  ..showSnackBar(
                                    SnackBar(
                                      content: Text(
                                        '已将 $failedCount 首失败曲目重新加入队列',
                                      ),
                                    ),
                                  );
                              }
                            },
                            icon: const Icon(Icons.refresh_rounded, size: 18),
                            label: Text('重试失败 ($failedCount)'),
                          ),
                        OutlinedButton.icon(
                          onPressed: () =>
                              _openQualitySheet(collection, tracks),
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
                  final isCompleted =
                      ct.status == DownloadTaskStatus.completed &&
                          ct.downloadedTrack != null;
                  final isActive = activeTrackId == track.id;
                  final isSelected = activeSelected.contains(ct.trackKey);
                  final statusBadge = _badgeForTrack(ct, cs, tokens);
                  final coverUrl =
                      (ct.downloadedTrack?.coverUrl?.trim().isNotEmpty ?? false)
                          ? ct.downloadedTrack!.coverUrl
                          : track.picUrl;

                  return Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Material(
                      color: (_selectionMode && isSelected)
                          ? cs.primaryContainer.withValues(alpha: 0.42)
                          : isActive
                              ? cs.secondaryContainer.withValues(alpha: 0.55)
                              : Colors.transparent,
                      borderRadius: BorderRadius.circular(14),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        onTap: () {
                          if (_selectionMode) {
                            _toggleSelect(ct.trackKey);
                            return;
                          }
                          if (isCompleted) {
                            if (isActive) {
                              if (!isPlaying) {
                                unawaited(services.audioHandler.play());
                              }
                            } else {
                              _playCompleted(
                                services,
                                tracks,
                                startTrackKey: ct.trackKey,
                              );
                            }
                            PlayDetailSheet.open(context);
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
                        onLongPress: (!_selectionMode && canMultiDelete)
                            ? () => _enterSelectionMode(ct.trackKey)
                            : null,
                        child: Padding(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 9,
                          ),
                          child: Row(
                            children: [
                              if (_selectionMode)
                                Padding(
                                  padding: const EdgeInsets.only(right: 4),
                                  child: Checkbox(
                                    value: isSelected,
                                    visualDensity: VisualDensity.compact,
                                    onChanged: (_) =>
                                        _toggleSelect(ct.trackKey),
                                  ),
                                )
                              else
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
                                url: coverUrl,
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
                              if (!_selectionMode) ...[
                                if (isCompleted)
                                  IconButton(
                                    tooltip:
                                        (isActive && isPlaying) ? '暂停' : '播放',
                                    visualDensity: VisualDensity.compact,
                                    icon: Icon(
                                      (isActive && isPlaying)
                                          ? Icons.pause_circle_filled_rounded
                                          : Icons.play_circle_outline_rounded,
                                      size: 24,
                                      color: isActive
                                          ? cs.primary
                                          : cs.onSurfaceVariant,
                                    ),
                                    onPressed: () {
                                      if (isActive) {
                                        if (isPlaying) {
                                          unawaited(
                                            services.audioHandler.pause(),
                                          );
                                        } else {
                                          unawaited(
                                            services.audioHandler.play(),
                                          );
                                        }
                                      } else {
                                        _playCompleted(
                                          services,
                                          tracks,
                                          startTrackKey: ct.trackKey,
                                        );
                                      }
                                    },
                                  )
                                else if (ct.status == DownloadTaskStatus.failed)
                                  IconButton(
                                    tooltip: '重试',
                                    visualDensity: VisualDensity.compact,
                                    icon: Icon(
                                      Icons.refresh_rounded,
                                      size: 20,
                                      color: cs.primary,
                                    ),
                                    onPressed: () {
                                      unawaited(
                                        services.downloadService
                                            .retryCollectionFailed(
                                          collection.collectionId,
                                          onlyTrackKey: ct.trackKey,
                                        ),
                                      );
                                      ScaffoldMessenger.of(context)
                                        ..hideCurrentSnackBar()
                                        ..showSnackBar(
                                          const SnackBar(
                                            content: Text('已重新加入下载队列'),
                                          ),
                                        );
                                    },
                                  ),
                              ],
                            ],
                          ),
                        ),
                      ),
                    ),
                  );
                }),
            ],
          ),
          bottomNavigationBar: _selectionMode
              ? Material(
                  color: cs.surfaceContainerHigh,
                  elevation: 4,
                  child: SafeArea(
                    top: false,
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
                      child: Row(
                        children: [
                          Expanded(
                            child: Text(
                              activeSelected.isNotEmpty
                                  ? '已选择 ${activeSelected.length} 首曲目'
                                  : '请选择要移除的曲目',
                              style: TextStyle(
                                fontSize: 13.5,
                                fontWeight: FontWeight.w600,
                                color: cs.onSurface,
                              ),
                            ),
                          ),
                          FilledButton.icon(
                            style: FilledButton.styleFrom(
                              backgroundColor: cs.error,
                              foregroundColor: cs.onError,
                            ),
                            onPressed: activeSelected.isNotEmpty && !_removing
                                ? () =>
                                    _confirmRemoveSelected(collection, tracks)
                                : null,
                            icon: const Icon(
                              Icons.delete_outline_rounded,
                              size: 18,
                            ),
                            label: Text(
                              activeSelected.isEmpty
                                  ? '删除'
                                  : '删除 (${activeSelected.length})',
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                )
              : null,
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
