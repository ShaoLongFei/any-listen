import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/app_providers.dart';
import '../../core/catalog/catalog_engine.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/journal_theme.dart';
import '../widgets/collection_detail_page.dart';
import '../widgets/cover_art_image.dart';
import '../widgets/mobile_top_header.dart';
import 'roam_radio_card.dart';

/// Curated "发现" home screen inspired by NetEase Cloud Music / QQ Music:
/// - Top bar: Left settings button + Center search pill bar + Right platform selector
/// - 私人漫游 (RoamRadioCard) at top of Discover, replacing the old featured chart hero
/// - 推荐歌单 (curated 6 songlists, 3x2 grid, "更多 >" -> 歌单 tab)
/// - 精选榜单 (curated 4 charts with Top-3 track previews, "更多 >" -> 榜单 tab)
class DiscoverScreen extends ConsumerStatefulWidget {
  const DiscoverScreen({super.key});

  @override
  ConsumerState<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends ConsumerState<DiscoverScreen> {
  MusicPlatform? _loadedPlatform;
  bool _loading = false;
  String? _error;
  List<ChartBoard> _featuredCharts = const [];
  List<SonglistSummary> _recommendedSonglists = const [];
  final Map<String, List<MusicTrack>> _chartPreviews = {};
  final Map<String, List<MusicTrack>> _songlistPreviews = {};

  Future<void> _loadForPlatform(MusicPlatform platform, {bool force = false}) async {
    if (!force && _loadedPlatform == platform && (_featuredCharts.isNotEmpty || _loading)) {
      return;
    }
    _loadedPlatform = platform;
    final catalog = ref.read(mobileServicesProvider).catalog;
    final sortId = CatalogEngine.defaultSortIdSync(platform.id);

    // Stale-While-Revalidate (0ms warm launch): hydrate immediately from persisted SQLite
    // snapshots if available, and kick off audio head prefetch before network refresh finishes!
    final snapCharts = force ? null : catalog.peekTopSongs(platform.id)?.take(4).toList();
    final snapSonglists =
        force ? null : catalog.peekSonglists(platform.id, sortId: sortId)?.take(6).toList();
    final hasSnapshot = (snapCharts != null && snapCharts.isNotEmpty) ||
        (snapSonglists != null && snapSonglists.isNotEmpty);

    setState(() {
      _loading = !hasSnapshot;
      _error = null;
      _chartPreviews.clear();
      _songlistPreviews.clear();
      if (hasSnapshot) {
        _featuredCharts = snapCharts ?? const [];
        _recommendedSonglists = snapSonglists ?? const [];
        for (final board in _featuredCharts) {
          final cached = catalog.peekTopSongsDetail(board.source, board.id);
          if (cached != null && cached.isNotEmpty) {
            _chartPreviews[board.id] = cached.take(3).toList();
          }
        }
        for (final sl in _recommendedSonglists.take(4)) {
          final cached = catalog.peekSonglistDetail(sl.source, sl.id);
          if (cached != null && cached.isNotEmpty) {
            _songlistPreviews[sl.id] = cached;
          }
        }
      }
    });
    if (hasSnapshot) {
      _claimDiscoverHeads(platform);
    }

    try {
      final results = await Future.wait([
        catalog.getTopSongs(platform.id, forceRefresh: force),
        catalog.getSonglists(
          source: platform.id,
          sortId: sortId,
          limit: 24,
          forceRefresh: force,
        ),
      ]);
      if (!mounted || _loadedPlatform != platform) return;

      final charts = (results[0] as List<ChartBoard>).take(4).toList();
      final songlists = (results[1] as List<SonglistSummary>).take(6).toList();
      for (final board in charts) {
        final cached = catalog.peekTopSongsDetail(board.source, board.id);
        if (cached != null && cached.isNotEmpty) {
          _chartPreviews[board.id] = cached.take(3).toList();
        }
      }
      setState(() {
        _featuredCharts = charts;
        _recommendedSonglists = songlists;
        _loading = false;
      });

      // Warm up top 4 recommended songlists (track lists + #1/#2 audio heads) so opening
      // any featured playlist from Home renders instantly and starts playing immediately.
      for (final sl in songlists.take(4)) {
        final cachedTracks = catalog.peekSonglistDetail(sl.source, sl.id);
        if (cachedTracks != null && cachedTracks.isNotEmpty) {
          _songlistPreviews[sl.id] = cachedTracks;
        }
        // Always refresh songlist detail quietly in background if not yet in memory cache
        unawaited(_warmSonglistPreview(platform, sl));
      }

      // Warm up top 3 chart previews concurrently & claim their #1 tracks for instant audio start
      for (final board in charts.take(3)) {
        unawaited(_loadChartPreview(platform, board));
      }
      _claimDiscoverHeads(platform);
    } catch (e) {
      if (!mounted || _loadedPlatform != platform) return;
      final msg = FriendlyError.report(
        e,
        scope: 'discover',
        db: ref.read(mobileServicesProvider).db,
        fallback: '发现页加载失败，请稍后重试',
      );
      if (_recommendedSonglists.isEmpty && _featuredCharts.isEmpty) {
        setState(() {
          _error = msg;
          _loading = false;
        });
      }
    }
  }

  void _claimDiscoverHeads(MusicPlatform platform) {
    final heads = <MusicTrack>[];
    // Interleave #1 tracks of top 4 songlists + top 3 charts, then #2 tracks of top 3 songlists
    // so even if Track #1 of a playlist is copyright-unavailable, Track #2 is already pre-cached.
    for (final sl in _recommendedSonglists.take(4)) {
      final list = _songlistPreviews[sl.id];
      if (list != null && list.isNotEmpty) heads.add(list[0]);
    }
    for (final board in _featuredCharts.take(3)) {
      final list = _chartPreviews[board.id];
      if (list != null && list.isNotEmpty) heads.add(list[0]);
    }
    for (final sl in _recommendedSonglists.take(3)) {
      final list = _songlistPreviews[sl.id];
      if (list != null && list.length > 1) heads.add(list[1]);
    }
    if (heads.isNotEmpty) {
      ref.read(mobileServicesProvider).resolver.claimPagePrefetch(
            'discover:${platform.id}',
            heads,
            limit: 10,
          );
    }
  }

  Future<void> _warmSonglistPreview(MusicPlatform platform, SonglistSummary sl) async {
    try {
      final (_, tracks) = await ref.read(mobileServicesProvider).catalog.getSonglistDetail(
            source: sl.source,
            id: sl.id,
          );
      if (!mounted || _loadedPlatform != platform || tracks.isEmpty) return;
      _songlistPreviews[sl.id] = tracks;
      _claimDiscoverHeads(platform);
    } catch (_) {}
  }

  Future<void> _loadChartPreview(MusicPlatform platform, ChartBoard board) async {
    try {
      final tracks = await ref.read(mobileServicesProvider).catalog.getTopSongsDetail(
            source: board.source,
            boardId: board.id,
            limit: 3,
          );
      if (!mounted || _loadedPlatform != platform) return;
      setState(() {
        _chartPreviews[board.id] = tracks.take(3).toList();
      });
      _claimDiscoverHeads(platform);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final platform = ref.watch(selectedPlatformProvider);
    if (_loadedPlatform != platform) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _loadForPlatform(platform);
      });
    }

