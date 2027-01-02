import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/catalog/catalog_engine.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../widgets/collection_detail_page.dart';
import '../widgets/cover_art_image.dart';
import '../widgets/mobile_top_header.dart';

class SonglistsScreen extends ConsumerStatefulWidget {
  const SonglistsScreen({super.key});

  @override
  ConsumerState<SonglistsScreen> createState() => _SonglistsScreenState();
}

class _SonglistsScreenState extends ConsumerState<SonglistsScreen> {
  MusicPlatform? _loadedPlatform;
  List<SonglistSortOption> _sorts = const [];
  List<SonglistTagItem> _hotTags = const [];
  List<SonglistTagGroup> _tagGroups = const [];

  String _selectedSortId = 'hot';
  String _selectedTagId = '';
  String _selectedTagName = '';

  int _page = 1;
  int _listReqSeq = 0;
  bool _loading = false;
  bool _loadingMore = false;
  bool _hasMore = true;
  bool _loadingTags = false;
  String? _error;
  List<SonglistSummary> _items = const [];

  Future<void> _loadSorts(MusicPlatform platform) async {
    final catalog = ref.read(mobileServicesProvider).catalog;
    try {
      final sorts = await catalog.getSonglistSorts(platform.id);
      if (!mounted || _loadedPlatform != platform || sorts.isEmpty) return;
      setState(() {
        _sorts = sorts;
        if (!_sorts.any((s) => s.id == _selectedSortId)) {
          _selectedSortId = _sorts.first.id;
        }
      });
    } catch (_) {}
  }

  Future<bool> _loadTags(MusicPlatform platform, {bool forceRefresh = false}) async {
    final catalog = ref.read(mobileServicesProvider).catalog;
    if (mounted && _loadedPlatform == platform) {
      setState(() => _loadingTags = true);
    }
    try {
      final tagCatalog = await catalog.getSonglistTagCatalog(
        platform.id,
        forceRefresh: forceRefresh,
      );
      if (!mounted || _loadedPlatform != platform) return false;
      final fetchedHasTags = tagCatalog.hotTags.isNotEmpty || tagCatalog.groups.isNotEmpty;
      setState(() {
        if (fetchedHasTags) {
          _hotTags = tagCatalog.hotTags;
          _tagGroups = tagCatalog.groups;
        }
        _loadingTags = false;
      });
      return fetchedHasTags || _hotTags.isNotEmpty || _tagGroups.isNotEmpty;
    } catch (_) {
      if (mounted && _loadedPlatform == platform) {
        setState(() => _loadingTags = false);
      }
      return _hotTags.isNotEmpty || _tagGroups.isNotEmpty;
    }
  }

