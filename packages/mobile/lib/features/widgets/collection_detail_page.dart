import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_service.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/skin_background_shell.dart';
import '../../core/player/track_resolver.dart';
import '../../theme/journal_theme.dart';
import '../downloads/download_quality_sheet.dart';
import 'cover_art_image.dart';
import 'track_tile.dart';

/// Shared detail page for a Chart or Songlist, inspired by NetEase / QQ Music:
/// - Rich editorial cover header + description
/// - Sticky "播放全部 (N)" action bar
/// - Indexed track list with cover thumbnails & one-tap play
class CollectionDetailPage extends ConsumerStatefulWidget {
  const CollectionDetailPage({
    super.key,
    required this.title,
    required this.loader,
    this.pageLoader,
    this.initialTracks,
    this.subtitle,
    this.description,
    this.coverUrl,
    this.playCount,
    this.songlistSummary,
    this.collectionId,
    this.collectionKind,
    this.sourcePlatform,
    this.sourceListId,
  });

  final String title;
  final List<MusicTrack>? initialTracks;
  final String? subtitle;
  final String? description;
  final String? coverUrl;
  final String? playCount;
  final SonglistSummary? songlistSummary;
  final String? collectionId;
  final String? collectionKind;
  final String? sourcePlatform;
  final String? sourceListId;
  final Future<List<MusicTrack>> Function() loader;

  /// Optional paginated loader (`page` starts at 1) enabling pull-to-refresh
  /// and loading page 2+ of large online songlists/charts.
  final Future<List<MusicTrack>> Function(int page, bool forceRefresh)?
      pageLoader;

  @override
  ConsumerState<CollectionDetailPage> createState() => _CollectionDetailPageState();
}

class _CollectionDetailPageState extends ConsumerState<CollectionDetailPage> {
  bool _loading = true;
  bool _loadingMore = false;
  bool _hasMore = false;
  int _page = 1;
  int _loadSeq = 0;
  String? _error;
  List<MusicTrack> _tracks = const [];

  late final String _prefetchOwner;
  late final TrackResolver _resolver;

  @override
  void initState() {
    super.initState();
    _prefetchOwner = 'collection:${widget.title}';
    _resolver = ref.read(mobileServicesProvider).resolver;
    final seeded = widget.initialTracks;
    if (seeded != null && seeded.isNotEmpty) {
      _tracks = seeded;
      _loading = false;
      _resolver.claimPagePrefetch(_prefetchOwner, seeded, limit: 10);
      // Stale-while-revalidate: always refresh in background so truncated SQLite
      // snapshots upgrade to the full fresh track list without blocking first paint.
      unawaited(_load(silent: true));
    } else {
      _load();
    }
  }

  @override
  void dispose() {
    _resolver.releasePagePrefetch(_prefetchOwner);
    super.dispose();
  }

  bool _inferHasMore(List<MusicTrack> pageItems, int totalLoaded) {
    if (widget.pageLoader == null) return false;
    final expectedTotal = widget.songlistSummary?.total;
    if (expectedTotal != null && expectedTotal > 0) {
      return totalLoaded < expectedTotal && pageItems.isNotEmpty;
    }
    return pageItems.length >= 25;
  }

  Future<void> _load({bool silent = false, bool forceRefresh = false}) async {
    final seq = ++_loadSeq;
    if (!silent) {
      setState(() {
        _loading = true;
        _loadingMore = false;
        _error = null;
      });
    }
    try {
      final list = widget.pageLoader != null
          ? await widget.pageLoader!(1, forceRefresh)
          : await widget.loader();
      if (!mounted || seq != _loadSeq) return;
      if (silent && list.isEmpty && _tracks.isNotEmpty) {
        return;
      }
      setState(() {
        _tracks = list;
        _page = 1;
        _loading = false;
        _loadingMore = false;
        _error = null;
        _hasMore = _inferHasMore(list, list.length);
      });
      // Desktop-aligned aggressive prefetch: warm up top 10 tracks of opened playlist/chart
      if (list.isNotEmpty) {
        ref.read(mobileServicesProvider).resolver.claimPagePrefetch(
              _prefetchOwner,
              list,
              limit: 10,
            );
      }
    } catch (e) {
      if (!mounted || seq != _loadSeq) return;
      if (silent && _tracks.isNotEmpty) {
        return;
      }
      final msg = FriendlyError.report(
        e,
        scope: 'collection',
        db: ref.read(mobileServicesProvider).db,
        fallback: '内容加载失败，请稍后重试',
      );
      setState(() {
        _error = msg;
        _loading = false;
        _loadingMore = false;
      });
    }
  }