    return Scaffold(
      appBar: const MobileTopHeader(showSearchBar: true),
      body: RefreshIndicator(
        color: Theme.of(context).colorScheme.primary,
        onRefresh: () => _loadForPlatform(platform, force: true),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
          children: [
            // ---- 私人漫游 (top of Discover, replacing the old featured chart hero) ----
            const RoamRadioCard(),

            if (_loading && _recommendedSonglists.isEmpty && _featuredCharts.isEmpty)
              const _DiscoverLoadingSkeleton()
            else if (_error != null && _recommendedSonglists.isEmpty && _featuredCharts.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 32, horizontal: 16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(_error!, textAlign: TextAlign.center),
                    const SizedBox(height: 12),
                    FilledButton(
                      onPressed: () => _loadForPlatform(platform, force: true),
                      child: const Text('重试'),
                    ),
                  ],
                ),
              )
            else ...[
              // ---- 推荐歌单 (6 curated) ----
              if (_recommendedSonglists.isNotEmpty) ...[
                const SizedBox(height: 20),
                _SectionTitleRow(
                  title: '推荐歌单',
                  actionLabel: '更多',
                  onAction: () => context.go('/songlists'),
                ),
                const SizedBox(height: 10),
                GridView.builder(
                  shrinkWrap: true,
                  physics: const NeverScrollableScrollPhysics(),
                  itemCount: _recommendedSonglists.length,
                  gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                    crossAxisCount: 3,
                    mainAxisSpacing: 14,
                    crossAxisSpacing: 11,
                    childAspectRatio: 0.72,
                  ),
                  itemBuilder: (ctx, i) {
                    final item = _recommendedSonglists[i];
                    return _SonglistCoverCard(
                      item: item,
                      onTapDown: () {
                        if (!_songlistPreviews.containsKey(item.id)) {
                          unawaited(_warmSonglistPreview(platform, item));
                        } else {
                          final head = _songlistPreviews[item.id]?.firstOrNull;
                          if (head != null) {
                            ref.read(mobileServicesProvider).resolver.speculativeTouchWarm(head);
                          }
                        }
                      },
                      onTap: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => CollectionDetailPage(
                            title: item.name,
                            subtitle: item.author,
                            description: item.desc,
                            coverUrl: item.img,
                            playCount: item.playCount,
                            songlistSummary: item,
                            initialTracks: _songlistPreviews[item.id] ??
                                ref
                                    .read(mobileServicesProvider)
                                    .catalog
                                    .peekSonglistDetail(item.source, item.id),
                            loader: () async {
                              final (_, tracks) = await ref
                                  .read(mobileServicesProvider)
                                  .catalog
                                  .getSonglistDetail(
                                    source: item.source,
                                    id: item.id,
                                  );
                              return tracks;
                            },
                            pageLoader: (page, forceRefresh) async {
                              final (_, tracks) = await ref
                                  .read(mobileServicesProvider)
                                  .catalog
                                  .getSonglistDetail(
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
                    );
                  },
                ),
              ],

              // ---- 精选榜单 (4 curated cards with top-3 previews) ----
              if (_featuredCharts.isNotEmpty) ...[
                const SizedBox(height: 22),
                _SectionTitleRow(
                  title: '精选榜单',
                  actionLabel: '全部榜单',
                  onAction: () => context.go('/charts'),
                ),
                const SizedBox(height: 10),
                ..._featuredCharts.map(
                  (board) => Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _ChartPreviewCard(
                      board: board,
                      previewTracks: _chartPreviews[board.id] ?? const [],
                      onTap: () => Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => CollectionDetailPage(
                            title: board.name,
                            subtitle: '${platform.label}官方榜单',
                            coverUrl: board.pic,
                            collectionKind: 'chart',
                            sourcePlatform: board.source,
                            sourceListId: board.id,
                            initialTracks: ref
                                .read(mobileServicesProvider)
                                .catalog
                                .peekTopSongsDetail(board.source, board.id),
                            loader: () => ref
                                .read(mobileServicesProvider)
                                .catalog
                                .getTopSongsDetail(
                                  source: board.source,
                                  boardId: board.id,
                                ),
                            pageLoader: (page, forceRefresh) => ref
                                .read(mobileServicesProvider)
                                .catalog
                                .getTopSongsDetail(
                                  source: board.source,
                                  boardId: board.id,
                                  page: page,
                                  forceRefresh: forceRefresh,
                                ),
                          ),
                        ),
                      ),
                      onQuickPlay: () async {
                        final preview = _chartPreviews[board.id];
                        final handler = ref.read(mobileServicesProvider).audioHandler;
                        final contextId = 'chart:${board.source}:${board.id}';
                        final hadPreview = preview != null && preview.isNotEmpty;
                        if (hadPreview) {
                          await handler.playTracks(
                            preview,
                            startIndex: 0,
                            queueContextId: contextId,
                            skipKnownUnplayable: true,
                          );
                        }
                        final full = await ref
                            .read(mobileServicesProvider)
                            .catalog
                            .getTopSongsDetail(source: board.source, boardId: board.id);
                        if (full.isNotEmpty && mounted) {
                          if (hadPreview) {
                            handler.appendTracksToQueue(
                              full,
                              expectedContextId: contextId,
                            );
                          } else {
                            await handler.playTracks(
                              full,
                              startIndex: 0,
                              queueContextId: contextId,
                              skipKnownUnplayable: true,
                            );
                          }
                        }
                      },
                    ),
                  ),
                ),
              ],
            ],
          ],
        ),
      ),
    );
  }
}

