import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_service.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../downloads/download_quality_sheet.dart';
import '../downloads/downloads_screen.dart';
import '../widgets/collection_detail_page.dart';
import '../widgets/cover_art_image.dart';
import '../widgets/mobile_top_header.dart';
import '../widgets/track_tile.dart';

/// "收藏" tab inspired by NetEase Cloud Music / QQ Music "我的/收藏":
/// - Top-left settings icon + top-right "+" create playlist action
/// - Prominent "我喜欢的音乐" card with one-tap play button
/// - Quick tiles for "最近播放" and "默认试听"
/// - Custom user playlists section ("自建歌单")
/// - Bookmarked platform songlists section ("收藏的歌单")
class LibraryScreen extends ConsumerStatefulWidget {
  const LibraryScreen({super.key});

  @override
  ConsumerState<LibraryScreen> createState() => _LibraryScreenState();
}

class _LibraryScreenState extends ConsumerState<LibraryScreen> {
  final Set<String> _downloadingSonglistKeys = <String>{};

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    final overview = ref.watch(downloadOverviewProvider).asData?.value ??
        services.downloadService.snapshot;
    final syncedCollectionIds = overview.collections
        .map((c) => c.collectionId)
        .toSet();
    final playlists = ref.watch(playlistsProvider);

    final love = playlists.where((p) => p.id == 'love').firstOrNull;
    final recent = playlists.where((p) => p.id == 'last_played').firstOrNull;
    final defaultList = playlists.where((p) => p.id == 'default').firstOrNull;
    final userLists = playlists.where((p) => !p.isBuiltIn).toList();
    final savedSonglists = ref.watch(savedSonglistsProvider);