  Future<void> _loadMore() async {
    final loader = widget.pageLoader;
    if (loader == null || _loadingMore || !_hasMore) return;
    final seq = _loadSeq;
    final nextPage = _page + 1;
    setState(() => _loadingMore = true);
    try {
      final more = await loader(nextPage, false);
      if (!mounted || seq != _loadSeq) return;
      final existingIds = _tracks.map((t) => t.id).toSet();
      final fresh = more.where((t) => existingIds.add(t.id)).toList();
      final combined = fresh.isEmpty ? _tracks : [..._tracks, ...fresh];
      setState(() {
        if (fresh.isNotEmpty) {
          _page = nextPage;
          _tracks = combined;
        }
        _hasMore = fresh.isNotEmpty && _inferHasMore(more, combined.length);
        _loadingMore = false;
      });
    } catch (_) {
      if (mounted && seq == _loadSeq) {
        setState(() => _loadingMore = false);
      }
    }
  }

  DownloadCollectionMeta _buildCollectionMeta() {
    final summary = widget.songlistSummary;
    if (summary != null) {
      final kind = widget.collectionKind != null
          ? DownloadCollectionKind.fromWire(widget.collectionKind)
          : DownloadCollectionKind.online;
      final platform = widget.sourcePlatform ?? summary.source;
      final listId = widget.sourceListId ?? summary.id;
      return DownloadCollectionMeta(
        collectionId: widget.collectionId ?? '${kind.wireValue}:$platform:$listId',
        kind: kind,
        sourceListId: listId,
        sourcePlatform: platform,
        name: widget.title,
        author: summary.author ?? widget.subtitle,
        description: summary.desc ?? widget.description,
        coverUrl: summary.img ?? widget.coverUrl,
      );
    }
    if (widget.sourcePlatform != null && widget.sourceListId != null) {
      final kind = widget.collectionKind != null
          ? DownloadCollectionKind.fromWire(widget.collectionKind)
          : DownloadCollectionKind.chart;
      return DownloadCollectionMeta(
        collectionId: widget.collectionId ??
            '${kind.wireValue}:${widget.sourcePlatform}:${widget.sourceListId}',
        kind: kind,
        sourceListId: widget.sourceListId!,
        sourcePlatform: widget.sourcePlatform,
        name: widget.title,
        author: widget.subtitle,
        description: widget.description,
        coverUrl: widget.coverUrl,
      );
    }
    final kind = widget.collectionKind != null
        ? DownloadCollectionKind.fromWire(widget.collectionKind)
        : DownloadCollectionKind.online;
    final listId = widget.sourceListId ?? widget.title;
    final platform = widget.sourcePlatform ?? 'unknown';
    return DownloadCollectionMeta(
      collectionId: widget.collectionId ?? '${kind.wireValue}:$platform:$listId',
      kind: kind,
      sourceListId: listId,
      sourcePlatform: widget.sourcePlatform,
      name: widget.title,
      author: widget.subtitle,
      description: widget.description,
      coverUrl: widget.coverUrl,
    );
  }