  Future<void> _handleTagButtonTap(MusicPlatform platform) async {
    if (_hotTags.isNotEmpty || _tagGroups.isNotEmpty) {
      _openTagPicker(platform);
      return;
    }
    if (_loadingTags) return;
    final ok = await _loadTags(platform, forceRefresh: true);
    if (!mounted || _loadedPlatform != platform) return;
    if (ok) {
      _openTagPicker(platform);
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('标签加载失败，请稍后重试'),
          duration: Duration(seconds: 2),
        ),
      );
    }
  }

  Future<void> _loadInitial(MusicPlatform platform, {bool force = false}) async {
    final samePlatform = _loadedPlatform == platform;
    if (!force && samePlatform && (_items.isNotEmpty || _loading)) {
      if (_hotTags.isEmpty && _tagGroups.isEmpty && !_loadingTags) {
        unawaited(_loadTags(platform));
      }
      return;
    }
    _loadedPlatform = platform;
    _selectedTagId = '';
    _selectedTagName = '';
    _page = 1;
    final seq = ++_listReqSeq;
    final catalog = ref.read(mobileServicesProvider).catalog;
    final initialSortId = CatalogEngine.defaultSortIdSync(platform.id);
    final snapSorts = catalog.peekSonglistSorts(platform.id);
    final snapTags = catalog.peekSonglistTagCatalog(platform.id);
    final nextSorts = (snapSorts != null && snapSorts.isNotEmpty)
        ? snapSorts
        : (!samePlatform ? const <SonglistSortOption>[] : _sorts);
    final effectiveSortId = (nextSorts.isNotEmpty &&
            !nextSorts.any((s) => s.id == initialSortId))
        ? nextSorts.first.id
        : initialSortId;
    _selectedSortId = effectiveSortId;

    final snapItems =
        force ? null : catalog.peekSonglists(platform.id, sortId: effectiveSortId);
    final hasSnapshot = snapItems != null && snapItems.isNotEmpty;

    setState(() {
      _loading = !hasSnapshot;
      _loadingMore = false;
      _hasMore = true;
      _error = null;
      _sorts = nextSorts;
      if (snapTags != null && (snapTags.hotTags.isNotEmpty || snapTags.groups.isNotEmpty)) {
        _hotTags = snapTags.hotTags;
        _tagGroups = snapTags.groups;
      } else if (!samePlatform) {
        _hotTags = const [];
        _tagGroups = const [];
      }
      if (!samePlatform || hasSnapshot) {
        _items = snapItems ?? const [];
      }
    });

    // Decouple sorts, tag catalog, and songlist grid so a slow/failed songlist request
    // (e.g. Kugou recommend endpoint hiccup) never blocks or drops loaded tags.
    unawaited(_loadSorts(platform));
    unawaited(_loadTags(platform, forceRefresh: force));

    try {
      final items = await catalog.getSonglists(
        source: platform.id,
        sortId: effectiveSortId,
        tagId: '',
        page: 1,
        limit: 24,
        forceRefresh: force,
      );
      if (!mounted || _loadedPlatform != platform || seq != _listReqSeq) return;
      setState(() {
        _items = items;
        _hasMore = items.isNotEmpty;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || _loadedPlatform != platform || seq != _listReqSeq) return;
      final msg = FriendlyError.report(
        e,
        scope: 'songlists',
        db: ref.read(mobileServicesProvider).db,
        fallback: '歌单加载失败，请稍后重试',
      );
      setState(() {
        _error = msg;
        _loading = false;
      });
    }
  }

  Future<void> _reloadList(
    MusicPlatform platform, {
    required String sortId,
    required String tagId,
    required String tagName,
  }) async {
    final seq = ++_listReqSeq;
    setState(() {
      _selectedSortId = sortId;
      _selectedTagId = tagId;
      _selectedTagName = tagName;
      _page = 1;
      _loading = true;
      _loadingMore = false;
      _hasMore = true;
      _error = null;
    });
    try {
      final list = await ref.read(mobileServicesProvider).catalog.getSonglists(
            source: platform.id,
            sortId: sortId,
            tagId: tagId,
            page: 1,
            limit: 24,
          );
      if (!mounted || _loadedPlatform != platform || seq != _listReqSeq) return;
      setState(() {
        _items = list;
        _hasMore = list.isNotEmpty;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || _loadedPlatform != platform || seq != _listReqSeq) return;
      final msg = FriendlyError.report(
        e,
        scope: 'songlists',
        db: ref.read(mobileServicesProvider).db,
        fallback: '歌单加载失败，请稍后重试',
      );
      setState(() {
        _error = msg;
        _loading = false;
      });
    }
  }

  Future<void> _loadMore(MusicPlatform platform) async {
    if (_loadingMore || !_hasMore) return;
    final seq = _listReqSeq;
    final sortId = _selectedSortId;
    final tagId = _selectedTagId;
    final nextPage = _page + 1;
    setState(() => _loadingMore = true);
    try {
      final more = await ref.read(mobileServicesProvider).catalog.getSonglists(
            source: platform.id,
            sortId: sortId,
            tagId: tagId,
            page: nextPage,
            limit: 24,
          );
      if (!mounted || _loadedPlatform != platform || seq != _listReqSeq) return;
      final existingIds = _items.map((e) => e.id).toSet();
      final fresh = more.where((e) => existingIds.add(e.id)).toList();
      setState(() {
        if (fresh.isNotEmpty) {
          _page = nextPage;
          _items = [..._items, ...fresh];
        }
        _hasMore = more.isNotEmpty && fresh.isNotEmpty;
        _loadingMore = false;
      });
    } catch (_) {
      if (mounted && seq == _listReqSeq) setState(() => _loadingMore = false);
    }
  }

  void _openTagPicker(MusicPlatform platform) {
    final allGroups = <SonglistTagGroup>[
      if (_hotTags.isNotEmpty) SonglistTagGroup(name: '热门标签', list: _hotTags),
      ..._tagGroups,
    ];

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) {
        final tokens = ctx.skinTokens;
        return FractionallySizedBox(
          heightFactor: 0.72,
          child: SafeArea(
            top: false,
            child: Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 10, 10),
                  child: Row(
                    children: [
                      Text('全部标签', style: JournalTheme.displaySerif(fontSize: 18, color: tokens.ink)),
                      const Spacer(),
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(
                          backgroundColor:
                              _selectedTagId.isEmpty ? tokens.wash : Colors.transparent,
                          foregroundColor:
                              _selectedTagId.isEmpty ? tokens.accent : tokens.ink,
                          side: BorderSide(
                            color: _selectedTagId.isEmpty
                                ? tokens.accent
                                : tokens.line,
                          ),
                          visualDensity: VisualDensity.compact,
                        ),
                        onPressed: () {
                          Navigator.pop(ctx);
                          if (_selectedTagId.isNotEmpty) {
                            _reloadList(
                              platform,
                              sortId: _selectedSortId,
                              tagId: '',
                              tagName: '',
                            );
                          }
                        },
                        child: const Text('全部歌单'),
                      ),
                    ],
                  ),
                ),
                const Divider(),
                Expanded(
                  child: allGroups.isEmpty
                      ? Center(
                          child: Text(
                            '当前平台暂无分类标签',
                            style: TextStyle(color: tokens.muted),
                          ),
                        )
                      : ClipRect(
                          child: Material(
                            type: MaterialType.transparency,
                            child: ListView.builder(
                              padding: const EdgeInsets.fromLTRB(16, 10, 16, 24),
                              itemCount: allGroups.length,
                              itemBuilder: (_, gIdx) {
                                final group = allGroups[gIdx];
                                return Padding(
                                  padding: const EdgeInsets.only(bottom: 18),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        group.name,
                                        style: TextStyle(
                                          fontSize: 13.5,
                                          fontWeight: FontWeight.w700,
                                          color: tokens.ink,
                                        ),
                                      ),
                                      const SizedBox(height: 10),
                                      Wrap(
                                        spacing: 8,
                                        runSpacing: 8,
                                        children: group.list.map((tag) {
                                          final selected = tag.id == _selectedTagId;
                                          return ChoiceChip(
                                            label: Text(tag.name),
                                            selected: selected,
                                            onSelected: (_) {
                                              Navigator.pop(ctx);
                                              _reloadList(
                                                platform,
                                                sortId: _selectedSortId,
                                                tagId: selected ? '' : tag.id,
                                                tagName: selected ? '' : tag.name,
                                              );
                                            },
                                          );
                                        }).toList(),
                                      ),
                                    ],
                                  ),
                                );
                              },
                            ),
                          ),
                        ),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final platform = ref.watch(selectedPlatformProvider);
    if (_loadedPlatform != platform) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _loadInitial(platform);
      });
    }

    final hasTags = _hotTags.isNotEmpty || _tagGroups.isNotEmpty;

    return Scaffold(
      appBar: const MobileTopHeader(title: '歌单广场'),
      body: Column(
        children: [
          // M3 FilterChip sort bar + tonal Tag filter button
          SizedBox(
            height: 50,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(
                children: [
                  Expanded(
                    child: ListView.separated(
                      scrollDirection: Axis.horizontal,
                      itemCount: _sorts.length,
                      separatorBuilder: (_, _) => const SizedBox(width: 6),
                      itemBuilder: (_, idx) {
                        final sort = _sorts[idx];
                        final selected = sort.id == _selectedSortId;
                        final cs = Theme.of(context).colorScheme;
                        return Center(
                          child: ChoiceChip(
                            label: Text(sort.name),
                            selected: selected,
                            showCheckmark: false,
                            side: BorderSide.none,
                            backgroundColor: cs.surfaceContainerLow,
                            selectedColor: cs.secondaryContainer,
                            labelStyle: TextStyle(
                              fontSize: 13,
                              fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                              color: selected ? cs.onSecondaryContainer : cs.onSurfaceVariant,
                            ),
                            onSelected: (_) {
                              if (sort.id != _selectedSortId) {
                                _reloadList(
                                  platform,
                                  sortId: sort.id,
                                  tagId: _selectedTagId,
                                  tagName: _selectedTagName,
                                );
                              }
                            },
                          ),
                        );
                      },
                    ),
                  ),
                  const SizedBox(width: 8),
                  Builder(
                    builder: (ctx) {
                      final cs = Theme.of(ctx).colorScheme;
                      final active = _selectedTagId.isNotEmpty;
                      final waitingTags = !hasTags && _loadingTags;
                      return FilledButton.tonalIcon(
                        style: FilledButton.styleFrom(
                          backgroundColor: active ? cs.primaryContainer : cs.surfaceContainerHigh,
                          foregroundColor: active ? cs.onPrimaryContainer : cs.onSurface,
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                          minimumSize: const Size(0, 34),
                        ),
                        onPressed: () => _handleTagButtonTap(platform),
                        icon: waitingTags
                            ? SizedBox(
                                width: 13,
                                height: 13,
                                child: CircularProgressIndicator(
                                  strokeWidth: 1.8,
                                  color: cs.onSurfaceVariant,
                                ),
                              )
                            : const Icon(Icons.tune_rounded, size: 15),
                        label: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 80),
                          child: Text(
                            active ? _selectedTagName : '标签',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600),
                          ),
                        ),
                      );
                    },
                  ),
                ],
              ),
            ),
          ),

          Expanded(
            child: RefreshIndicator(
              color: context.skinTokens.accent,
              onRefresh: () => _loadInitial(platform, force: true),
              child: _loading && _items.isEmpty
                  ? Center(child: CircularProgressIndicator(color: context.skinTokens.accent))
                  : _error != null && _items.isEmpty
                      ? Center(
                          child: Padding(
                            padding: const EdgeInsets.all(24),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(_error!, textAlign: TextAlign.center),
                                const SizedBox(height: 12),
                                FilledButton(
                                  onPressed: () => _loadInitial(platform, force: true),
                                  child: const Text('重试'),
                                ),
                              ],
                            ),
                          ),
                        )
                      : CustomScrollView(
                          slivers: [
                            SliverPadding(
                              padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                              sliver: SliverGrid(
                                gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
                                  crossAxisCount: 3,
                                  mainAxisSpacing: 14,
                                  crossAxisSpacing: 11,
                                  childAspectRatio: 0.72,
                                ),
                                delegate: SliverChildBuilderDelegate(
                                  (ctx, idx) {
                                    final item = _items[idx];
                                    return InkWell(
                                      onTapDown: (_) {
                                        final cat = ref.read(mobileServicesProvider).catalog;
                                        if (cat.peekSonglistDetail(item.source, item.id) == null) {
                                          unawaited(
                                            cat
                                                .getSonglistDetail(source: item.source, id: item.id)
                                                .then((_) {})
                                                .catchError((_) {}),
                                          );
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
                                            initialTracks: ref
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
                                                  iconSize: 26,
                                                ),
                                                if (item.playCount != null &&
                                                    item.playCount!.isNotEmpty)
                                                  Positioned(
                                                    top: 6,
                                                    right: 6,
                                                    child: Container(
                                                      padding: const EdgeInsets.symmetric(
                                                        horizontal: 6,
                                                        vertical: 2,
                                                      ),
                                                      decoration: BoxDecoration(
                                                        color: Colors.black.withValues(alpha: 0.48),
                                                        borderRadius: BorderRadius.circular(10),
                                                      ),
                                                      child: Row(
                                                        mainAxisSize: MainAxisSize.min,
                                                        children: [
                                                          const Icon(
                                                            Icons.play_arrow_rounded,
                                                            size: 11,
                                                            color: Colors.white,
                                                          ),
                                                          const SizedBox(width: 2),
                                                          Text(
                                                            item.playCount!,
                                                            style: const TextStyle(
                                                              fontSize: 10,
                                                              color: Colors.white,
                                                              fontWeight: FontWeight.w500,
                                                            ),
                                                          ),
                                                        ],
                                                      ),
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
                                              fontWeight: FontWeight.w500,
                                              color: context.skinTokens.ink,
                                            ),
                                          ),
                                        ],
                                      ),
                                    );
                                  },
                                  childCount: _items.length,
                                ),
                              ),
                            ),
                            if (_items.isNotEmpty && _hasMore)
                              SliverToBoxAdapter(
                                child: Padding(
                                  padding: const EdgeInsets.only(bottom: 28),
                                  child: Center(
                                    child: _loadingMore
                                        ? SizedBox(
                                            width: 22,
                                            height: 22,
                                            child: CircularProgressIndicator(
                                              strokeWidth: 2,
                                              color: context.skinTokens.accent,
                                            ),
                                          )
                                        : OutlinedButton(
                                            onPressed: () => _loadMore(platform),
                                            child: const Text('加载更多歌单'),
                                          ),
                                  ),
                                ),
                              ),
                          ],
                        ),
            ),
          ),
        ],
      ),
    );
  }
}
