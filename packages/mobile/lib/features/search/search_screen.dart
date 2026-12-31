import 'dart:async';

// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/catalog/search_aggregator.dart';
import '../../core/download/download_models.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../core/player/track_resolver.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../downloads/download_quality_sheet.dart';
import '../widgets/add_to_playlist_sheet.dart';
import '../widgets/cover_art_image.dart';
import '../widgets/track_tile.dart';

class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({super.key});

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  static const Duration _kAggregatedPlatformTimeout = Duration(seconds: 8);

  final TextEditingController _controller = TextEditingController();
  Timer? _tipDebounce;
  late MusicPlatform _platform;
  late final TrackResolver _resolver;

  bool _aggregated = false;
  int _searchSeq = 0;
  int _page = 1;
  bool _hasSearched = false;
  bool _searching = false;
  bool _loadingMore = false;
  bool _hasMore = false;
  String? _error;

  List<MusicTrack> _results = const [];
  List<AggregatedTrackGroup> _aggregatedGroups = const [];
  Map<String, List<MusicTrack>> _aggregatedRawBySource = const {};
  int _aggregatedSucceededPlatforms = 0;
  int _aggregatedFailedPlatforms = 0;
  String? _expandedGroupKey;

  List<String> _hotWords = const [];
  List<String> _tips = const [];

  @override
  void initState() {
    super.initState();
    _platform = ref.read(selectedPlatformProvider);
    _resolver = ref.read(mobileServicesProvider).resolver;
    _loadHotSearch();
  }

  @override
  void dispose() {
    _tipDebounce?.cancel();
    _resolver.releasePagePrefetch('search');
    _controller.dispose();
    super.dispose();
  }

  Future<void> _loadHotSearch() async {
    final platform = _platform;
    try {
      final hot = await ref.read(mobileServicesProvider).catalog.hotSearch(platform.id);
      if (mounted && _platform == platform) {
        setState(() => _hotWords = hot.take(12).toList());
      }
    } catch (_) {}
  }

  void _scheduleTips(String value) {
    _tipDebounce?.cancel();
    final trimmed = value.trim();
    if (trimmed.isEmpty) {
      setState(() => _tips = const []);
      return;
    }
    _tipDebounce = Timer(const Duration(milliseconds: 220), () {
      _loadTips(trimmed);
    });
  }

  Future<void> _loadTips(String value) async {
    final platform = _platform;
    try {
      final tips = await ref.read(mobileServicesProvider).catalog.tipSearch(platform.id, value);
      if (mounted && _platform == platform && _controller.text.trim() == value) {
        setState(() => _tips = tips.take(8).toList());
      }
    } catch (_) {}
  }

  Future<void> _executeSearch(String query) async {
    final q = query.trim();
    if (q.isEmpty) return;
    _tipDebounce?.cancel();
    FocusScope.of(context).unfocus();
    _controller.text = q;
    final services = ref.read(mobileServicesProvider);
    services.db.addSearchHistory(q);

    if (_aggregated) {
      await _executeAggregatedSearch(q);
      return;
    }

    final seq = ++_searchSeq;
    final platform = _platform;
    setState(() {
      _hasSearched = true;
      _searching = true;
      _loadingMore = false;
      _page = 1;
      _hasMore = false;
      _error = null;
      _tips = const [];
      _expandedGroupKey = null;
    });

    try {
      final tracks = await services.catalog.searchMusic(
        source: platform.id,
        query: q,
        page: 1,
        limit: 25,
      );
      if (!mounted || seq != _searchSeq) return;
      setState(() {
        _results = tracks;
        _aggregatedGroups = const [];
        _aggregatedRawBySource = const {};
        _hasMore = tracks.length >= 20;
        _searching = false;
      });
      if (tracks.isNotEmpty) {
        _resolver.claimPagePrefetch('search', tracks, limit: 6);
      }
    } catch (e) {
      if (!mounted || seq != _searchSeq) return;
      final msg = FriendlyError.report(
        e,
        scope: 'search',
        db: services.db,
        fallback: '搜索失败，请稍后重试',
      );
      setState(() {
        _error = msg;
        _searching = false;
      });
    }
  }

  Future<void> _executeAggregatedSearch(String q) async {
    final services = ref.read(mobileServicesProvider);
    final seq = ++_searchSeq;
    setState(() {
      _hasSearched = true;
      _searching = true;
      _loadingMore = false;
      _page = 1;
      _hasMore = false;
      _error = null;
      _tips = const [];
      _results = const [];
      _aggregatedGroups = const [];
      _aggregatedRawBySource = const {};
      _aggregatedSucceededPlatforms = 0;
      _aggregatedFailedPlatforms = 0;
      _expandedGroupKey = null;
    });

    final outcomes = await Future.wait(
      MusicPlatform.values.map((p) async {
        try {
          final list = await services.catalog
              .searchMusic(source: p.id, query: q, page: 1, limit: 20)
              .timeout(_kAggregatedPlatformTimeout);
          return (source: p.id, ok: true, list: list);
        } catch (_) {
          return (source: p.id, ok: false, list: const <MusicTrack>[]);
        }
      }),
    );

    if (!mounted || seq != _searchSeq) return;

    var okCount = 0;
    var failCount = 0;
    final rawBySource = <String, List<MusicTrack>>{};
    final batches = <PlatformSearchBatch>[];
    var anyHasMore = false;

    for (final outcome in outcomes) {
      if (outcome.ok) {
        okCount += 1;
        rawBySource[outcome.source] = List<MusicTrack>.from(outcome.list);
        if (outcome.list.isNotEmpty) {
          batches.add(PlatformSearchBatch(source: outcome.source, list: outcome.list));
        }
        if (outcome.list.length >= 18) anyHasMore = true;
      } else {
        failCount += 1;
      }
    }

    if (okCount == 0 && failCount > 0) {
      setState(() {
        _error = '各平台暂时无法响应，请稍后重试';
        _searching = false;
        _aggregatedSucceededPlatforms = 0;
        _aggregatedFailedPlatforms = failCount;
      });
      return;
    }

    final groups = aggregateSearchResults(batches);
    setState(() {
      _aggregatedRawBySource = rawBySource;
      _aggregatedGroups = groups;
      _aggregatedSucceededPlatforms = okCount;
      _aggregatedFailedPlatforms = failCount;
      _hasMore = anyHasMore && groups.isNotEmpty;
      _searching = false;
    });

    if (groups.isNotEmpty) {
      _resolver.claimPagePrefetch(
        'search',
        groups.map((g) => g.canonical).toList(),
        limit: 6,
      );
    }
  }

  Future<void> _loadMore() async {
    if (_loadingMore || !_hasMore) return;
    final q = _controller.text.trim();
    if (q.isEmpty) return;

    if (_aggregated) {
      await _loadMoreAggregated(q);
      return;
    }

    final seq = _searchSeq;
    final platform = _platform;
    final nextPage = _page + 1;
    setState(() => _loadingMore = true);
    try {
      final more = await ref.read(mobileServicesProvider).catalog.searchMusic(
            source: platform.id,
            query: q,
            page: nextPage,
            limit: 25,
          );
      if (!mounted || seq != _searchSeq) return;
      final existingIds = _results.map((e) => e.id).toSet();
      final fresh = more.where((t) => !existingIds.contains(t.id)).toList();
      setState(() {
        _page = nextPage;
        _results = [..._results, ...fresh];
        _hasMore = more.length >= 20 && fresh.isNotEmpty;
        _loadingMore = false;
      });
    } catch (_) {
      if (mounted && seq == _searchSeq) {
        setState(() => _loadingMore = false);
      }
    }
  }

  Future<void> _loadMoreAggregated(String q) async {
    final seq = _searchSeq;
    final nextPage = _page + 1;
    setState(() => _loadingMore = true);

    final services = ref.read(mobileServicesProvider);
    final outcomes = await Future.wait(
      MusicPlatform.values.map((p) async {
        try {
          final list = await services.catalog
              .searchMusic(source: p.id, query: q, page: nextPage, limit: 20)
              .timeout(_kAggregatedPlatformTimeout);
          return (source: p.id, list: list);
        } catch (_) {
          return (source: p.id, list: const <MusicTrack>[]);
        }
      }),
    );

    if (!mounted || seq != _searchSeq) return;

    final mergedRaw = <String, List<MusicTrack>>{
      for (final entry in _aggregatedRawBySource.entries)
        entry.key: List<MusicTrack>.from(entry.value),
    };
    var addedAny = false;
    var anyHasMore = false;
    for (final outcome in outcomes) {
      if (outcome.list.isEmpty) continue;
      if (outcome.list.length >= 18) anyHasMore = true;
      final existing = mergedRaw.putIfAbsent(outcome.source, () => <MusicTrack>[]);
      final existingIds = existing.map((t) => t.id).toSet();
      for (final t in outcome.list) {
        if (existingIds.add(t.id)) {
          existing.add(t);
          addedAny = true;
        }
      }
    }

    final batches = MusicPlatform.values
        .map((p) => PlatformSearchBatch(source: p.id, list: mergedRaw[p.id] ?? const []))
        .where((b) => b.list.isNotEmpty)
        .toList();
    final nextGroups = aggregateSearchResults(batches);

    setState(() {
      _page = nextPage;
      _aggregatedRawBySource = mergedRaw;
      _aggregatedGroups = nextGroups;
      _hasMore = anyHasMore && addedAny;
      _loadingMore = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    final snap = ref.watch(playerSnapshotProvider).asData?.value;
    final history = services.db.getSearchHistory(limit: 12);
    final cs = Theme.of(context).colorScheme;
    final hasActiveResults = _aggregated ? _aggregatedGroups.isNotEmpty : _results.isNotEmpty;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          titleSpacing: 0,
          title: Padding(
            padding: const EdgeInsets.only(right: 14),
            child: SizedBox(
              height: 44,
              child: TextField(
                controller: _controller,
                autofocus: true,
                textInputAction: TextInputAction.search,
                decoration: InputDecoration(
                  hintText: '搜索歌曲、歌手或专辑',
                  filled: true,
                  fillColor: cs.surfaceContainerHigh,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 0),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(24),
                    borderSide: BorderSide.none,
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(24),
                    borderSide: BorderSide.none,
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(24),
                    borderSide: BorderSide(color: cs.primary, width: 1.4),
                  ),
                  prefixIcon: Icon(Icons.search_rounded, size: 20, color: cs.onSurfaceVariant),
                  suffixIcon: _controller.text.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.close_rounded, size: 18),
                          onPressed: () {
                            _searchSeq += 1;
                            _tipDebounce?.cancel();
                            _controller.clear();
                            setState(() {
                              _hasSearched = false;
                              _searching = false;
                              _error = null;
                              _results = const [];
                              _aggregatedGroups = const [];
                              _aggregatedRawBySource = const {};
                              _expandedGroupKey = null;
                              _tips = const [];
                            });
                          },
                        )
                      : null,
                ),
                onChanged: (v) {
                  setState(() {});
                  _scheduleTips(v);
                },
                onSubmitted: _executeSearch,
              ),
            ),
          ),
          bottom: PreferredSize(
            preferredSize: const Size.fromHeight(48),
            child: SizedBox(
              height: 48,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
                children: [
                  Padding(
                    padding: const EdgeInsets.only(right: 8),
                    child: ChoiceChip(
                      label: const Text('聚合'),
                      selected: _aggregated,
                      showCheckmark: false,
                      side: BorderSide.none,
                      backgroundColor: cs.surfaceContainerLow,
                      selectedColor: cs.secondaryContainer,
                      onSelected: (_) {
                        if (_aggregated) return;
                        setState(() => _aggregated = true);
                        if (_controller.text.trim().isNotEmpty) {
                          _executeSearch(_controller.text);
                        }
                      },
                    ),
                  ),
                  ...MusicPlatform.values.map((p) {
                    final selected = !_aggregated && p == _platform;
                    return Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: ChoiceChip(
                        label: Text(p.label),
                        selected: selected,
                        showCheckmark: false,
                        side: BorderSide.none,
                        backgroundColor: cs.surfaceContainerLow,
                        selectedColor: cs.secondaryContainer,
                        onSelected: (_) {
                          if (!_aggregated && _platform == p) return;
                          setState(() {
                            _aggregated = false;
                            _platform = p;
                          });
                          _loadHotSearch();
                          if (_controller.text.trim().isNotEmpty) {
                            _executeSearch(_controller.text);
                          }
                        },
                      ),
                    );
                  }),
                ],
              ),
            ),
          ),
        ),
        body: _tips.isNotEmpty && !_hasSearched
            ? ListView.separated(
                itemCount: _tips.length,
                separatorBuilder: (_, _) => const Divider(),
                itemBuilder: (ctx, i) => ListTile(
                  leading: Icon(Icons.search_rounded, size: 19, color: cs.onSurfaceVariant),
                  title: Text(_tips[i]),
                  onTap: () => _executeSearch(_tips[i]),
                ),
              )
            : _searching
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
                              FilledButton(
                                onPressed: () => _executeSearch(_controller.text),
                                child: const Text('重试'),
                              ),
                            ],
                          ),
                        ),
                      )
                    : _hasSearched && !hasActiveResults
                        ? Center(
                            child: Padding(
                              padding: const EdgeInsets.all(28),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.search_off_rounded, size: 42, color: cs.onSurfaceVariant),
                                  const SizedBox(height: 10),
                                  Text(
                                    '未找到相关歌曲，可切换上方平台重试',
                                    style: TextStyle(fontSize: 13.5, color: cs.onSurfaceVariant),
                                  ),
                                ],
                              ),
                            ),
                          )
                        : _aggregated && _aggregatedGroups.isNotEmpty
                            ? _buildAggregatedList(context, cs, snap?.currentTrack?.id)
                            : _results.isNotEmpty
                                ? ListView.builder(
                                    padding: const EdgeInsets.only(top: 4, bottom: 20),
                                    itemCount: _results.length + (_hasMore ? 1 : 0),
                                    itemBuilder: (ctx, idx) {
                                      if (idx == _results.length) {
                                        return _buildLoadMoreFooter(cs);
                                      }
                                      final track = _results[idx];
                                      return TrackTile(
                                        track: track,
                                        isActive: snap?.currentTrack?.id == track.id,
                                        onTap: () => services.audioHandler.playSingleTrack(track),
                                      );
                                    },
                                  )
                                : ListView(
                                    padding: const EdgeInsets.all(16),
                                    children: [
                                      if (history.isNotEmpty) ...[
                                        Row(
                                          children: [
                                            Text('搜索历史', style: JournalTheme.displaySerif(fontSize: 17)),
                                            const Spacer(),
                                            TextButton(
                                              onPressed: () {
                                                services.db.clearSearchHistory();
                                                setState(() {});
                                              },
                                              child: const Text('清空'),
                                            ),
                                          ],
                                        ),
                                        Wrap(
                                          spacing: 8,
                                          runSpacing: 8,
                                          children: history
                                              .map(
                                                (h) => ActionChip(
                                                  side: BorderSide.none,
                                                  backgroundColor: cs.surfaceContainerLow,
                                                  label: Text(h),
                                                  onPressed: () => _executeSearch(h),
                                                ),
                                              )
                                              .toList(),
                                        ),
                                        const SizedBox(height: 20),
                                      ],
                                      if (_hotWords.isNotEmpty) ...[
                                        Text('热搜榜', style: JournalTheme.displaySerif(fontSize: 17)),
                                        const SizedBox(height: 10),
                                        Wrap(
                                          spacing: 8,
                                          runSpacing: 8,
                                          children: _hotWords
                                              .map(
                                                (w) => ActionChip(
                                                  side: BorderSide.none,
                                                  backgroundColor: cs.surfaceContainerLow,
                                                  label: Text(w),
                                                  onPressed: () => _executeSearch(w),
                                                ),
                                              )
                                              .toList(),
                                        ),
                                      ],
                                    ],
                                  ),
      ),
    );
  }

  Widget _buildLoadMoreFooter(ColorScheme cs) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 16),
      child: Center(
        child: _loadingMore
            ? SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(strokeWidth: 2, color: cs.primary),
              )
            : OutlinedButton(
                onPressed: _loadMore,
                child: const Text('加载更多结果'),
              ),
      ),
    );
  }

  Widget _buildAggregatedList(BuildContext context, ColorScheme cs, String? activeTrackId) {
    return ListView.builder(
      padding: const EdgeInsets.only(top: 6, bottom: 24),
      itemCount: _aggregatedGroups.length + 1 + (_hasMore ? 1 : 0),
      itemBuilder: (ctx, idx) {
        if (idx == 0) {
          return Padding(
            padding: const EdgeInsets.fromLTRB(16, 2, 16, 8),
            child: Row(
              children: [
                Text(
                  '已聚合 ${_aggregatedGroups.length} 首去重曲目 · $_aggregatedSucceededPlatforms 个平台',
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w500,
                    color: cs.onSurfaceVariant,
                  ),
                ),
                if (_aggregatedFailedPlatforms > 0) ...[
                  const SizedBox(width: 6),
                  Text(
                    '（$_aggregatedFailedPlatforms 暂未响应）',
                    style: TextStyle(fontSize: 11.5, color: cs.onSurfaceVariant.withValues(alpha: 0.75)),
                  ),
                ],
              ],
            ),
          );
        }
        final groupIdx = idx - 1;
        if (groupIdx == _aggregatedGroups.length) {
          return _buildLoadMoreFooter(cs);
        }
        final group = _aggregatedGroups[groupIdx];
        final isExpanded = _expandedGroupKey == group.groupKey;
        return _AggregatedTrackCard(
          group: group,
          activeTrackId: activeTrackId,
          expanded: isExpanded,
          onToggleExpand: () {
            setState(() {
              _expandedGroupKey = isExpanded ? null : group.groupKey;
            });
          },
        );
      },
    );
  }
}

