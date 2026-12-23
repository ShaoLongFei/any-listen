import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
import '../../theme/journal_theme.dart';
import '../widgets/track_tile.dart';

class SearchScreen extends ConsumerStatefulWidget {
  const SearchScreen({super.key});

  @override
  ConsumerState<SearchScreen> createState() => _SearchScreenState();
}

class _SearchScreenState extends ConsumerState<SearchScreen> {
  final TextEditingController _controller = TextEditingController();
  late MusicPlatform _platform;
  bool _searching = false;
  String? _error;
  List<MusicTrack> _results = const [];
  List<String> _hotWords = const [];
  List<String> _tips = const [];

  @override
  void initState() {
    super.initState();
    _platform = ref.read(selectedPlatformProvider);
    _loadHotSearch();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _loadHotSearch() async {
    try {
      final hot = await ref.read(mobileServicesProvider).catalog.hotSearch(_platform.id);
      if (mounted) setState(() => _hotWords = hot.take(12).toList());
    } catch (_) {}
  }

  Future<void> _loadTips(String value) async {
    if (value.trim().isEmpty) {
      setState(() => _tips = const []);
      return;
    }
    try {
      final tips = await ref.read(mobileServicesProvider).catalog.tipSearch(_platform.id, value);
      if (mounted && _controller.text == value) {
        setState(() => _tips = tips.take(8).toList());
      }
    } catch (_) {}
  }

  Future<void> _executeSearch(String query) async {
    final q = query.trim();
    if (q.isEmpty) return;
    FocusScope.of(context).unfocus();
    _controller.text = q;
    final services = ref.read(mobileServicesProvider);
    services.db.addSearchHistory(q);

    setState(() {
      _searching = true;
      _error = null;
      _tips = const [];
    });
    try {
      final tracks = await services.catalog.searchMusic(source: _platform.id, query: q);
      if (!mounted) return;
      setState(() {
        _results = tracks;
        _searching = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
        _searching = false;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    final snap = ref.watch(playerSnapshotProvider).asData?.value;
    final history = services.db.getSearchHistory(limit: 12);

    return Scaffold(
      appBar: AppBar(
        titleSpacing: 0,
        title: Padding(
          padding: const EdgeInsets.only(right: 12),
          child: SizedBox(
            height: 40,
            child: TextField(
              controller: _controller,
              autofocus: true,
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(
                hintText: '搜索歌曲、歌手或专辑',
                contentPadding: const EdgeInsets.symmetric(horizontal: 14),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(20),
                  borderSide: const BorderSide(color: JournalColors.line),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(20),
                  borderSide: const BorderSide(color: JournalColors.line),
                ),
                focusedBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(20),
                  borderSide: const BorderSide(color: JournalColors.accent, width: 1.4),
                ),
                prefixIcon: const Icon(Icons.search_rounded, size: 19),
                suffixIcon: _controller.text.isNotEmpty
                    ? IconButton(
                        icon: const Icon(Icons.clear, size: 18),
                        onPressed: () {
                          _controller.clear();
                          setState(() {
                            _results = const [];
                            _tips = const [];
                          });
                        },
                      )
                    : null,
              ),
              onChanged: (v) {
                setState(() {});
                _loadTips(v);
              },
              onSubmitted: _executeSearch,
            ),
          ),
        ),
        bottom: PreferredSize(
          preferredSize: const Size.fromHeight(44),
          child: SizedBox(
            height: 44,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
              children: MusicPlatform.values.map((p) {
                return Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: ChoiceChip(
                    label: Text(p.label),
                    selected: p == _platform,
                    onSelected: (_) {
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
      body: _tips.isNotEmpty && _results.isEmpty
          ? ListView.separated(
              itemCount: _tips.length,
              separatorBuilder: (_, _) => const Divider(),
              itemBuilder: (ctx, i) => ListTile(
                leading: const Icon(Icons.search, size: 18, color: JournalColors.subtle),
                title: Text(_tips[i]),
                onTap: () => _executeSearch(_tips[i]),
              ),
            )
          : _searching
              ? const Center(child: CircularProgressIndicator(color: JournalColors.accent))
              : _error != null
                  ? Center(child: Text('搜索失败：$_error'))
                  : _results.isNotEmpty
                      ? ListView.builder(
                          itemCount: _results.length,
                          itemBuilder: (ctx, idx) {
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
                                        label: Text(w),
                                        onPressed: () => _executeSearch(w),
                                      ),
                                    )
                                    .toList(),
                              ),
                            ],
                          ],
                        ),
    );
  }
}
