import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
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
    this.subtitle,
    this.description,
    this.coverUrl,
    this.playCount,
    this.songlistSummary,
  });

  final String title;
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

  @override
  void initState() {
    super.initState();
    _load();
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
      // Desktop-aligned prefetch: warm up first track so tapping "Play All" starts instantly
      if (list.isNotEmpty) {
        unawaited(ref.read(mobileServicesProvider).resolver.prefetchTrack(list.first));
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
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

    return Scaffold(
      appBar: AppBar(
        title: Text(
          widget.title,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator(color: JournalColors.accent))
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text('加载失败：$_error', textAlign: TextAlign.center),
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
                        decoration: const BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.topCenter,
                            end: Alignment.bottomCenter,
                            colors: [JournalColors.washSoft, JournalColors.paper],
                          ),
                        ),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Container(
                              decoration: BoxDecoration(
                                borderRadius: BorderRadius.circular(12),
                                boxShadow: const [
                                  BoxShadow(
                                    color: Color(0x22322D29),
                                    blurRadius: 14,
                                    offset: Offset(0, 6),
                                  ),
                                ],
                              ),
                              child: CoverArtImage(
                                url: widget.coverUrl,
                                width: 108,
                                height: 108,
                                borderRadius: 12,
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
                                      style: const TextStyle(
                                        fontSize: 12.5,
                                        color: JournalColors.muted,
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
                                      style: const TextStyle(
                                        fontSize: 12,
                                        color: JournalColors.subtle,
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
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                        decoration: const BoxDecoration(
                          color: JournalColors.surface,
                          border: Border(
                            top: BorderSide(color: JournalColors.line, width: 0.8),
                            bottom: BorderSide(color: JournalColors.line, width: 0.8),
                          ),
                        ),
                        child: Row(
                          children: [
                            InkWell(
                              onTap: _tracks.isEmpty
                                  ? null
                                  : () => handler.playTracks(_tracks, startIndex: 0),
                              borderRadius: BorderRadius.circular(20),
                              child: Row(
                                children: [
                                  Container(
                                    width: 28,
                                    height: 28,
                                    decoration: const BoxDecoration(
                                      color: JournalColors.accent,
                                      shape: BoxShape.circle,
                                    ),
                                    child: const Icon(
                                      Icons.play_arrow_rounded,
                                      size: 18,
                                      color: JournalColors.accentInk,
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  const Text(
                                    '播放全部',
                                    style: TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w700,
                                      color: JournalColors.ink,
                                    ),
                                  ),
                                  const SizedBox(width: 6),
                                  Text(
                                    '(${_tracks.length})',
                                    style: JournalTheme.monoMeta(fontSize: 12.5),
                                  ),
                                ],
                              ),
                            ),
                            const Spacer(),
                            if (summary != null)
                              OutlinedButton.icon(
                                style: OutlinedButton.styleFrom(
                                  backgroundColor:
                                      isSaved ? JournalColors.wash : Colors.transparent,
                                  foregroundColor:
                                      isSaved ? JournalColors.accent : JournalColors.ink,
                                  side: BorderSide(
                                    color: isSaved ? JournalColors.accent : JournalColors.line,
                                  ),
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 6,
                                  ),
                                  visualDensity: VisualDensity.compact,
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
                                  isSaved ? Icons.bookmark_added_rounded : Icons.bookmark_add_outlined,
                                  size: 17,
                                ),
                                label: Text(
                                  isSaved ? '已收藏' : '收藏歌单',
                                  style: const TextStyle(fontSize: 12.5),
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
                    const SliverToBoxAdapter(child: SizedBox(height: 24)),
                  ],
                ),
    );
  }
}