    final loveTracks = love != null
        ? ref.watch(playlistTracksProvider(love.id))
        : const <MusicTrack>[];
    final cs = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: MobileTopHeader(
        title: '收藏',
        showPlatformSelector: false,
        extraAction: Padding(
          padding: const EdgeInsets.only(right: 10),
          child: IconButton.filledTonal(
            style: IconButton.styleFrom(
              backgroundColor: cs.secondaryContainer,
              foregroundColor: cs.onSecondaryContainer,
            ),
            icon: const Icon(Icons.add_rounded, size: 22),
            tooltip: '新建歌单',
            onPressed: () => _showCreateDialog(context, ref),
          ),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
        children: [
          // M3 Primary-Tonal Hero Card for "我喜欢的音乐"
          if (love != null)
            Material(
              color: cs.primaryContainer.withValues(alpha: 0.65),
              borderRadius: BorderRadius.circular(24),
              clipBehavior: Clip.antiAlias,
              child: InkWell(
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute<void>(builder: (_) => _PlaylistDetailPage(playlist: love)),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Row(
                    children: [
                      Container(
                        width: 62,
                        height: 62,
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            colors: [
                              context.skinTokens.accentHover,
                              context.skinTokens.accentActive,
                            ],
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                          ),
                          borderRadius: BorderRadius.circular(18),
                        ),
                        child: Icon(
                          Icons.favorite_rounded,
                          color: context.skinTokens.accentInk,
                          size: 28,
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '我喜欢的音乐',
                              style: JournalTheme.displaySerif(
                                fontSize: 18.5,
                                color: cs.onPrimaryContainer,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Wrap(
                              spacing: 8,
                              runSpacing: 4,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  '${love.trackCount} 首歌曲',
                                  style: JournalTheme.monoMeta(
                                    fontSize: 12.5,
                                    color: cs.onPrimaryContainer
                                        .withValues(alpha: 0.78),
                                  ),
                                ),
                                if (syncedCollectionIds.contains('user:love'))
                                  DownloadStatusBadge(
                                    label: '已离线同步',
                                    icon: Icons.cloud_done_rounded,
                                    backgroundColor:
                                        cs.surface.withValues(alpha: 0.72),
                                    foregroundColor: cs.primary,
                                  ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      if (loveTracks.isNotEmpty)
                        FilledButton.icon(
                          onPressed: () => services.audioHandler.playTracks(loveTracks, startIndex: 0),
                          icon: const Icon(Icons.play_arrow_rounded, size: 18),
                          label: const Text('播放'),
                        )
                      else
                        Icon(Icons.chevron_right_rounded, color: cs.onPrimaryContainer),
                    ],
                  ),
                ),
              ),
            ),

          // Two quick built-in cards: 最近播放 & 默认试听
          const SizedBox(height: 12),
          Row(
            children: [
              if (recent != null)
                Expanded(
                  child: _QuickCollectionTile(
                    icon: Icons.history_rounded,
                    title: '最近播放',
                    count: recent.trackCount,
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(builder: (_) => _PlaylistDetailPage(playlist: recent)),
                    ),
                  ),
                ),
              if (recent != null && defaultList != null) const SizedBox(width: 10),
              if (defaultList != null)
                Expanded(
                  child: _QuickCollectionTile(
                    icon: Icons.library_music_rounded,
                    title: '默认试听',
                    count: defaultList.trackCount,
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => _PlaylistDetailPage(playlist: defaultList),
                      ),
                    ),
                  ),
                ),
            ],
          ),

          // Full-width M3 tonal quick card: 我的下载
          const SizedBox(height: 10),
          _DownloadsEntryCard(
            singleCount: overview.singles.where((r) => r.isSingle).length,
            collectionCount: overview.collections.length,
            totalBytes: overview.totalBytes,
            activeTaskCount: overview.activeTaskCount,
            onTap: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => const DownloadsScreen(),
              ),
            ),
          ),

          // Custom playlists section ("自建歌单")
          const SizedBox(height: 22),
          Row(
            children: [
              Text(
                '自建歌单 (${userLists.length})',
                style: JournalTheme.displaySerif(fontSize: 18),
              ),
              const Spacer(),
              TextButton.icon(
                onPressed: () => _showCreateDialog(context, ref),
                icon: const Icon(Icons.add_rounded, size: 18),
                label: const Text('新建'),
              ),
            ],
          ),
          const SizedBox(height: 6),
          if (userLists.isEmpty)
            Container(
              padding: const EdgeInsets.symmetric(vertical: 26, horizontal: 16),
              decoration: BoxDecoration(
                color: cs.surfaceContainerLow,
                borderRadius: BorderRadius.circular(20),
              ),
              child: Column(
                children: [
                  Icon(Icons.queue_music_rounded, size: 30, color: cs.onSurfaceVariant),
                  const SizedBox(height: 8),
                  Text(
                    '还没有自建歌单，点右上角 + 创建一个吧',
                    style: TextStyle(fontSize: 13, color: cs.onSurfaceVariant),
                  ),
                ],
              ),
            )
          else
            ...userLists.map((pl) {
              final coverUrl = pl.coverUrl;
              final colId = 'user:${pl.id}';
              final isSynced = syncedCollectionIds.contains(colId);
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Card(
                  child: ListTile(
                    contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                    leading: CoverArtImage(
                      url: coverUrl,
                      width: 48,
                      height: 48,
                      borderRadius: 8,
                      iconSize: 22,
                    ),
                    title: Text(
                      pl.name,
                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 15),
                    ),
                    subtitle: Text(
                      isSynced
                          ? '${pl.trackCount} 首曲目 · 已离线同步'
                          : '${pl.trackCount} 首曲目',
                      style: JournalTheme.monoMeta(fontSize: 12),
                    ),
                    trailing: PopupMenuButton<String>(
                      onSelected: (action) {
                        if (action == 'download') {
                          final latestTracks = services.db.getPlaylistTracks(pl.id);
                          DownloadQualitySheet.showForCollection(
                            context,
                            ref,
                            collectionMeta: DownloadCollectionMeta(
                              collectionId: colId,
                              kind: DownloadCollectionKind.user,
                              sourceListId: pl.id,
                              name: pl.name,
                              coverUrl: latestTracks.isNotEmpty
                                  ? latestTracks.first.picUrl
                                  : null,
                            ),
                            tracks: latestTracks,
                            isUserPlaylist: true,
                          );
                        } else if (action == 'rename') {
                          _showRenameDialog(context, ref, pl);
                        } else if (action == 'delete') {
                          services.db.deletePlaylist(pl.id);
                          unawaited(
                            services.downloadService.onUserPlaylistDeleted(pl.id),
                          );
                          ref.read(libraryRevisionProvider.notifier).bump();
                        }
                      },
                      itemBuilder: (_) => [
                        PopupMenuItem(
                          value: 'download',
                          child: Text(isSynced ? '管理离线同步' : '下载歌单'),
                        ),
                        const PopupMenuItem(value: 'rename', child: Text('重命名')),
                        const PopupMenuItem(value: 'delete', child: Text('删除歌单')),
                      ],
                    ),
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(builder: (_) => _PlaylistDetailPage(playlist: pl)),
                    ),
                  ),
                ),
              );
            }),

          // Saved platform songlists section ("收藏的歌单")
          const SizedBox(height: 24),
          Text(
            '收藏的歌单 (${savedSonglists.length})',
            style: JournalTheme.displaySerif(fontSize: 18),
          ),
          const SizedBox(height: 10),
          if (savedSonglists.isEmpty)
            Container(
              padding: const EdgeInsets.symmetric(vertical: 26, horizontal: 16),
              decoration: BoxDecoration(
                color: cs.surfaceContainerLow,
                borderRadius: BorderRadius.circular(20),
              ),
              child: Column(
                children: [
                  Icon(Icons.bookmark_border_rounded, size: 30, color: cs.onSurfaceVariant),
                  const SizedBox(height: 8),
                  Text(
                    '在歌单详情页点击「收藏歌单」即可保存',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12.5, color: cs.onSurfaceVariant),
                  ),
                ],
              ),
            )
          else
            ...savedSonglists.map((item) {
              final platformLabel = MusicPlatform.fromId(item.source).label;
              final savedColId = 'online:${item.source}:${item.id}';
              final isSavedOffline = syncedCollectionIds.contains(savedColId);
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Card(
                  child: ListTile(
                    contentPadding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                    leading: CoverArtImage(
                      url: item.img,
                      width: 48,
                      height: 48,
                      borderRadius: 8,
                      iconSize: 22,
                    ),
                    title: Text(
                      item.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
                    ),
                    subtitle: Text(
                      [
                        platformLabel,
                        if (item.author != null && item.author!.isNotEmpty) item.author!,
                        if (item.playCount != null && item.playCount!.isNotEmpty) item.playCount!,
                        if (isSavedOffline) '已离线',
                      ].join(' · '),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
                    ),
                    trailing: PopupMenuButton<String>(
                      onSelected: (action) {
                        if (action == 'download') {
                          unawaited(_downloadSavedSonglist(context, ref, item));
                        } else if (action == 'remove') {
                          services.db.removeSavedSonglist(item.source, item.id);
                          ref.read(libraryRevisionProvider.notifier).bump();
                        }
                      },
                      itemBuilder: (_) => [
                        PopupMenuItem(
                          value: 'download',
                          child: Text(isSavedOffline ? '管理离线下载' : '下载歌单'),
                        ),
                        const PopupMenuItem(value: 'remove', child: Text('取消收藏')),
                      ],
                    ),
                    onTap: () => Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => CollectionDetailPage(
                          title: item.name,
                          subtitle: item.author,
                          description: item.desc,
                          coverUrl: item.img,
                          playCount: item.playCount,
                          songlistSummary: item,
                          initialTracks: services.catalog.peekSonglistDetail(
                            item.source,
                            item.id,
                          ),
                          loader: () async {
                            final (_, tracks) = await services.catalog.getSonglistDetail(
                              source: item.source,
                              id: item.id,
                            );
                            return tracks;
                          },
                          pageLoader: (page, forceRefresh) async {
                            final (_, tracks) = await services.catalog.getSonglistDetail(
                              source: item.source,
                              id: item.id,
                              page: page,
                              forceRefresh: forceRefresh,
                            );
                            return tracks;
                          },
                        ),
                      ),
                    ),
                  ),
                ),
              );
            }),
        ],
      ),
    );
  }

  void _showCreateDialog(BuildContext context, WidgetRef ref) {
    showDialog<void>(
      context: context,
      builder: (_) => _PlaylistNameDialog(
        title: '新建歌单',
        hintText: '输入歌单名称',
        confirmLabel: '创建',
        onConfirm: (name) {
          ref.read(mobileServicesProvider).db.createPlaylist(name);
          ref.read(libraryRevisionProvider.notifier).bump();
        },
      ),
    );
  }

  Future<void> _downloadSavedSonglist(
    BuildContext context,
    WidgetRef ref,
    SonglistSummary item,
  ) async {
    final key = '${item.source}:${item.id}';
    if (!_downloadingSonglistKeys.add(key)) return;
    final services = ref.read(mobileServicesProvider);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final cached = services.catalog.peekSonglistDetail(item.source, item.id);
      List<MusicTrack> tracks;
      if (cached != null && cached.isNotEmpty) {
        tracks = cached;
      } else {
        messenger.showSnackBar(
          const SnackBar(
            content: Text('正在获取歌单曲目…'),
            duration: Duration(seconds: 1),
          ),
        );
        try {
          final (_, loaded) = await services.catalog.getSonglistDetail(
            source: item.source,
            id: item.id,
          );
          tracks = loaded;
        } catch (e) {
          if (!context.mounted) return;
          final msg = FriendlyError.report(
            e,
            scope: 'library',
            db: services.db,
            fallback: '歌单加载失败，请稍后重试',
          );
          messenger.showSnackBar(SnackBar(content: Text(msg)));
          return;
        }
      }
      if (!context.mounted) return;
      await DownloadQualitySheet.showForCollection(
        context,
        ref,
        collectionMeta: DownloadCollectionMeta(
          collectionId: 'online:${item.source}:${item.id}',
          kind: DownloadCollectionKind.online,
          sourceListId: item.id,
          sourcePlatform: item.source,
          name: item.name,
          author: item.author,
          description: item.desc,
          coverUrl: item.img,
        ),
        tracks: tracks,
        isUserPlaylist: false,
      );
    } finally {
      _downloadingSonglistKeys.remove(key);
    }
  }

  void _showRenameDialog(BuildContext context, WidgetRef ref, UserPlaylist pl) {
    showDialog<void>(
      context: context,
      builder: (_) => _PlaylistNameDialog(
        title: '重命名歌单',
        initialText: pl.name,
        confirmLabel: '保存',
        onConfirm: (name) {
          final services = ref.read(mobileServicesProvider);
          services.db.renamePlaylist(pl.id, name);
          unawaited(
            services.downloadService.onUserPlaylistRenamed(pl.id, name),
          );
          ref.read(libraryRevisionProvider.notifier).bump();
        },
      ),
    );
  }
}

