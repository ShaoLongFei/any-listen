import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/skin_background_shell.dart';
import '../../core/player/track_resolver.dart';
import '../../theme/journal_theme.dart';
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
    this.initialTracks,
    this.subtitle,
    this.description,
    this.coverUrl,
    this.playCount,
    this.songlistSummary,
  });

  final String title;
  final List<MusicTrack>? initialTracks;
  final String? subtitle;
  final String? description;
  final String? coverUrl;
  final String? playCount;
  final SonglistSummary? songlistSummary;
  final Future<List<MusicTrack>> Function() loader;

  @override
  ConsumerState<CollectionDetailPage> createState() => _CollectionDetailPageState();
}

class _CollectionDetailPageState extends ConsumerState<CollectionDetailPage> {
  bool _loading = true;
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
    } else {
      _load();
    }
  }

  @override
  void dispose() {
    _resolver.releasePagePrefetch(_prefetchOwner);
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await widget.loader();
      if (!mounted) return;
      setState(() {
        _tracks = list;
        _loading = false;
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
      if (!mounted) return;
      final msg = FriendlyError.report(
        e,
        scope: 'collection',
        db: ref.read(mobileServicesProvider).db,
        fallback: '内容加载失败，请稍后重试',
      );
      setState(() {
        _error = msg;
        _loading = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(libraryRevisionProvider);
    final snap = ref.watch(playerSnapshotProvider).asData?.value;
    final services = ref.read(mobileServicesProvider);
    final handler = services.audioHandler;
    final summary = widget.songlistSummary;
    final isSaved = summary != null &&
        services.db.isSonglistSaved(summary.source, summary.id);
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
              : CustomScrollView(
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
                        child: Row(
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
                            const SizedBox(width: 10),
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
                    const SliverToBoxAdapter(child: SizedBox(height: 24)),
                  ],
                ),
      ),
    );
  }
}
