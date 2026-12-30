import 'dart:async';
import 'dart:math' as math;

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
  bool _refreshingCovers = false;
  bool _selectionMode = false;
  final Set<String> _selectedTrackKeys = <String>{};
  bool _removing = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        ref.read(mobileServicesProvider).downloadService.backfillMissingCovers(
              prioritizeCollectionId: widget.collectionId,
            ),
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

  Future<void> _retryAllFailed(
    DownloadCollectionRecord col,
    int failedCount,
  ) async {
    if (failedCount <= 0) return;
    final services = ref.read(mobileServicesProvider);
    await services.downloadService.retryCollectionFailed(col.collectionId);
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(content: Text('已将 $failedCount 首失败曲目重新加入队列')),
      );
  }

  Future<void> _refreshMissingCovers(DownloadCollectionRecord col) async {
    if (_refreshingCovers) return;
    setState(() => _refreshingCovers = true);
    final services = ref.read(mobileServicesProvider);
    final messenger = ScaffoldMessenger.of(context);
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        const SnackBar(
          content: Text('正在补全缺失的歌曲封面…'),
          duration: Duration(seconds: 2),
        ),
      );
    try {
      final count = await services.downloadService.backfillMissingCovers(
        prioritizeCollectionId: col.collectionId,
        force: true,
      );
      if (!mounted) return;
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(
              count > 0 ? '已补全 $count 张歌曲封面' : '当前歌单封面已为最新',
            ),
          ),
        );
    } finally {
      if (mounted) setState(() => _refreshingCovers = false);
    }
  }

  Future<void> _confirmDeleteCollection(DownloadCollectionRecord col) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(col.autoSync ? '关闭离线同步并删除' : '删除离线歌单'),
        content: Text(
          col.autoSync
              ? '确定关闭「${col.name}」的离线同步并移除离线记录？仅清理未被其他歌单或单曲引用的本地文件。'
              : '确定删除离线歌单「${col.name}」？仅清理未被其他歌单或单曲引用的本地文件。',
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
    final services = ref.read(mobileServicesProvider);
    final freed =
        await services.downloadService.removeCollection(col.collectionId);
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    Navigator.of(context).pop();
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            freed > 0
                ? '已删除离线歌单，释放 $freed 个无引用文件'
                : '已删除离线歌单「${col.name}」',
          ),
        ),
      );
  }

  Future<void> _openManageSheet({
    required MobileAppServices services,
    required DownloadCollectionRecord collection,
    required List<DownloadCollectionTrackRecord> tracks,
    required int completedCount,
    required int failedCount,
    required bool canSyncOnline,
    required bool canMultiDelete,
    required ({String? url, String? localPath}) headerCover,
  }) async {
    final action = await showModalBottomSheet<_CollectionManageAction>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (sheetCtx) => _CollectionManageSheet(
        collection: collection,
        totalCount: tracks.length,
        completedCount: completedCount,
        failedCount: failedCount,
        canSyncOnline: canSyncOnline,
        canMultiDelete: canMultiDelete,
        syncingOnline: _syncingOnline,
        refreshingCovers: _refreshingCovers,
        headerCover: headerCover,
      ),
    );
    if (!mounted || action == null) return;
    switch (action) {
      case _CollectionManageAction.qualityAndSync:
        await _openQualitySheet(collection, tracks);
      case _CollectionManageAction.syncOnline:
        await _syncSnapshotOnline(collection);
      case _CollectionManageAction.retryFailed:
        await _retryAllFailed(collection, failedCount);
      case _CollectionManageAction.refreshCovers:
        await _refreshMissingCovers(collection);
      case _CollectionManageAction.multiDelete:
        _enterSelectionMode();
      case _CollectionManageAction.deleteCollection:
        await _confirmDeleteCollection(collection);
    }
  }

  void _playCompleted(
    MobileAppServices services,
    List<DownloadCollectionTrackRecord> tracks, {
    String? startTrackKey,
    bool shuffle = false,
  }) {
    final completed = tracks
        .where(
          (ct) =>
              ct.status == DownloadTaskStatus.completed &&
              ct.downloadedTrack != null,
        )
        .toList();
    if (completed.isEmpty) return;

    final queue =
        completed.map((ct) => ct.downloadedTrack!.toMusicTrack()).toList();
    var startIndex = 0;
    if (shuffle) {
      queue.shuffle(math.Random());
    } else if (startTrackKey != null) {
      final found = completed.indexWhere((ct) => ct.trackKey == startTrackKey);
      if (found >= 0) startIndex = found;
    }

    unawaited(
      services.audioHandler.playTracks(queue, startIndex: startIndex),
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
    final isPartiallyOffline =
        tracks.isNotEmpty && completedCount < tracks.length;
    final completionRatio = tracks.isNotEmpty
        ? (completedCount / tracks.length).clamp(0.0, 1.0)
        : 0.0;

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
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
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
                      tooltip: '歌单管理',
                      icon: _syncingOnline
                          ? SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: cs.primary,
                              ),
                            )
                          : Badge(
                              isLabelVisible: failedCount > 0,
                              backgroundColor: cs.error,
                              smallSize: 8,
                              child: const Icon(Icons.more_horiz_rounded),
                            ),
                      onPressed: () => _openManageSheet(
                        services: services,
                        collection: collection,
                        tracks: tracks,
                        completedCount: completedCount,
                        failedCount: failedCount,
                        canSyncOnline: canSyncOnline,
                        canMultiDelete: canMultiDelete,
                        headerCover: headerCover,
                      ),
                    ),
                    const SizedBox(width: 4),
                  ],
          ),
          body: CustomScrollView(
            slivers: [
              // Editorial Hero Header
              SliverToBoxAdapter(
                child: Container(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 18),
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [
                        cs.primaryContainer.withValues(alpha: 0.30),
                        tokens.hasBackdrop ? Colors.transparent : cs.surface,
                      ],
                    ),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Container(
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(18),
                              boxShadow: [
                                BoxShadow(
                                  color: cs.primary.withValues(alpha: 0.14),
                                  blurRadius: 18,
                                  offset: const Offset(0, 6),
                                ),
                              ],
                            ),
                            child: CoverArtImage(
                              url: headerCover.url,
                              localFilePath: headerCover.localPath,
                              width: 108,
                              height: 108,
                              borderRadius: 18,
                              iconSize: 36,
                            ),
                          ),
                          const SizedBox(width: 15),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  collection.name,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: JournalTheme.displaySerif(
                                    fontSize: 19.5,
                                    color: cs.onSurface,
                                  ),
                                ),
                                if (collection.author != null &&
                                    collection.author!.trim().isNotEmpty) ...[
                                  const SizedBox(height: 5),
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
                                const SizedBox(height: 8),
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 5,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    DownloadStatusBadge(
                                      label: collectionSyncBadgeLabel(collection),
                                      icon: collection.autoSync
                                          ? Icons.sync_rounded
                                          : Icons.inventory_2_outlined,
                                      backgroundColor: collection.autoSync
                                          ? cs.primaryContainer
                                              .withValues(alpha: 0.82)
                                          : cs.secondaryContainer
                                              .withValues(alpha: 0.82),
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
                                    if (failedCount > 0)
                                      DownloadStatusBadge(
                                        label: '$failedCount 首失败',
                                        backgroundColor: cs.errorContainer
                                            .withValues(alpha: 0.85),
                                        foregroundColor: cs.onErrorContainer,
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 8),
                                Text(
                                  '已离线 $completedCount/${tracks.length} 首 · ${formatDownloadBytes(collection.totalSizeBytes)}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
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
                      if (isPartiallyOffline) ...[
                        const SizedBox(height: 14),
                        ClipRRect(
                          borderRadius: BorderRadius.circular(4),
                          child: LinearProgressIndicator(
                            value: completionRatio,
                            minHeight: 4,
                            backgroundColor:
                                cs.surfaceContainerHighest.withValues(alpha: 0.7),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),

              // Clean single-row playback control bar
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 2, 16, 12),
                  child: Row(
                    children: [
                      FilledButton.icon(
                        style: FilledButton.styleFrom(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 18,
                            vertical: 11,
                          ),
                        ),
                        onPressed: completedCount > 0
                            ? () => _playCompleted(services, tracks)
                            : null,
                        icon: const Icon(Icons.play_arrow_rounded, size: 20),
                        label: const Text('播放全部'),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Text(
                          completedCount == tracks.length
                              ? '共 ${tracks.length} 首离线曲目'
                              : '$completedCount 首可离线播放',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: JournalTheme.monoMeta(
                            fontSize: 12,
                            color: cs.onSurfaceVariant,
                          ),
                        ),
                      ),
                      if (completedCount > 1)
                        IconButton.filledTonal(
                          tooltip: '随机播放',
                          style: IconButton.styleFrom(
                            backgroundColor: cs.surfaceContainerHigh,
                            foregroundColor: cs.onSurface,
                          ),
                          icon: const Icon(Icons.shuffle_rounded, size: 20),
                          onPressed: () => _playCompleted(
                            services,
                            tracks,
                            shuffle: true,
                          ),
                        ),
                    ],
                  ),
                ),
              ),

              // Track list
              if (tracks.isEmpty)
                SliverFillRemaining(
                  hasScrollBody: false,
                  child: Center(
                    child: Text(
                      '此离线歌单暂无曲目',
                      style: TextStyle(color: cs.onSurfaceVariant),
                    ),
                  ),
                )
              else
                SliverPadding(
                  padding: const EdgeInsets.fromLTRB(12, 0, 12, 28),
                  sliver: SliverList.builder(
                    itemCount: tracks.length,
                    itemBuilder: (ctx, idx) {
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
                          (ct.downloadedTrack?.coverUrl?.trim().isNotEmpty ??
                                  false)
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
                              } else if (ct.status ==
                                  DownloadTaskStatus.failed) {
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
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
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
                                        tooltip: (isActive && isPlaying)
                                            ? '暂停'
                                            : '播放',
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
                                    else if (ct.status ==
                                        DownloadTaskStatus.failed)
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
                    },
                  ),
                ),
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

enum _CollectionManageAction {
  qualityAndSync,
  syncOnline,
  retryFailed,
  refreshCovers,
  multiDelete,
  deleteCollection,
}

/// Polished M3 bottom sheet housing all collection management actions
/// (Quality/Sync, Sync Online Update, Retry Failed, Refresh Missing Covers,
/// Multi-select Remove, and Delete Collection).
class _CollectionManageSheet extends StatelessWidget {
  const _CollectionManageSheet({
    required this.collection,
    required this.totalCount,
    required this.completedCount,
    required this.failedCount,
    required this.canSyncOnline,
    required this.canMultiDelete,
    required this.syncingOnline,
    required this.refreshingCovers,
    required this.headerCover,
  });

  final DownloadCollectionRecord collection;
  final int totalCount;
  final int completedCount;
  final int failedCount;
  final bool canSyncOnline;
  final bool canMultiDelete;
  final bool syncingOnline;
  final bool refreshingCovers;
  final ({String? url, String? localPath}) headerCover;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;
    final dividerColor = tokens.line.withValues(alpha: 0.35);

    final primaryTiles = <Widget>[
      _ManageActionTile(
        icon: Icons.tune_rounded,
        iconBg: cs.primaryContainer,
        iconFg: cs.onPrimaryContainer,
        title: '管理音质 / 同步',
        subtitle:
            '当前 ${formatDownloadQualityBadge(collection.preferredQuality)} · ${collection.autoSync ? '已开启自动同步' : '升级音质或重新校验曲目'}',
        onTap: () => Navigator.pop(
          context,
          _CollectionManageAction.qualityAndSync,
        ),
      ),
      if (canSyncOnline)
        _ManageActionTile(
          icon: Icons.sync_rounded,
          iconBg: cs.secondaryContainer,
          iconFg: cs.onSecondaryContainer,
          title: syncingOnline ? '正在同步更新…' : '同步更新',
          subtitle: '拉取在线歌单最新曲目，仅补充下载新增歌曲',
          loading: syncingOnline,
          enabled: !syncingOnline,
          onTap: () => Navigator.pop(
            context,
            _CollectionManageAction.syncOnline,
          ),
        ),
      if (failedCount > 0)
        _ManageActionTile(
          icon: Icons.refresh_rounded,
          iconBg: cs.errorContainer,
          iconFg: cs.onErrorContainer,
          title: '重试失败 ($failedCount)',
          subtitle: '将 $failedCount 首下载失败的曲目重新加入队列',
          trailingBadge: '$failedCount',
          trailingBadgeBg: cs.errorContainer,
          trailingBadgeFg: cs.onErrorContainer,
          onTap: () => Navigator.pop(
            context,
            _CollectionManageAction.retryFailed,
          ),
        ),
      _ManageActionTile(
        icon: Icons.image_search_rounded,
        iconBg: cs.tertiaryContainer,
        iconFg: cs.onTertiaryContainer,
        title: refreshingCovers ? '正在补全封面…' : '补全缺失封面',
        subtitle: '重新尝试获取当前歌单未显示的歌曲封面',
        loading: refreshingCovers,
        enabled: !refreshingCovers,
        onTap: () => Navigator.pop(
          context,
          _CollectionManageAction.refreshCovers,
        ),
      ),
      if (canMultiDelete)
        _ManageActionTile(
          icon: Icons.checklist_rounded,
          iconBg: cs.surfaceContainerHighest,
          iconFg: cs.onSurfaceVariant,
          title: '多选移除曲目',
          subtitle: '批量选择并从当前离线歌单移除',
          onTap: () => Navigator.pop(
            context,
            _CollectionManageAction.multiDelete,
          ),
        ),
    ];

    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 2, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Header summary
            Row(
              children: [
                CoverArtImage(
                  url: headerCover.url,
                  localFilePath: headerCover.localPath,
                  width: 52,
                  height: 52,
                  borderRadius: 14,
                  iconSize: 22,
                ),
                const SizedBox(width: 13),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        collection.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: JournalTheme.displaySerif(
                          fontSize: 17,
                          color: cs.onSurface,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '已离线 $completedCount/$totalCount 首 · ${formatDownloadBytes(collection.totalSizeBytes)}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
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
            const SizedBox(height: 16),

            // Grouped management actions card
            Container(
              decoration: BoxDecoration(
                color: cs.surfaceContainerLow,
                borderRadius: BorderRadius.circular(20),
              ),
              clipBehavior: Clip.antiAlias,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  for (var i = 0; i < primaryTiles.length; i++) ...[
                    primaryTiles[i],
                    if (i < primaryTiles.length - 1)
                      Divider(
                        height: 1,
                        thickness: 1,
                        indent: 66,
                        endIndent: 16,
                        color: dividerColor,
                      ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 12),

            // Separated destructive action card
            Material(
              color: cs.errorContainer.withValues(alpha: 0.36),
              borderRadius: BorderRadius.circular(18),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: () => Navigator.pop(
                  context,
                  _CollectionManageAction.deleteCollection,
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 13,
                  ),
                  child: Row(
                    children: [
                      Container(
                        width: 38,
                        height: 38,
                        decoration: BoxDecoration(
                          color: cs.errorContainer.withValues(alpha: 0.85),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Icon(
                          Icons.delete_outline_rounded,
                          size: 20,
                          color: cs.onErrorContainer,
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              collection.autoSync
                                  ? '关闭离线同步并删除'
                                  : '删除离线歌单',
                              style: TextStyle(
                                fontSize: 14.5,
                                fontWeight: FontWeight.w600,
                                color: cs.error,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              '仅清理未被其他歌单或单曲引用的本地文件',
                              style: TextStyle(
                                fontSize: 11.5,
                                color: cs.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _ManageActionTile extends StatelessWidget {
  const _ManageActionTile({
    required this.icon,
    required this.iconBg,
    required this.iconFg,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.loading = false,
    this.enabled = true,
    this.trailingBadge,
    this.trailingBadgeBg,
    this.trailingBadgeFg,
  });

  final IconData icon;
  final Color iconBg;
  final Color iconFg;
  final String title;
  final String subtitle;
  final VoidCallback onTap;
  final bool loading;
  final bool enabled;
  final String? trailingBadge;
  final Color? trailingBadgeBg;
  final Color? trailingBadgeFg;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: enabled ? onTap : null,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
          child: Row(
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(
                  color: iconBg.withValues(alpha: enabled ? 0.85 : 0.45),
                  borderRadius: BorderRadius.circular(12),
                ),
                alignment: Alignment.center,
                child: loading
                    ? SizedBox(
                        width: 17,
                        height: 17,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: iconFg,
                        ),
                      )
                    : Icon(icon, size: 20, color: iconFg),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                        color: enabled ? cs.onSurface : cs.onSurfaceVariant,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: cs.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              if (trailingBadge != null) ...[
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: trailingBadgeBg ?? cs.primaryContainer,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    trailingBadge!,
                    style: JournalTheme.monoMeta(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      color: trailingBadgeFg ?? cs.onPrimaryContainer,
                    ),
                  ),
                ),
                const SizedBox(width: 4),
              ],
              Icon(
                Icons.chevron_right_rounded,
                size: 20,
                color: cs.onSurfaceVariant.withValues(alpha: 0.7),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
