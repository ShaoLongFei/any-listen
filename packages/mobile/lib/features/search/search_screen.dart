import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../core/player/track_resolver.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../widgets/track_tile.dart';

class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({super.key});

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  final TextEditingController _controller = TextEditingController();
  Timer? _tipDebounce;
  late MusicPlatform _platform;
  late final TrackResolver _resolver;

  int _searchSeq = 0;
  int _page = 1;
  bool _hasSearched = false;
  bool _searching = false;
  bool _loadingMore = false;
  bool _hasMore = false;
  String? _error;
  List<MusicTrack> _results = const [];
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

  Future<void> _loadMore() async {
    if (_loadingMore || !_hasMore) return;
    final q = _controller.text.trim();
    if (q.isEmpty) return;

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

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    final snap = ref.watch(playerSnapshotProvider).asData?.value;
    final history = services.db.getSearchHistory(limit: 12);
    final cs = Theme.of(context).colorScheme;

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
              children: MusicPlatform.values.map((p) {
                final selected = p == _platform;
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
                      if (_platform == p) return;
                      setState(() => _platform = p);
                      _loadHotSearch();
                      if (_controller.text.trim().isNotEmpty) {
                        _executeSearch(_controller.text);
                      }
                    },
                  ),
                );
              }).toList(),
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
                  : _hasSearched && _results.isEmpty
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
                      : _results.isNotEmpty
                          ? ListView.builder(
                              padding: const EdgeInsets.only(top: 4, bottom: 20),
                              itemCount: _results.length + (_hasMore ? 1 : 0),
                              itemBuilder: (ctx, idx) {
                                if (idx == _results.length) {
                                  return Padding(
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
                                              child: const Text('加载更多结果'),
                                            ),
                                    ),
                                  );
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
}
