import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/journal_theme.dart';
import '../widgets/collection_detail_page.dart';
import '../widgets/cover_art_image.dart';
import '../widgets/mobile_top_header.dart';

/// Dedicated "榜单" tab inspired by NetEase Cloud Music / QQ Music:
/// - Official top charts shown as rich horizontal cards with Top-3 track previews
/// - Remaining curated charts in a crisp 3-column cover grid
class ChartsScreen extends ConsumerStatefulWidget {
  const ChartsScreen({super.key});

  @override
  ConsumerState<ChartsScreen> createState() => _ChartsScreenState();
}

class _ChartsScreenState extends ConsumerState<ChartsScreen> {
  MusicPlatform? _loadedPlatform;
  bool _loading = false;
  String? _error;
  List<ChartBoard> _charts = const [];
  final Map<String, List<MusicTrack>> _previews = {};

  Future<void> _load(MusicPlatform platform, {bool force = false}) async {
    if (!force && _loadedPlatform == platform && (_charts.isNotEmpty || _loading)) {
      return;
    }
    _loadedPlatform = platform;
    final catalog = ref.read(mobileServicesProvider).catalog;
    final snapCharts = force ? null : catalog.peekTopSongs(platform.id);
    final hasSnapshot = snapCharts != null && snapCharts.isNotEmpty;
    setState(() {
      _loading = !hasSnapshot;
      _error = null;
      _previews.clear();
      if (hasSnapshot) {
        _charts = snapCharts;
        for (final board in snapCharts.take(5)) {
          final cached = catalog.peekTopSongsDetail(board.source, board.id);
          if (cached != null && cached.isNotEmpty) {
            _previews[board.id] = cached.take(3).toList();
          }
        }
      }
    });
    try {
      final list = await catalog.getTopSongs(platform.id, forceRefresh: force);
      if (!mounted || _loadedPlatform != platform) return;
      for (final board in list.take(5)) {
        final cached = catalog.peekTopSongsDetail(board.source, board.id);
        if (cached != null && cached.isNotEmpty) {
          _previews[board.id] = cached.take(3).toList();
        }
      }
      setState(() {
        _charts = list;
        _loading = false;
      });
      // Warm up top 3 official chart previews concurrently & claim their #1 tracks for instant start
      final heads = <MusicTrack>[];
      for (final board in list.take(3)) {
        final existing = _previews[board.id];
        if (existing != null && existing.isNotEmpty) {
          heads.add(existing.first);
        } else {
          unawaited(_loadPreview(platform, board));
        }
      }
      if (heads.isNotEmpty) {
        ref.read(mobileServicesProvider).resolver.claimPagePrefetch(
              'charts:${platform.id}',
              heads,
              limit: 6,
            );
      }
    } catch (e) {
      if (!mounted || _loadedPlatform != platform) return;
      final msg = FriendlyError.report(
        e,
        scope: 'charts',
        db: ref.read(mobileServicesProvider).db,
        fallback: '排行榜加载失败，请稍后重试',
      );
      setState(() {
        _error = msg;
        _loading = false;
      });
    }
  }

  Future<void> _loadPreview(MusicPlatform platform, ChartBoard board) async {
    try {
      final tracks = await ref.read(mobileServicesProvider).catalog.getTopSongsDetail(
            source: board.source,
            boardId: board.id,
            limit: 3,
          );
      if (!mounted || _loadedPlatform != platform) return;
      setState(() {
        _previews[board.id] = tracks.take(3).toList();
      });
      final heads = _charts
          .take(5)
          .map((b) => _previews[b.id]?.firstOrNull)
          .whereType<MusicTrack>()
          .toList();
      if (heads.isNotEmpty) {
        ref.read(mobileServicesProvider).resolver.claimPagePrefetch(
              'charts:${platform.id}',
              heads,
              limit: 6,
            );
      }
    } catch (_) {}
  }

  void _openChart(ChartBoard board, MusicPlatform platform) {
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => CollectionDetailPage(
          title: board.name,
          subtitle: '${platform.label}排行榜',
          coverUrl: board.pic,
          collectionKind: 'chart',
          sourcePlatform: board.source,
          sourceListId: board.id,
          loader: () => ref.read(mobileServicesProvider).catalog.getTopSongsDetail(
                source: board.source,
                boardId: board.id,
              ),
          pageLoader: (page, forceRefresh) =>
              ref.read(mobileServicesProvider).catalog.getTopSongsDetail(
                    source: board.source,
                    boardId: board.id,
                    page: page,
                    forceRefresh: forceRefresh,
                  ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final platform = ref.watch(selectedPlatformProvider);
    if (_loadedPlatform != platform) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _load(platform);
      });
    }