class _DiscoverLoadingSkeleton extends StatelessWidget {
  const _DiscoverLoadingSkeleton();

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final boxColor = cs.surfaceContainerHigh;
    final subtleColor = cs.surfaceContainer;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 20),
        Container(
          width: 84,
          height: 20,
          decoration: BoxDecoration(
            color: boxColor,
            borderRadius: BorderRadius.circular(8),
          ),
        ),
        const SizedBox(height: 12),
        GridView.builder(
          shrinkWrap: true,
          physics: const NeverScrollableScrollPhysics(),
          itemCount: 6,
          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
            crossAxisCount: 3,
            mainAxisSpacing: 14,
            crossAxisSpacing: 11,
            childAspectRatio: 0.72,
          ),
          itemBuilder: (_, _) => Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              AspectRatio(
                aspectRatio: 1,
                child: Container(
                  decoration: BoxDecoration(
                    color: boxColor,
                    borderRadius: BorderRadius.circular(16),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Container(
                height: 12,
                width: double.infinity,
                decoration: BoxDecoration(
                  color: subtleColor,
                  borderRadius: BorderRadius.circular(6),
                ),
              ),
              const SizedBox(height: 5),
              Container(
                height: 12,
                width: 64,
                decoration: BoxDecoration(
                  color: subtleColor,
                  borderRadius: BorderRadius.circular(6),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 22),
        Container(
          width: 84,
          height: 20,
          decoration: BoxDecoration(
            color: boxColor,
            borderRadius: BorderRadius.circular(8),
          ),
        ),
        const SizedBox(height: 12),
        for (var i = 0; i < 2; i++)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Container(
              height: 108,
              decoration: BoxDecoration(
                color: subtleColor,
                borderRadius: BorderRadius.circular(20),
              ),
            ),
          ),
      ],
    );
  }
}