class _QuickCollectionTile extends StatelessWidget {
  const _QuickCollectionTile({
    required this.icon,
    required this.title,
    required this.count,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final int count;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Material(
      color: cs.surfaceContainerLow,
      borderRadius: BorderRadius.circular(18),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              Container(
                width: 40,
                height: 40,
                decoration: BoxDecoration(
                  color: cs.secondaryContainer,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(icon, size: 20, color: cs.onSecondaryContainer),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: cs.onSurface,
                      ),
                    ),
                    Text(
                      '$count 首',
                      style: JournalTheme.monoMeta(fontSize: 11.5),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DownloadsEntryCard extends StatelessWidget {
  const _DownloadsEntryCard({
    required this.singleCount,
    required this.collectionCount,
    required this.totalBytes,
    required this.activeTaskCount,
    required this.onTap,
  });

  final int singleCount;
  final int collectionCount;
  final int totalBytes;
  final int activeTaskCount;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Material(
      color: cs.surfaceContainerLow,
      borderRadius: BorderRadius.circular(18),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
          child: Row(
            children: [
              Container(
                width: 42,
                height: 42,
                decoration: BoxDecoration(
                  color: cs.primaryContainer,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Icon(
                  Icons.download_for_offline_rounded,
                  size: 22,
                  color: cs.onPrimaryContainer,
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      '我的下载',
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                        color: cs.onSurface,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '$singleCount 单曲 · $collectionCount 歌单 · ${formatDownloadBytes(totalBytes)}',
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
              if (activeTaskCount > 0) ...[
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 9,
                    vertical: 5,
                  ),
                  decoration: BoxDecoration(
                    color: cs.primaryContainer.withValues(alpha: 0.78),
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: cs.primary,
                        ),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        '$activeTaskCount',
                        style: JournalTheme.monoMeta(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w700,
                          color: cs.onPrimaryContainer,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 4),
              ],
              Icon(Icons.chevron_right_rounded, color: cs.onSurfaceVariant),
            ],
          ),
        ),
      ),
    );
  }
}

class _PlaylistDetailPage extends ConsumerStatefulWidget {
  const _PlaylistDetailPage({required this.playlist});

  final UserPlaylist playlist;

  @override
  ConsumerState<_PlaylistDetailPage> createState() => _PlaylistDetailPageState();
}

class _PlaylistDetailPageState extends ConsumerState<_PlaylistDetailPage> {
  late final String _owner;
  late final MobileAppServices _services;

  @override
  void initState() {
    super.initState();
    _owner = 'library:${widget.playlist.id}';
    _services = ref.read(mobileServicesProvider);
    final tracks = _services.db.getPlaylistTracks(widget.playlist.id);
    if (tracks.isNotEmpty) {
      _services.resolver.claimPagePrefetch(_owner, tracks, limit: 10);
    }
  }

  @override
  void dispose() {
    _services.resolver.releasePagePrefetch(_owner);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final playlist = widget.playlist;
    final snap = ref.watch(playerStateProvider).asData?.value;
    final services = _services;
    final overview = ref.watch(downloadOverviewProvider).asData?.value ??
        services.downloadService.snapshot;
    final tracks = ref.watch(playlistTracksProvider(playlist.id));
    final isSystemTransient =
        playlist.id == 'default' || playlist.id == 'last_played';
    final colId = 'user:${playlist.id}';
    final isSynced = overview.collections.any((c) => c.collectionId == colId);
    final displayTitle = playlist.id == 'love' ? '我喜欢的音乐' : playlist.name;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          title: Text(displayTitle),
          actions: [
            if (tracks.isNotEmpty)
              TextButton.icon(
                onPressed: () => services.audioHandler.playTracks(tracks, startIndex: 0),
                icon: const Icon(Icons.play_arrow_rounded),
                label: const Text('播放全部'),
              ),
            if (!isSystemTransient)
              IconButton(
                tooltip: isSynced ? '管理离线同步' : '离线下载',
                icon: Icon(
                  isSynced ? Icons.cloud_done_rounded : Icons.download_rounded,
                  color: isSynced ? Theme.of(context).colorScheme.primary : null,
                ),
                onPressed: () => DownloadQualitySheet.showForCollection(
                  context,
                  ref,
                  collectionMeta: DownloadCollectionMeta(
                    collectionId: colId,
                    kind: DownloadCollectionKind.user,
                    sourceListId: playlist.id,
                    name: displayTitle,
                    coverUrl: tracks.isNotEmpty ? tracks.first.picUrl : null,
                  ),
                  tracks: tracks,
                  isUserPlaylist: true,
                ),
              ),
          ],
        ),
      body: tracks.isEmpty
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  '歌单还没有曲目\n可在播放详情页或歌曲右侧菜单点「添加到歌单」',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Theme.of(context).colorScheme.onSurfaceVariant, height: 1.6),
                ),
              ),
            )
          : ClipRect(
              child: Material(
                type: MaterialType.transparency,
                child: ReorderableListView.builder(
                  itemCount: tracks.length,
                  onReorder: (oldIndex, newIndex) {
                    services.db.movePlaylistTrack(playlist.id, oldIndex, newIndex);
                    ref.read(libraryRevisionProvider.notifier).bump();
                  },
                  itemBuilder: (ctx, idx) {
                    final track = tracks[idx];
                    return KeyedSubtree(
                      key: ValueKey('${playlist.id}_${track.id}'),
                      child: TrackTile(
                        track: track,
                        index: idx,
                        isActive: snap?.currentTrack?.id == track.id,
                        onTap: () => services.audioHandler.playTracks(tracks, startIndex: idx),
                        trailingAction: IconButton(
                          visualDensity: VisualDensity.compact,
                          icon: Icon(
                            Icons.remove_circle_outline,
                            size: 19,
                            color: Theme.of(context).colorScheme.outline,
                          ),
                          onPressed: () {
                            services.db.removeTrackFromPlaylist(playlist.id, track.id);
                            unawaited(
                              services.downloadService.onUserPlaylistTracksRemoved(
                                playlist.id,
                                [track],
                              ),
                            );
                            ref.read(libraryRevisionProvider.notifier).bump();
                          },
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
      ),
    );
  }
}

class _PlaylistNameDialog extends StatefulWidget {
  final String title;
  final String? hintText;
  final String initialText;
  final String confirmLabel;
  final ValueChanged<String> onConfirm;

  const _PlaylistNameDialog({
    required this.title,
    this.hintText,
    this.initialText = '',
    required this.confirmLabel,
    required this.onConfirm,
  });

  @override
  State<_PlaylistNameDialog> createState() => _PlaylistNameDialogState();
}

class _PlaylistNameDialogState extends State<_PlaylistNameDialog> {
  late final TextEditingController _controller;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.initialText);
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: TextField(
        controller: _controller,
        autofocus: true,
        decoration: widget.hintText != null
            ? InputDecoration(hintText: widget.hintText)
            : null,
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: () {
            final name = _controller.text.trim();
            if (name.isNotEmpty) {
              widget.onConfirm(name);
            }
            Navigator.pop(context);
          },
          child: Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