    final official = _charts.take(5).toList();
    final others = _charts.length > 5 ? _charts.sublist(5) : const <ChartBoard>[];

    return Scaffold(
      appBar: const MobileTopHeader(title: '排行榜'),
      body: RefreshIndicator(
        color: Theme.of(context).colorScheme.primary,
        onRefresh: () => _load(platform, force: true),
        child: _loading && _charts.isEmpty
            ? Center(child: CircularProgressIndicator(color: Theme.of(context).colorScheme.primary))
            : _error != null && _charts.isEmpty
                ? Center(
                    child: Padding(
                      padding: const EdgeInsets.all(24),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(_error!, textAlign: TextAlign.center),
                          const SizedBox(height: 12),
                          FilledButton(
                            onPressed: () => _load(platform, force: true),
                            child: const Text('重试'),
                          ),
                        ],
                      ),
                    ),
                  )
                : ListView(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
                    children: [
                      if (official.isNotEmpty) ...[
                        Text('官方热榜', style: JournalTheme.displaySerif(fontSize: 19)),
                        const SizedBox(height: 10),
                        ...official.map((board) {
                          final preview = _previews[board.id] ?? const <MusicTrack>[];
                          final cs = Theme.of(context).colorScheme;
                          return Padding(
                            padding: const EdgeInsets.only(bottom: 12),
                            child: Material(
                              color: cs.surfaceContainerLow,
                              borderRadius: BorderRadius.circular(20),
                              clipBehavior: Clip.antiAlias,
                              child: InkWell(
                                onTap: () => _openChart(board, platform),
                                child: Padding(
                                  padding: const EdgeInsets.all(12),
                                  child: Row(
                                    children: [
                                      CoverArtImage(
                                        url: board.pic,
                                        width: 84,
                                        height: 84,
                                        borderRadius: 14,
                                        iconSize: 28,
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
                                            if (preview.isEmpty)
                                              Text(
                                                '点击浏览完整榜单',
                                                style: TextStyle(
                                                  fontSize: 12,
                                                  color: cs.onSurfaceVariant,
                                                ),
                                              )
                                            else
                                              ...preview.asMap().entries.map((entry) {
                                                final i = entry.key;
                                                final t = entry.value;
                                                return Padding(
                                                  padding: const EdgeInsets.only(bottom: 3),
                                                  child: Row(
                                                    children: [
                                                      Text(
                                                        '${i + 1}',
                                                        style: JournalTheme.monoMeta(
                                                          fontSize: 11.5,
                                                          fontWeight: FontWeight.w700,
                                                          color: i == 0
                                                              ? cs.primary
                                                              : cs.onSurfaceVariant,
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
                                      Icon(
                                        Icons.chevron_right_rounded,
                                        color: cs.onSurfaceVariant,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          );
                        }),
                      ],
                      if (others.isNotEmpty) ...[
                        const SizedBox(height: 12),
                        Text('更多精选榜', style: JournalTheme.displaySerif(fontSize: 19)),
                        const SizedBox(height: 10),
                        GridView.builder(
                          shrinkWrap: true,
                          physics: const NeverScrollableScrollPhysics(),
                          itemCount: others.length,
                          gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                            crossAxisCount: 3,
                            mainAxisSpacing: 14,
                            crossAxisSpacing: 11,
                            childAspectRatio: 0.74,
                          ),
                          itemBuilder: (ctx, i) {
                            final board = others[i];
                            return InkWell(
                              onTap: () => _openChart(board, platform),
                              borderRadius: BorderRadius.circular(16),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  AspectRatio(
                                    aspectRatio: 1,
                                    child: CoverArtImage(
                                      url: board.pic,
                                      borderRadius: 16,
                                      iconSize: 26,
                                    ),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    board.name,
                                    maxLines: 2,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      height: 1.25,
                                      fontWeight: FontWeight.w500,
                                      color: Theme.of(context).colorScheme.onSurface,
                                    ),
                                  ),
                                ],
                              ),
                            );
                          },
                        ),
                      ],
                    ],
                  ),
      ),
    );
  }
}
