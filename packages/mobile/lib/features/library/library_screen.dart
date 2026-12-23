import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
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
class LibraryScreen extends ConsumerWidget {
  const LibraryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(libraryRevisionProvider);
    final services = ref.read(mobileServicesProvider);
    final playlists = services.db.getPlaylists();

    final love = playlists.where((p) => p.id == 'love').firstOrNull;
    final recent = playlists.where((p) => p.id == 'last_played').firstOrNull;
    final defaultList = playlists.where((p) => p.id == 'default').firstOrNull;
    final userLists = playlists.where((p) => !p.isBuiltIn).toList();
    final savedSonglists = services.db.getSavedSonglists();

    final loveTracks = love != null ? services.db.getPlaylistTracks(love.id) : const <MusicTrack>[];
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
                            Text(
                              '${love.trackCount} 首歌曲',
                              style: JournalTheme.monoMeta(
                                fontSize: 12.5,
                                color: cs.onPrimaryContainer.withValues(alpha: 0.78),
                              ),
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
              final tracks = services.db.getPlaylistTracks(pl.id);
              final coverUrl = tracks.isNotEmpty ? tracks.first.picUrl : null;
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
                      '${pl.trackCount} 首曲目',
                      style: JournalTheme.monoMeta(fontSize: 12),
                    ),
                    trailing: PopupMenuButton<String>(
                      onSelected: (action) {
                        if (action == 'rename') {
                          _showRenameDialog(context, ref, pl);
                        } else if (action == 'delete') {
                          services.db.deletePlaylist(pl.id);
                          ref.read(libraryRevisionProvider.notifier).bump();
                        }
                      },
                      itemBuilder: (_) => const [
                        PopupMenuItem(value: 'rename', child: Text('重命名')),
                        PopupMenuItem(value: 'delete', child: Text('删除歌单')),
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
                      ].join(' · '),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.onSurfaceVariant),
                    ),
                    trailing: PopupMenuButton<String>(
                      onSelected: (action) {
                        if (action == 'remove') {
                          services.db.removeSavedSonglist(item.source, item.id);
                          ref.read(libraryRevisionProvider.notifier).bump();
                        }
                      },
                      itemBuilder: (_) => const [
                        PopupMenuItem(value: 'remove', child: Text('取消收藏')),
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
                          loader: () async {
                            final (_, tracks) = await services.catalog.getSonglistDetail(
                              source: item.source,
                              id: item.id,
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
    final controller = TextEditingController();
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('新建歌单'),
        content: TextField(
          controller: controller,
          autofocus: true,
          decoration: const InputDecoration(hintText: '输入歌单名称'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          FilledButton(
            onPressed: () {
              final name = controller.text.trim();
              if (name.isNotEmpty) {
                ref.read(mobileServicesProvider).db.createPlaylist(name);
                ref.read(libraryRevisionProvider.notifier).bump();
              }
              Navigator.pop(ctx);
            },
            child: const Text('创建'),
          ),
        ],
      ),
    );
  }

  void _showRenameDialog(BuildContext context, WidgetRef ref, UserPlaylist pl) {
    final controller = TextEditingController(text: pl.name);
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('重命名歌单'),
        content: TextField(controller: controller, autofocus: true),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          FilledButton(
            onPressed: () {
              final name = controller.text.trim();
              if (name.isNotEmpty) {
                ref.read(mobileServicesProvider).db.renamePlaylist(pl.id, name);
                ref.read(libraryRevisionProvider.notifier).bump();
              }
              Navigator.pop(ctx);
            },
            child: const Text('保存'),
          ),
        ],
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
    ref.watch(libraryRevisionProvider);
    final snap = ref.watch(playerSnapshotProvider).asData?.value;
    final services = _services;
    final tracks = services.db.getPlaylistTracks(playlist.id);

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
        title: Text(playlist.id == 'love' ? '我喜欢的音乐' : playlist.name),
        actions: [
          if (tracks.isNotEmpty)
            TextButton.icon(
              onPressed: () => services.audioHandler.playTracks(tracks, startIndex: 0),
              icon: const Icon(Icons.play_arrow_rounded),
              label: const Text('播放全部'),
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
                    if (oldIndex < newIndex) newIndex -= 1;
                    final copy = List<MusicTrack>.from(tracks);
                    final moved = copy.removeAt(oldIndex);
                    copy.insert(newIndex, moved);
                    services.db.reorderPlaylistTracks(playlist.id, copy);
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