  @override
  Widget build(BuildContext context) {
    final snap = ref.watch(playerStateProvider).asData?.value;
    final services = ref.read(mobileServicesProvider);
    final overview = ref.watch(downloadOverviewProvider).asData?.value ??
        services.downloadService.snapshot;
    final collectionMeta = _buildCollectionMeta();
    final isOfflineCollection = overview.collections.any(
      (c) => c.collectionId == collectionMeta.collectionId,
    );
    final handler = services.audioHandler;
    final summary = widget.songlistSummary;
    final savedSonglists = ref.watch(savedSonglistsProvider);
    final isSaved = summary != null &&
        savedSonglists.any(
          (s) => s.source == summary.source && s.id == summary.id,
        );
    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
        title: Text(
          widget.title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
      body: _loading
          ? Center(child: CircularProgressIndicator(color: cs.primary))
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(_error!, textAlign: TextAlign.center),
                        const SizedBox(height: 12),
                        FilledButton(onPressed: _load, child: const Text('重试')),
                      ],
                    ),
                  ),
                )
              : RefreshIndicator(
                  color: cs.primary,
                  onRefresh: () => _load(forceRefresh: true),
                  child: CustomScrollView(
                    physics: const AlwaysScrollableScrollPhysics(),
                    slivers: [
                    SliverToBoxAdapter(
                      child: Container(
                        padding: const EdgeInsets.fromLTRB(16, 14, 16, 18),
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.topCenter,
                            end: Alignment.bottomCenter,
                            colors: [
                              cs.primaryContainer.withValues(alpha: 0.32),
                              tokens.hasBackdrop ? Colors.transparent : cs.surface,
                            ],
                          ),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Container(
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(18),
                                boxShadow: [
                                  BoxShadow(
                                    color: cs.primary.withValues(alpha: 0.14),
                                    blurRadius: 16,
                                    offset: const Offset(0, 6),
                                  ),
                                ],
                              ),
                              child: CoverArtImage(
                                url: widget.coverUrl,
                                fallbackUrls: [
                                  for (final t in _tracks.take(5)) t.picUrl,
                                ],
                                width: 108,
                                height: 108,
                                borderRadius: 18,
                                iconSize: 36,
                              ),
                            ),
                            const SizedBox(width: 14),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    widget.title,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: JournalTheme.displaySerif(fontSize: 19),
                                  ),
                                  if (widget.subtitle != null && widget.subtitle!.isNotEmpty) ...[
                                    const SizedBox(height: 6),
                                    Text(
                                      widget.subtitle!,
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 12.5,
                                        color: cs.onSurfaceVariant,
                                      ),
                                    ),
                                  ],
                                  if (widget.playCount != null && widget.playCount!.isNotEmpty) ...[
                                    const SizedBox(height: 4),
                                    Text(
                                      '播放 ${widget.playCount}',
                                      style: JournalTheme.monoMeta(fontSize: 11.5),
                                    ),
                                  ],
                                  if (widget.description != null &&
                                      widget.description!.trim().isNotEmpty) ...[
                                    const SizedBox(height: 8),
                                    Text(
                                      widget.description!.trim(),
                                      maxLines: 2,
                                      overflow: TextOverflow.ellipsis,
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: cs.onSurfaceVariant,
                                        height: 1.35,
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    SliverToBoxAdapter(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(16, 2, 16, 12),
                        child: Wrap(
                          spacing: 10,
                          runSpacing: 8,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          children: [
                            FilledButton.icon(
                              onPressed: _tracks.isEmpty
                                  ? null
                                  : () => handler.playTracks(
                                        _tracks,
                                        startIndex: 0,
                                        skipKnownUnplayable: true,
                                      ),
                              icon: const Icon(Icons.play_arrow_rounded, size: 20),
                              label: Text('播放全部 (${_tracks.length})'),
                            ),
                            if (summary != null)
                              FilledButton.tonalIcon(
                                style: FilledButton.styleFrom(
                                  backgroundColor:
                                      isSaved ? cs.primaryContainer : cs.surfaceContainerHigh,
                                  foregroundColor:
                                      isSaved ? cs.onPrimaryContainer : cs.onSurface,
                                ),
                                onPressed: () {
                                  if (isSaved) {
                                    services.db.removeSavedSonglist(summary.source, summary.id);
                                  } else {
                                    services.db.saveSonglist(summary);
                                  }
                                  ref.read(libraryRevisionProvider.notifier).bump();
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(isSaved ? '已取消收藏歌单' : '已收藏到「收藏的歌单」'),
                                    ),
                                  );
                                },
                                icon: Icon(
                                  isSaved
                                      ? Icons.bookmark_added_rounded
                                      : Icons.bookmark_add_outlined,
                                  size: 18,
                                ),
                                label: Text(isSaved ? '已收藏' : '收藏歌单'),
                              ),
                            FilledButton.tonalIcon(
                              style: FilledButton.styleFrom(
                                backgroundColor: isOfflineCollection
                                    ? cs.primaryContainer
                                    : cs.surfaceContainerHigh,
                                foregroundColor: isOfflineCollection
                                    ? cs.onPrimaryContainer
                                    : cs.onSurface,
                              ),
                              onPressed: _tracks.isEmpty
                                  ? null
                                  : () => DownloadQualitySheet.showForCollection(
                                        context,
                                        ref,
                                        collectionMeta: collectionMeta,
                                        tracks: _tracks,
                                        isUserPlaylist: false,
                                      ),
                              icon: Icon(
                                isOfflineCollection
                                    ? Icons.download_done_rounded
                                    : Icons.download_rounded,
                                size: 18,
                              ),
                              label: Text(
                                isOfflineCollection ? '已离线 · 同步新增' : '下载全部',
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    SliverList.builder(
                      itemCount: _tracks.length,
                      itemBuilder: (ctx, idx) {
                        final track = _tracks[idx];
                        return TrackTile(
                          track: track,
                          index: idx,
                          isActive: snap?.currentTrack?.id == track.id,
                          onTap: () => handler.playTracks(_tracks, startIndex: idx),
                        );
                      },
                    ),
                    if (_hasMore)
                      SliverToBoxAdapter(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          child: Center(
                            child: _loadingMore
                                ? SizedBox(
                                    width: 22,
                                    height: 22,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                      color: cs.primary,
                                    ),
                                  )
                                : OutlinedButton(
                                    onPressed: _loadMore,
                                    child: const Text('加载更多歌曲'),
                                  ),
                          ),
                        ),
                      ),
                    const SliverToBoxAdapter(child: SizedBox(height: 24)),
                  ],
                ),
              ),
      ),
    );
  }
}