class _AggregatedTrackCard extends ConsumerWidget {
  const _AggregatedTrackCard({
    required this.group,
    required this.activeTrackId,
    required this.expanded,
    required this.onToggleExpand,
  });

  final AggregatedTrackGroup group;
  final String? activeTrackId;
  final bool expanded;
  final VoidCallback onToggleExpand;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(libraryRevisionProvider);
    ref.watch(downloadOverviewProvider);
    final services = ref.read(mobileServicesProvider);
    final cs = Theme.of(context).colorScheme;
    final canonical = group.canonical;
    final isActive = activeTrackId != null && group.variants.any((v) => v.id == activeTrackId);
    final isLoved = services.db.isTrackInPlaylist('love', canonical.id);
    final downloaded = services.downloadStore.getDownloadedTrack(buildTrackKey(canonical));
    final localCover = localDownloadCoverPath(services, downloaded);
    final bestQualityBadge = formatQualityBadge(group.bestQuality);

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      child: Material(
        color: isActive
            ? cs.secondaryContainer.withValues(alpha: 0.52)
            : cs.surfaceContainerLowest.withValues(alpha: 0.85),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(
            color: isActive ? cs.primary.withValues(alpha: 0.35) : cs.outlineVariant.withValues(alpha: 0.6),
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            InkWell(
              onTapDown: (_) => services.resolver.speculativeTouchWarm(canonical),
              onTap: () => services.audioHandler.playSingleTrack(canonical),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(10, 10, 8, 10),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    CoverArtImage(
                      url: canonical.picUrl,
                      fallbackUrls: [
                        for (final v in group.variants)
                          if (v.picUrl != canonical.picUrl) v.picUrl,
                      ],
                      localFilePath: localCover,
                      width: 50,
                      height: 50,
                      borderRadius: 12,
                      iconSize: 20,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  canonical.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 14.5,
                                    fontWeight: isActive ? FontWeight.w700 : FontWeight.w600,
                                    color: isActive ? cs.primary : cs.onSurface,
                                  ),
                                ),
                              ),
                              if (bestQualityBadge != null) ...[
                                const SizedBox(width: 6),
                                _PillBadge(
                                  label: bestQualityBadge,
                                  background: cs.tertiaryContainer,
                                  foreground: cs.onTertiaryContainer,
                                ),
                              ],
                            ],
                          ),
                          const SizedBox(height: 3),
                          Text(
                            [
                              canonical.singer,
                              if (canonical.albumName.isNotEmpty) canonical.albumName,
                              if (canonical.interval != null) canonical.interval!,
                            ].join(' · '),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
                          ),
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 5,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              ...group.platforms.map(
                                (p) => _PillBadge(
                                  label: getPlatformShortLabel(p),
                                  background: cs.primaryContainer.withValues(alpha: 0.72),
                                  foreground: cs.onPrimaryContainer,
                                ),
                              ),
                              InkWell(
                                borderRadius: BorderRadius.circular(999),
                                onTap: onToggleExpand,
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: cs.surfaceContainerHigh,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: [
                                      Text(
                                        group.variants.length > 1
                                            ? '${group.variants.length} 个版本'
                                            : '版本详情',
                                        style: TextStyle(
                                          fontSize: 10.5,
                                          fontWeight: FontWeight.w500,
                                          color: cs.onSurfaceVariant,
                                        ),
                                      ),
                                      const SizedBox(width: 2),
                                      Icon(
                                        expanded
                                            ? Icons.keyboard_arrow_up_rounded
                                            : Icons.keyboard_arrow_down_rounded,
                                        size: 14,
                                        color: cs.onSurfaceVariant,
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      icon: Icon(
                        isLoved ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                        size: 20,
                        color: isLoved ? cs.primary : cs.onSurfaceVariant,
                      ),
                      onPressed: () {
                        if (isLoved) {
                          services.db.removeTrackFromPlaylist('love', canonical.id);
                          unawaited(
                            services.downloadService.onUserPlaylistTracksRemoved('love', [canonical]),
                          );
                        } else {
                          services.db.addTrackToPlaylist('love', canonical);
                          unawaited(
                            services.downloadService.onUserPlaylistTracksAdded('love', [canonical]),
                          );
                        }
                        ref.read(libraryRevisionProvider.notifier).bump();
                      },
                    ),
                  ],
                ),
              ),
            ),
            if (expanded)
              Container(
                decoration: BoxDecoration(
                  color: cs.surfaceContainerLow.withValues(alpha: 0.8),
                  border: Border(top: BorderSide(color: cs.outlineVariant.withValues(alpha: 0.5))),
                ),
                child: Column(
                  children: [
                    for (var i = 0; i < group.variantDetails.length; i++)
                      _VariantRow(
                        variant: group.variantDetails[i],
                        isRecommended: i == 0,
                        isPlaying: activeTrackId == group.variantDetails[i].track.id,
                      ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _VariantRow extends ConsumerWidget {
  const _VariantRow({
    required this.variant,
    required this.isRecommended,
    required this.isPlaying,
  });

  final AggregatedVariant variant;
  final bool isRecommended;
  final bool isPlaying;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final services = ref.read(mobileServicesProvider);
    final cs = Theme.of(context).colorScheme;
    final track = variant.track;
    final qBadge = formatQualityBadge(variant.bestQuality);
    final bestQ = variant.bestQuality;
    final sizeStr = bestQ == null ? null : track.qualitys[bestQ]?['sizeStr']?.toString();

    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: isPlaying ? cs.secondaryContainer.withValues(alpha: 0.45) : Colors.transparent,
        border: Border(
          bottom: BorderSide(color: cs.outlineVariant.withValues(alpha: 0.3)),
        ),
      ),
      child: Row(
        children: [
          _PillBadge(
            label: getPlatformShortLabel(variant.source),
            background: isRecommended ? cs.primaryContainer : cs.surfaceContainerHigh,
            foreground: isRecommended ? cs.onPrimaryContainer : cs.onSurfaceVariant,
          ),
          if (qBadge != null) ...[
            const SizedBox(width: 5),
            _PillBadge(
              label: qBadge,
              background: cs.surfaceContainerHigh,
              foreground: cs.onSurfaceVariant,
            ),
          ],
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  track.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 12.5,
                    fontWeight: isRecommended ? FontWeight.w600 : FontWeight.w500,
                    color: cs.onSurface,
                  ),
                ),
                Text(
                  [
                    track.singer,
                    if (track.albumName.isNotEmpty) track.albumName,
                    if (track.interval != null) track.interval!,
                    if (sizeStr != null && sizeStr.isNotEmpty) sizeStr,
                  ].join(' · '),
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant),
                ),
              ],
            ),
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            tooltip: '播放此版本',
            icon: Icon(Icons.play_arrow_rounded, size: 20, color: cs.primary),
            onPressed: () => services.audioHandler.playSingleTrack(track),
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            tooltip: '下一首播放',
            icon: Icon(Icons.queue_music_rounded, size: 18, color: cs.onSurfaceVariant),
            onPressed: () {
              services.audioHandler.addToQueueNext(track);
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('已加入下一首播放')),
              );
            },
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            tooltip: '添加到歌单',
            icon: Icon(Icons.playlist_add_rounded, size: 19, color: cs.onSurfaceVariant),
            onPressed: () => AddToPlaylistSheet.open(context, track),
          ),
          IconButton(
            visualDensity: VisualDensity.compact,
            tooltip: '下载此版本',
            icon: Icon(Icons.download_rounded, size: 18, color: cs.onSurfaceVariant),
            onPressed: () => DownloadQualitySheet.showForTrack(context, ref, track),
          ),
        ],
      ),
    );
  }
}

class _PillBadge extends StatelessWidget {
  const _PillBadge({
    required this.label,
    required this.background,
    required this.foreground,
  });

  final String label;
  final Color background;
  final Color foreground;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w600,
          color: foreground,
          height: 1.2,
        ),
      ),
    );
  }
}