class _SectionTitleRow extends StatelessWidget {
  const _SectionTitleRow({
    required this.title,
    required this.actionLabel,
    required this.onAction,
  });

  final String title;
  final String actionLabel;
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Row(
      children: [
        Text(title, style: JournalTheme.displaySerif(fontSize: 19)),
        const Spacer(),
        TextButton(
          style: TextButton.styleFrom(
            foregroundColor: cs.primary,
            visualDensity: VisualDensity.compact,
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
          ),
          onPressed: onAction,
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(actionLabel, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
              const Icon(Icons.chevron_right_rounded, size: 17),
            ],
          ),
        ),
      ],
    );
  }
}

class _SonglistCoverCard extends StatelessWidget {
  const _SonglistCoverCard({
    required this.item,
    required this.onTap,
    this.onTapDown,
  });

  final SonglistSummary item;
  final VoidCallback onTap;
  final VoidCallback? onTapDown;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return InkWell(
      onTapDown: onTapDown != null ? (_) => onTapDown!() : null,
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AspectRatio(
            aspectRatio: 1,
            child: Stack(
              fit: StackFit.expand,
              children: [
                CoverArtImage(
                  url: item.img,
                  borderRadius: 16,
                  iconSize: 28,
                ),
                if (item.playCount != null && item.playCount!.isNotEmpty)
                  Positioned(
                    top: 6,
                    right: 6,
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                      decoration: BoxDecoration(
                        color: Colors.black.withValues(alpha: 0.52),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          const Icon(Icons.play_arrow_rounded, size: 11, color: Colors.white),
                          const SizedBox(width: 2),
                          Text(
                            item.playCount!,
                            style: const TextStyle(
                              fontSize: 10,
                              color: Colors.white,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                Positioned(
                  bottom: 6,
                  right: 6,
                  child: Container(
                    width: 26,
                    height: 26,
                    decoration: BoxDecoration(
                      color: cs.surface.withValues(alpha: 0.88),
                      shape: BoxShape.circle,
                    ),
                    child: Icon(Icons.play_arrow_rounded, size: 16, color: cs.primary),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 6),
          Text(
            item.name,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: 12.5,
              height: 1.25,
              color: cs.onSurface,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }
}

class _ChartPreviewCard extends StatelessWidget {
  const _ChartPreviewCard({
    required this.board,
    required this.previewTracks,
    required this.onTap,
    required this.onQuickPlay,
  });

  final ChartBoard board;
  final List<MusicTrack> previewTracks;
  final VoidCallback onTap;
  final VoidCallback onQuickPlay;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Material(
      color: cs.surfaceContainerLow,
      borderRadius: BorderRadius.circular(20),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Row(
            children: [
              Stack(
                children: [
                  CoverArtImage(
                    url: board.pic,
                    width: 82,
                    height: 82,
                    borderRadius: 14,
                    iconSize: 28,
                  ),
                  Positioned(
                    right: 5,
                    bottom: 5,
                    child: GestureDetector(
                      onTap: onQuickPlay,
                      child: Container(
                        width: 28,
                        height: 28,
                        decoration: BoxDecoration(
                          color: cs.primaryContainer,
                          shape: BoxShape.circle,
                        ),
                        child: Icon(
                          Icons.play_arrow_rounded,
                          size: 18,
                          color: cs.onPrimaryContainer,
                        ),
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      board.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 15.5,
                        fontWeight: FontWeight.w700,
                        color: cs.onSurface,
                      ),
                    ),
                    const SizedBox(height: 6),
                    if (previewTracks.isEmpty)
                      Text(
                        '点击查看完整榜单曲目',
                        style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
                      )
                    else
                      ...previewTracks.asMap().entries.map((entry) {
                        final idx = entry.key;
                        final t = entry.value;
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 3),
                          child: Row(
                            children: [
                              Text(
                                '${idx + 1}',
                                style: JournalTheme.monoMeta(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                  color: idx == 0 ? cs.primary : cs.onSurfaceVariant,
                                ),
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  '${t.name} - ${t.singer}',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 12.5,
                                    color: cs.onSurfaceVariant,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        );
                      }),
                  ],
                ),
              ),
              Icon(Icons.chevron_right_rounded, color: cs.onSurfaceVariant, size: 20),
            ],
          ),
        ),
      ),
    );
  }
}
