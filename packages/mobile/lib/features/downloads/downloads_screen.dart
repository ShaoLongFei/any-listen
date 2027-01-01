import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_models.dart';
import '../../core/download/download_service.dart';
import '../../core/models/music_models.dart';
import '../../core/net/network_probe.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../player_sheet/play_detail_sheet.dart';
import '../widgets/cover_art_image.dart';
import 'download_quality_sheet.dart';
import 'downloaded_collection_detail_page.dart';

/// Formats download storage bytes consistently with the app's settings view.
String formatDownloadBytes(int bytes) {
  if (bytes <= 0) return '0 B';
  if (bytes >= 1024 * 1024 * 1024) {
    return '${(bytes / (1024 * 1024 * 1024)).toStringAsFixed(2)} GB';
  }
  if (bytes >= 1024 * 1024) {
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }
  if (bytes >= 1024) {
    return '${(bytes / 1024).toStringAsFixed(1)} KB';
  }
  return '$bytes B';
}

/// Resolves the local downloaded cover file path for a collection, or `null`.
String? localCollectionCoverPath(
  MobileAppServices services,
  DownloadCollectionRecord? collection,
) {
  final key = collection?.coverFileKey;
  if (key == null || key.isEmpty) return null;
  try {
    return services.downloadStore.coverFileFor(key).path;
  } catch (_) {
    return null;
  }
}

/// Resolves both network URL and local file path for a collection cover,
/// falling back to the first track with a cover when the collection itself has
/// none (common on user playlists).
({String? url, String? localPath}) resolveCollectionCover(
  MobileAppServices services,
  DownloadCollectionRecord collection,
) {
  final directLocal = localCollectionCoverPath(services, collection);
  final directUrl =
      (collection.coverUrl?.trim().isNotEmpty ?? false) ? collection.coverUrl : null;
  if (directLocal != null || directUrl != null) {
    return (url: directUrl, localPath: directLocal);
  }
  final tracks = services.downloadStore.getCollectionTracks(collection.collectionId);
  for (final ct in tracks) {
    final dt = ct.downloadedTrack;
    final trackLocal = localDownloadCoverPath(services, dt);
    final trackUrl = (dt?.coverUrl?.trim().isNotEmpty ?? false)
        ? dt!.coverUrl
        : ct.toMusicTrack().picUrl;
    if (trackLocal != null || (trackUrl != null && trackUrl.trim().isNotEmpty)) {
      return (url: trackUrl, localPath: trackLocal);
    }
  }
  return (url: null, localPath: null);
}

/// Returns the localized badge label for a downloaded collection's sync mode.
String collectionSyncBadgeLabel(DownloadCollectionRecord collection) {
  if (collection.autoSync) return '自动同步';
  if (collection.kind == DownloadCollectionKind.chart) return '榜单快照';
  return '在线快照';
}

/// Small M3 tonal badge shared across download screens.
class DownloadStatusBadge extends StatelessWidget {
  const DownloadStatusBadge({
    super.key,
    required this.label,
    required this.backgroundColor,
    required this.foregroundColor,
    this.icon,
  });

  final String label;
  final Color backgroundColor;
  final Color foregroundColor;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
      decoration: BoxDecoration(
        color: backgroundColor,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 12, color: foregroundColor),
            const SizedBox(width: 3),
          ],
          Text(
            label,
            style: TextStyle(
              fontSize: 10.5,
              fontWeight: FontWeight.w700,
              color: foregroundColor,
              height: 1.2,
            ),
          ),
        ],
      ),
    );
  }
}

/// "我的下载" 3-tab screen:
/// - `单曲 (N)`: strictly `isSingle == true` downloaded tracks with search,
///   tap-to-open play detail, inline play/pause button, and top-right multi-select delete
/// - `歌单 (M)`: downloaded playlists/charts with offline covers, sync badges,
///   quick play, and top-right multi-select delete
/// - `下载中 (K)`: active/queued/paused/failed task queue with covers & batch controls
class DownloadsScreen extends ConsumerStatefulWidget {
  const DownloadsScreen({
    super.key,
    this.initialTabIndex = 0,
  });

  final int initialTabIndex;

  @override
  ConsumerState<DownloadsScreen> createState() => _DownloadsScreenState();
}

class _DownloadsScreenState extends ConsumerState<DownloadsScreen>
    with SingleTickerProviderStateMixin {
  late final TabController _tabController;
  final TextEditingController _searchController = TextEditingController();
  String _query = '';
  bool _selectionMode = false;
  final Set<String> _selectedIds = <String>{};
  bool _deleting = false;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(
      length: 3,
      vsync: this,
      initialIndex: widget.initialTabIndex.clamp(0, 2),
    );
    _tabController.addListener(_onTabChanged);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        ref.read(mobileServicesProvider).downloadService.backfillMissingCovers(),
      );
    });
  }

  void _onTabChanged() {
    if (!mounted) return;
    if (_selectionMode) {
      setState(() {
        _selectionMode = false;
        _selectedIds.clear();
      });
    } else {
      setState(() {});
    }
  }

  @override
  void dispose() {
    _tabController.removeListener(_onTabChanged);
    _tabController.dispose();
    _searchController.dispose();
    super.dispose();
  }

  void _enterSelectionMode([String? initialId]) {
    setState(() {
      _selectionMode = true;
      _selectedIds.clear();
      if (initialId != null) {
        _selectedIds.add(initialId);
      }
    });
  }

  void _exitSelectionMode() {
    setState(() {
      _selectionMode = false;
      _selectedIds.clear();
    });
  }

  void _toggleSelection(String id) {
    setState(() {
      if (_selectedIds.contains(id)) {
        _selectedIds.remove(id);
      } else {
        _selectedIds.add(id);
      }
    });
  }

  List<DownloadedTrackRecord> _filterSingles(List<DownloadedTrackRecord> singles) {
    final normalizedQuery = _query.trim().toLowerCase();
    if (normalizedQuery.isEmpty) return singles;
    return singles.where((rec) {
      return rec.name.toLowerCase().contains(normalizedQuery) ||
          rec.singer.toLowerCase().contains(normalizedQuery) ||
          (rec.albumName?.toLowerCase().contains(normalizedQuery) ?? false);
    }).toList();
  }

  Future<void> _confirmDeleteSelectedSingles(
    List<DownloadedTrackRecord> singles,
  ) async {
    final validKeys = singles
        .map((r) => r.trackKey)
        .where(_selectedIds.contains)
        .toList();
    if (validKeys.isEmpty || _deleting) return;

    final services = ref.read(mobileServicesProvider);
    final singleName = validKeys.length == 1
        ? singles.firstWhere((r) => r.trackKey == validKeys.first).name
        : null;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('删除已下载单曲'),
        content: Text(
          singleName != null
              ? '确定从单曲下载中移除「$singleName」？若未被其他已下载歌单引用，将同时清理本地文件。'
              : '确定从单曲下载中移除选中的 ${validKeys.length} 首歌曲？未被其他已下载歌单引用的本地文件将一并清理。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: Theme.of(ctx).colorScheme.error,
              foregroundColor: Theme.of(ctx).colorScheme.onError,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _deleting = true);
    try {
      final freed = await services.downloadService.removeSingleTracks(validKeys);
      if (!mounted) return;
      _exitSelectionMode();
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(
              freed > 0
                  ? '已删除 ${validKeys.length} 首单曲，并清理本地文件'
                  : '已从单曲列表移除 ${validKeys.length} 首歌曲',
            ),
          ),
        );
    } finally {
      if (mounted) setState(() => _deleting = false);
    }
  }

  Future<void> _confirmDeleteSelectedCollections(
    List<DownloadCollectionRecord> collections,
  ) async {
    final targetCols = collections
        .where((c) => _selectedIds.contains(c.collectionId))
        .toList();
    if (targetCols.isEmpty || _deleting) return;

    final services = ref.read(mobileServicesProvider);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(
          targetCols.length == 1 && targetCols.first.autoSync
              ? '关闭离线同步并删除'
              : '删除已下载歌单',
        ),
        content: Text(
          targetCols.length == 1
              ? (targetCols.first.autoSync
                  ? '确定关闭「${targetCols.first.name}」的离线同步并移除离线记录？仅清理未被其他歌单或单曲引用的本地文件。'
                  : '确定删除离线歌单「${targetCols.first.name}」？仅清理未被其他歌单或单曲引用的本地文件。')
              : '确定删除选中的 ${targetCols.length} 个已下载歌单？仅清理未被其他歌单或单曲引用的本地文件。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: Theme.of(ctx).colorScheme.error,
              foregroundColor: Theme.of(ctx).colorScheme.onError,
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('删除'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _deleting = true);
    try {
      var totalFreed = 0;
      for (final col in targetCols) {
        totalFreed += await services.downloadService.removeCollection(
          col.collectionId,
        );
      }
      if (!mounted) return;
      _exitSelectionMode();
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(
          SnackBar(
            content: Text(
              totalFreed > 0
                  ? '已删除 ${targetCols.length} 个歌单，释放 $totalFreed 个无引用文件'
                  : '已删除 ${targetCols.length} 个歌单',
            ),
          ),
        );
    } finally {
      if (mounted) setState(() => _deleting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    final overview = ref.watch(downloadOverviewProvider).asData?.value ??
        services.downloadService.snapshot;
    final singles = overview.singles.where((r) => r.isSingle).toList();
    final filteredSingles = _filterSingles(singles);
    final collections = overview.collections;
    final tasks = overview.tasks;
    final cs = Theme.of(context).colorScheme;
    final activeTab = _tabController.index;

    final canSelectCurrentTab =
        (activeTab == 0 && singles.isNotEmpty) ||
        (activeTab == 1 && collections.isNotEmpty);

    // Prune stale IDs if items were removed externally
    final currentVisibleIds = activeTab == 0
        ? filteredSingles.map((r) => r.trackKey).toSet()
        : activeTab == 1
            ? collections.map((c) => c.collectionId).toSet()
            : const <String>{};
    final validUniverseIds = activeTab == 0
        ? singles.map((r) => r.trackKey).toSet()
        : activeTab == 1
            ? collections.map((c) => c.collectionId).toSet()
            : const <String>{};
    final activeSelectedIds = _selectedIds.intersection(validUniverseIds);
    final allVisibleSelected = currentVisibleIds.isNotEmpty &&
        currentVisibleIds.every(activeSelectedIds.contains);

    int selectedTotalBytes = 0;
    if (activeTab == 0) {
      for (final r in singles) {
        if (activeSelectedIds.contains(r.trackKey)) {
          selectedTotalBytes += r.audioSizeBytes;
        }
      }
    } else if (activeTab == 1) {
      for (final c in collections) {
        if (activeSelectedIds.contains(c.collectionId)) {
          selectedTotalBytes += c.totalSizeBytes;
        }
      }
    }

    return PopScope(
      canPop: !_selectionMode,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _selectionMode) {
          _exitSelectionMode();
        }
      },
      child: SkinBackgroundShell(
        child: Scaffold(
          backgroundColor: Colors.transparent,
          appBar: AppBar(
            leading: _selectionMode
                ? IconButton(
                    tooltip: '退出多选',
                    icon: const Icon(Icons.close_rounded),
                    onPressed: _exitSelectionMode,
                  )
                : null,
            title: Text(
              _selectionMode
                  ? '已选 ${activeSelectedIds.length} 项'
                  : '我的下载',
            ),
            actions: _selectionMode
                ? [
                    TextButton(
                      onPressed: currentVisibleIds.isEmpty
                          ? null
                          : () {
                              setState(() {
                                if (allVisibleSelected) {
                                  _selectedIds.removeAll(currentVisibleIds);
                                } else {
                                  _selectedIds.addAll(currentVisibleIds);
                                }
                              });
                            },
                      child: Text(allVisibleSelected ? '取消全选' : '全选'),
                    ),
                    const SizedBox(width: 6),
                  ]
                : [
                    Padding(
                      padding: EdgeInsets.only(
                        right: canSelectCurrentTab ? 4 : 16,
                      ),
                      child: Center(
                        child: Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 10,
                            vertical: 4,
                          ),
                          decoration: BoxDecoration(
                            color: cs.secondaryContainer.withValues(alpha: 0.72),
                            borderRadius: BorderRadius.circular(10),
                          ),
                          child: Text(
                            formatDownloadBytes(overview.totalBytes),
                            style: JournalTheme.monoMeta(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w600,
                              color: cs.onSecondaryContainer,
                            ),
                          ),
                        ),
                      ),
                    ),
                    if (canSelectCurrentTab)
                      IconButton(
                        tooltip: '多选删除',
                        icon: const Icon(Icons.checklist_rounded),
                        onPressed: () => _enterSelectionMode(),
                      ),
                  ],
            bottom: TabBar(
              controller: _tabController,
              tabs: [
                Tab(text: '单曲 (${singles.length})'),
                Tab(text: '歌单 (${collections.length})'),
                Tab(
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Flexible(
                        child: Text(
                          '下载中 (${tasks.length})',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      if (overview.activeTaskCount > 0) ...[
                        const SizedBox(width: 5),
                        Container(
                          width: 7,
                          height: 7,
                          decoration: BoxDecoration(
                            color: cs.primary,
                            shape: BoxShape.circle,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
            ),
          ),
          body: TabBarView(
            controller: _tabController,
            children: [
              _SinglesTab(
                singles: singles,
                filtered: filteredSingles,
                query: _query,
                searchController: _searchController,
                onQueryChanged: (val) => setState(() => _query = val),
                selectionMode: _selectionMode && activeTab == 0,
                selectedKeys: activeSelectedIds,
                onToggleSelect: _toggleSelection,
                onEnterSelection: _enterSelectionMode,
              ),
              _CollectionsTab(
                collections: collections,
                selectionMode: _selectionMode && activeTab == 1,
                selectedIds: activeSelectedIds,
                onToggleSelect: _toggleSelection,
                onEnterSelection: _enterSelectionMode,
              ),
              _QueueTab(tasks: tasks),
            ],
          ),
          bottomNavigationBar: _selectionMode && (activeTab == 0 || activeTab == 1)
              ? _SelectionDeleteBar(
                  selectedCount: activeSelectedIds.length,
                  selectedBytes: selectedTotalBytes,
                  deleting: _deleting,
                  actionLabel: activeSelectedIds.isEmpty
                      ? '删除'
                      : '删除 (${activeSelectedIds.length})',
                  onDelete: activeTab == 0
                      ? () => _confirmDeleteSelectedSingles(singles)
                      : () => _confirmDeleteSelectedCollections(collections),
                )
              : null,
        ),
      ),
    );
  }
}

class _SelectionDeleteBar extends StatelessWidget {
  const _SelectionDeleteBar({
    required this.selectedCount,
    required this.selectedBytes,
    required this.deleting,
    required this.actionLabel,
    required this.onDelete,
  });

  final int selectedCount;
  final int selectedBytes;
  final bool deleting;
  final String actionLabel;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Material(
      color: cs.surfaceContainerHigh,
      elevation: 4,
      child: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      selectedCount > 0 ? '已选择 $selectedCount 项' : '请选择要删除的项目',
                      style: TextStyle(
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                        color: cs.onSurface,
                      ),
                    ),
                    if (selectedCount > 0 && selectedBytes > 0)
                      Text(
                        '共 ${formatDownloadBytes(selectedBytes)}',
                        style: JournalTheme.monoMeta(
                          fontSize: 11.5,
                          color: cs.onSurfaceVariant,
                        ),
                      ),
                  ],
                ),
              ),
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  backgroundColor: cs.error,
                  foregroundColor: cs.onError,
                ),
                onPressed: selectedCount > 0 && !deleting ? onDelete : null,
                icon: const Icon(Icons.delete_outline_rounded, size: 18),
                label: Text(actionLabel),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SinglesTab extends ConsumerWidget {
  const _SinglesTab({
    required this.singles,
    required this.filtered,
    required this.query,
    required this.searchController,
    required this.onQueryChanged,
    required this.selectionMode,
    required this.selectedKeys,
    required this.onToggleSelect,
    required this.onEnterSelection,
  });

  final List<DownloadedTrackRecord> singles;
  final List<DownloadedTrackRecord> filtered;
  final String query;
  final TextEditingController searchController;
  final ValueChanged<String> onQueryChanged;
  final bool selectionMode;
  final Set<String> selectedKeys;
  final ValueChanged<String> onToggleSelect;
  final ValueChanged<String> onEnterSelection;

  void _openDetailAndPlay(
    BuildContext context,
    MobileAppServices services,
    List<MusicTrack> queue,
    int index,
    bool isActive,
    bool isPlaying,
  ) {
    if (isActive) {
      if (!isPlaying) {
        unawaited(services.audioHandler.play());
      }
    } else {
      unawaited(services.audioHandler.playTracks(queue, startIndex: index));
    }
    PlayDetailSheet.open(context);
  }

  void _toggleInlinePlay(
    MobileAppServices services,
    List<MusicTrack> queue,
    int index,
    bool isActive,
    bool isPlaying,
  ) {
    if (isActive) {
      if (isPlaying) {
        unawaited(services.audioHandler.pause());
      } else {
        unawaited(services.audioHandler.play());
      }
    } else {
      unawaited(services.audioHandler.playTracks(queue, startIndex: index));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final services = ref.read(mobileServicesProvider);
    final playerSnap = ref.watch(playerStateProvider).asData?.value;
    final activeTrackId = playerSnap?.currentTrack?.id;
    final isPlaying = playerSnap?.isPlaying ?? false;
    final cs = Theme.of(context).colorScheme;

    if (singles.isEmpty) {
      return const _EmptyDownloadsState(
        icon: Icons.music_note_rounded,
        title: '暂无已下载单曲',
        subtitle: '在歌曲菜单点击「下载」即可离线畅听',
      );
    }

    final filteredTracks = filtered.map((r) => r.toMusicTrack()).toList();

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Row(
            children: [
              Expanded(
                child: TextField(
                  controller: searchController,
                  onChanged: onQueryChanged,
                  decoration: InputDecoration(
                    hintText: '搜索已下载单曲...',
                    isDense: true,
                    prefixIcon: const Icon(Icons.search_rounded, size: 20),
                    suffixIcon: query.isNotEmpty
                        ? IconButton(
                            tooltip: '清空搜索',
                            icon: const Icon(Icons.close_rounded, size: 18),
                            onPressed: () {
                              searchController.clear();
                              onQueryChanged('');
                            },
                          )
                        : null,
                    filled: true,
                    fillColor: cs.surfaceContainerLow,
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(14),
                      borderSide: BorderSide.none,
                    ),
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 10,
                    ),
                  ),
                ),
              ),
              if (!selectionMode) ...[
                const SizedBox(width: 10),
                FilledButton.tonalIcon(
                  onPressed: filtered.isEmpty
                      ? null
                      : () => services.audioHandler.playTracks(
                            filteredTracks,
                            startIndex: 0,
                          ),
                  icon: const Icon(Icons.play_arrow_rounded, size: 18),
                  label: const Text('播放全部'),
                ),
              ],
            ],
          ),
        ),
        Expanded(
          child: filtered.isEmpty
              ? const _EmptyDownloadsState(
                  icon: Icons.search_off_rounded,
                  title: '未找到匹配的已下载单曲',
                  subtitle: '试试换个关键词搜索',
                )
              : ListView.builder(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 28),
                  itemCount: filtered.length,
                  itemBuilder: (ctx, idx) {
                    final rec = filtered[idx];
                    final track = filteredTracks[idx];
                    final isActive = activeTrackId == track.id;
                    final isSelected = selectedKeys.contains(rec.trackKey);
                    final coverUrl = (rec.coverUrl?.trim().isNotEmpty ?? false)
                        ? rec.coverUrl
                        : track.picUrl;

                    return Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Material(
                        color: (selectionMode && isSelected)
                            ? cs.primaryContainer.withValues(alpha: 0.42)
                            : isActive
                                ? cs.secondaryContainer.withValues(alpha: 0.55)
                                : Colors.transparent,
                        borderRadius: BorderRadius.circular(14),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          onTap: () {
                            if (selectionMode) {
                              onToggleSelect(rec.trackKey);
                            } else {
                              _openDetailAndPlay(
                                context,
                                services,
                                filteredTracks,
                                idx,
                                isActive,
                                isPlaying,
                              );
                            }
                          },
                          onLongPress: selectionMode
                              ? null
                              : () => onEnterSelection(rec.trackKey),
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 10,
                              vertical: 9,
                            ),
                            child: Row(
                              children: [
                                if (selectionMode)
                                  Padding(
                                    padding: const EdgeInsets.only(right: 4),
                                    child: Checkbox(
                                      value: isSelected,
                                      visualDensity: VisualDensity.compact,
                                      onChanged: (_) =>
                                          onToggleSelect(rec.trackKey),
                                    ),
                                  )
                                else
                                  SizedBox(
                                    width: 26,
                                    child: Text(
                                      '${idx + 1}'.padLeft(2, '0'),
                                      style: JournalTheme.monoMeta(
                                        fontSize: 12,
                                        color: isActive
                                            ? cs.primary
                                            : cs.onSurfaceVariant,
                                        fontWeight: isActive
                                            ? FontWeight.w700
                                            : FontWeight.w500,
                                      ),
                                    ),
                                  ),
                                CoverArtImage(
                                  url: coverUrl,
                                  localFilePath:
                                      localDownloadCoverPath(services, rec),
                                  width: 48,
                                  height: 48,
                                  borderRadius: 12,
                                  iconSize: 20,
                                ),
                                const SizedBox(width: 12),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        rec.name,
                                        maxLines: 1,
                                        overflow: TextOverflow.ellipsis,
                                        style: TextStyle(
                                          fontSize: 14.5,
                                          fontWeight: isActive
                                              ? FontWeight.w700
                                              : FontWeight.w600,
                                          color: isActive
                                              ? cs.primary
                                              : cs.onSurface,
                                        ),
                                      ),
                                      const SizedBox(height: 3),
                                      Row(
                                        children: [
                                          DownloadStatusBadge(
                                            label: formatDownloadQualityBadge(
                                              rec.actualQuality,
                                            ),
                                            backgroundColor: cs
                                                .primaryContainer
                                                .withValues(alpha: 0.72),
                                            foregroundColor:
                                                cs.onPrimaryContainer,
                                          ),
                                          const SizedBox(width: 6),
                                          Expanded(
                                            child: Text(
                                              [
                                                rec.singer,
                                                formatDownloadBytes(
                                                  rec.audioSizeBytes,
                                                ),
                                              ].join(' · '),
                                              maxLines: 1,
                                              overflow: TextOverflow.ellipsis,
                                              style: TextStyle(
                                                fontSize: 12,
                                                color: cs.onSurfaceVariant,
                                              ),
                                            ),
                                          ),
                                        ],
                                      ),
                                    ],
                                  ),
                                ),
                                if (rec.interval != null &&
                                    rec.interval!.isNotEmpty) ...[
                                  const SizedBox(width: 6),
                                  Text(
                                    rec.interval!,
                                    style: JournalTheme.monoMeta(
                                      fontSize: 11.5,
                                      color: cs.onSurfaceVariant,
                                    ),
                                  ),
                                ],
                                if (!selectionMode)
                                  IconButton(
                                    tooltip:
                                        (isActive && isPlaying) ? '暂停' : '播放',
                                    visualDensity: VisualDensity.compact,
                                    icon: Icon(
                                      (isActive && isPlaying)
                                          ? Icons.pause_circle_filled_rounded
                                          : Icons.play_circle_outline_rounded,
                                      size: 24,
                                      color: isActive
                                          ? cs.primary
                                          : cs.onSurfaceVariant,
                                    ),
                                    onPressed: () => _toggleInlinePlay(
                                      services,
                                      filteredTracks,
                                      idx,
                                      isActive,
                                      isPlaying,
                                    ),
                                  ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    );
                  },
                ),
        ),
      ],
    );
  }
}

class _CollectionsTab extends ConsumerWidget {
  const _CollectionsTab({
    required this.collections,
    required this.selectionMode,
    required this.selectedIds,
    required this.onToggleSelect,
    required this.onEnterSelection,
  });

  final List<DownloadCollectionRecord> collections;
  final bool selectionMode;
  final Set<String> selectedIds;
  final ValueChanged<String> onToggleSelect;
  final ValueChanged<String> onEnterSelection;

  void _playCollection(
    BuildContext context,
    MobileAppServices services,
    DownloadCollectionRecord col,
  ) {
    final tracks = services.downloadStore
        .getCollectionTracks(col.collectionId)
        .where(
          (ct) =>
              ct.status == DownloadTaskStatus.completed &&
              ct.downloadedTrack != null,
        )
        .map((ct) => ct.downloadedTrack!.toMusicTrack())
        .toList();
    if (tracks.isEmpty) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(const SnackBar(content: Text('该歌单暂无已下载完成的曲目')));
      return;
    }
    unawaited(services.audioHandler.playTracks(tracks, startIndex: 0));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final services = ref.read(mobileServicesProvider);
    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;

    if (collections.isEmpty) {
      return const _EmptyDownloadsState(
        icon: Icons.library_music_rounded,
        title: '暂无已下载歌单',
        subtitle: '在歌单或排行榜详情页点击「下载全部」即可离线保存',
      );
    }

    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
      itemCount: collections.length,
      itemBuilder: (ctx, idx) {
        final col = collections[idx];
        final isComplete =
            col.totalCount > 0 && col.completedCount >= col.totalCount;
        final progressText = isComplete
            ? '已离线 ${col.completedCount} 首'
            : '${col.completedCount}/${col.totalCount} 首';
        final progressValue = col.totalCount > 0
            ? (col.completedCount / col.totalCount).clamp(0.0, 1.0)
            : 0.0;
        final isSelected = selectedIds.contains(col.collectionId);
        final cover = resolveCollectionCover(services, col);

        return Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: Material(
            color: (selectionMode && isSelected)
                ? cs.primaryContainer.withValues(alpha: 0.42)
                : cs.surfaceContainerLow,
            borderRadius: BorderRadius.circular(18),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: () {
                if (selectionMode) {
                  onToggleSelect(col.collectionId);
                } else {
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => DownloadedCollectionDetailPage(
                        collectionId: col.collectionId,
                        initialCollection: col,
                      ),
                    ),
                  );
                }
              },
              onLongPress: selectionMode
                  ? null
                  : () => onEnterSelection(col.collectionId),
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  children: [
                    Row(
                      children: [
                        if (selectionMode)
                          Padding(
                            padding: const EdgeInsets.only(right: 4),
                            child: Checkbox(
                              value: isSelected,
                              visualDensity: VisualDensity.compact,
                              onChanged: (_) =>
                                  onToggleSelect(col.collectionId),
                            ),
                          ),
                        CoverArtImage(
                          url: cover.url,
                          localFilePath: cover.localPath,
                          width: 58,
                          height: 58,
                          borderRadius: 14,
                          iconSize: 24,
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                col.name,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 15,
                                  fontWeight: FontWeight.w700,
                                  color: cs.onSurface,
                                ),
                              ),
                              const SizedBox(height: 5),
                              Wrap(
                                spacing: 6,
                                runSpacing: 4,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  DownloadStatusBadge(
                                    label: collectionSyncBadgeLabel(col),
                                    icon: col.autoSync
                                        ? Icons.sync_rounded
                                        : Icons.inventory_2_outlined,
                                    backgroundColor: col.autoSync
                                        ? cs.primaryContainer
                                            .withValues(alpha: 0.78)
                                        : cs.secondaryContainer
                                            .withValues(alpha: 0.78),
                                    foregroundColor: col.autoSync
                                        ? cs.onPrimaryContainer
                                        : cs.onSecondaryContainer,
                                  ),
                                  DownloadStatusBadge(
                                    label: formatDownloadQualityBadge(
                                      col.preferredQuality,
                                    ),
                                    backgroundColor: tokens.washSoft,
                                    foregroundColor: tokens.muted,
                                  ),
                                ],
                              ),
                              const SizedBox(height: 5),
                              Text.rich(
                                TextSpan(
                                  style: JournalTheme.monoMeta(
                                    fontSize: 11.5,
                                    color: cs.onSurfaceVariant,
                                  ),
                                  children: [
                                    TextSpan(text: progressText),
                                    if (col.failedCount > 0)
                                      TextSpan(
                                        text: ' · ${col.failedCount} 首失败',
                                        style: TextStyle(color: cs.error),
                                      ),
                                    TextSpan(
                                      text:
                                          ' · ${formatDownloadBytes(col.totalSizeBytes)}',
                                    ),
                                  ],
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ),
                        ),
                        if (!selectionMode)
                          IconButton(
                            tooltip: '播放歌单',
                            visualDensity: VisualDensity.compact,
                            icon: Icon(
                              Icons.play_circle_outline_rounded,
                              size: 24,
                              color: col.completedCount > 0
                                  ? cs.primary
                                  : cs.onSurfaceVariant.withValues(alpha: 0.45),
                            ),
                            onPressed: col.completedCount > 0
                                ? () => _playCollection(context, services, col)
                                : null,
                          ),
                      ],
                    ),
                    if (!isComplete && col.totalCount > 0) ...[
                      const SizedBox(height: 10),
                      ClipRRect(
                        borderRadius: BorderRadius.circular(4),
                        child: LinearProgressIndicator(
                          value: progressValue,
                          minHeight: 4,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}

class _QueueTab extends ConsumerWidget {
  const _QueueTab({required this.tasks});

  final List<DownloadTaskRecord> tasks;

  static int _statusOrder(DownloadTaskStatus status) {
    switch (status) {
      case DownloadTaskStatus.downloading:
        return 0;
      case DownloadTaskStatus.resolving:
        return 1;
      case DownloadTaskStatus.queued:
        return 2;
      case DownloadTaskStatus.waitingWifi:
        return 3;
      case DownloadTaskStatus.paused:
        return 4;
      case DownloadTaskStatus.failed:
        return 5;
      case DownloadTaskStatus.completed:
        return 6;
    }
  }

  Future<void> _resumeAll(
    BuildContext context,
    MobileAppServices services,
  ) async {
    final hasWaitingWifi =
        tasks.any((t) => t.status == DownloadTaskStatus.waitingWifi);
    final hasPaused = tasks.any((t) => t.status == DownloadTaskStatus.paused);
    final snap = services.networkProbe.snapshot;
    final isOffline = snap.transport == NetworkTransport.offline;
    final isCellularOrMetered = !isOffline &&
        (snap.transport == NetworkTransport.cellular || snap.isMetered);

    if (hasWaitingWifi && services.downloadService.wifiOnlyEnabled && isOffline) {
      if (hasPaused) {
        await services.downloadService.resumeTask('all');
      }
      if (context.mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(
            const SnackBar(content: Text('当前处于离线状态，联网后将自动继续')),
          );
      }
      return;
    }

    if (hasWaitingWifi &&
        !hasPaused &&
        services.downloadService.wifiOnlyEnabled &&
        isCellularOrMetered) {
      await services.downloadService.resumeTask('all', allowCellular: true);
      if (context.mounted) {
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(
            const SnackBar(content: Text('已允许本次使用流量继续下载')),
          );
      }
      return;
    }
    await services.downloadService.resumeTask('all');
  }

  Future<void> _resumeSingleTask(
    BuildContext context,
    MobileAppServices services,
    DownloadTaskRecord task,
  ) async {
    if (task.status == DownloadTaskStatus.waitingWifi) {
      final snap = services.networkProbe.snapshot;
      if (snap.transport == NetworkTransport.offline) {
        if (context.mounted) {
          ScaffoldMessenger.of(context)
            ..hideCurrentSnackBar()
            ..showSnackBar(
              const SnackBar(content: Text('当前处于离线状态，联网后将自动继续')),
            );
        }
        return;
      }
      final isCellularOrMetered =
          snap.transport == NetworkTransport.cellular || snap.isMetered;
      await services.downloadService.resumeTask(
        task.taskId,
        allowCellular:
            services.downloadService.wifiOnlyEnabled && isCellularOrMetered,
      );
      return;
    }
    await services.downloadService.resumeTask(task.taskId);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final services = ref.read(mobileServicesProvider);
    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;

    if (tasks.isEmpty) {
      return const _EmptyDownloadsState(
        icon: Icons.task_alt_rounded,
        title: '当前没有下载任务',
        subtitle: '所有离线任务已完成',
      );
    }

    final sorted = List<DownloadTaskRecord>.from(tasks)
      ..sort((a, b) {
        final cmp = _statusOrder(a.status).compareTo(_statusOrder(b.status));
        if (cmp != 0) return cmp;
        return a.createdAt.compareTo(b.createdAt);
      });

    final hasPending = tasks.any((t) => t.status.isPending);
    final hasResumable = tasks.any(
      (t) =>
          t.status == DownloadTaskStatus.paused ||
          t.status == DownloadTaskStatus.waitingWifi,
    );
    final hasFailed = tasks.any((t) => t.status == DownloadTaskStatus.failed);

    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
          child: Align(
            alignment: Alignment.centerLeft,
            child: Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  onPressed: hasPending
                      ? () => services.downloadService.pauseTask('all')
                      : null,
                  icon: const Icon(Icons.pause_rounded, size: 18),
                  label: const Text('全部暂停'),
                ),
                FilledButton.tonalIcon(
                  onPressed: hasResumable
                      ? () => _resumeAll(context, services)
                      : null,
                  icon: const Icon(Icons.play_arrow_rounded, size: 18),
                  label: const Text('全部继续'),
                ),
                OutlinedButton.icon(
                  onPressed: hasFailed
                      ? () => services.downloadService.retryTask('all')
                      : null,
                  icon: const Icon(Icons.refresh_rounded, size: 18),
                  label: const Text('重试失败'),
                ),
              ],
            ),
          ),
        ),
        Expanded(
          child: ListView.builder(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 28),
            itemCount: sorted.length,
            itemBuilder: (ctx, idx) {
              final task = sorted[idx];
              final existing = services.downloadService.getDownloadedSummary(
                task.trackKey,
              );
              final taskTrack = task.toMusicTrack();
              final coverUrl =
                  (existing?.coverUrl?.trim().isNotEmpty ?? false)
                      ? existing!.coverUrl
                      : taskTrack.picUrl;
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _TaskCard(
                  task: task,
                  coverUrl: coverUrl,
                  localCoverPath:
                      localDownloadCoverPathForSummary(services, existing),
                  cs: cs,
                  tokens: tokens,
                  onPause: () => services.downloadService.pauseTask(task.taskId),
                  onResume: () => _resumeSingleTask(context, services, task),
                  onRetry: () => services.downloadService.retryTask(task.taskId),
                  onCancel: () =>
                      services.downloadService.cancelTask(task.taskId),
                ),
              );
            },
          ),
        ),
      ],
    );
  }
}

class _TaskCard extends StatelessWidget {
  const _TaskCard({
    required this.task,
    required this.coverUrl,
    required this.localCoverPath,
    required this.cs,
    required this.tokens,
    required this.onPause,
    required this.onResume,
    required this.onRetry,
    required this.onCancel,
  });

  final DownloadTaskRecord task;
  final String? coverUrl;
  final String? localCoverPath;
  final ColorScheme cs;
  final AppSkinTokens tokens;
  final VoidCallback onPause;
  final VoidCallback onResume;
  final VoidCallback onRetry;
  final VoidCallback onCancel;

  ({String label, Color bg, Color fg}) _statusStyle() {
    switch (task.status) {
      case DownloadTaskStatus.downloading:
        return (
          label: '下载中',
          bg: cs.primaryContainer,
          fg: cs.onPrimaryContainer,
        );
      case DownloadTaskStatus.resolving:
        return (
          label: '解析中',
          bg: cs.primaryContainer.withValues(alpha: 0.72),
          fg: cs.onPrimaryContainer,
        );
      case DownloadTaskStatus.queued:
        if (task.retryCount > 0) {
          return (
            label:
                '等待重试 (${task.retryCount}/${DownloadService.defaultMaxRetries})',
            bg: cs.tertiaryContainer,
            fg: cs.onTertiaryContainer,
          );
        }
        return (
          label: '排队中',
          bg: cs.secondaryContainer,
          fg: cs.onSecondaryContainer,
        );
      case DownloadTaskStatus.waitingWifi:
        return (
          label: '等待 Wi-Fi',
          bg: cs.tertiaryContainer,
          fg: cs.onTertiaryContainer,
        );
      case DownloadTaskStatus.paused:
        return (
          label: '已暂停',
          bg: tokens.washSoft,
          fg: tokens.muted,
        );
      case DownloadTaskStatus.failed:
        return (
          label: '失败',
          bg: cs.errorContainer,
          fg: cs.onErrorContainer,
        );
      case DownloadTaskStatus.completed:
        return (
          label: '已完成',
          bg: cs.secondaryContainer,
          fg: cs.onSecondaryContainer,
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    final style = _statusStyle();
    final percent = (task.progress * 100).round();
    final showProgressBar = task.status == DownloadTaskStatus.downloading ||
        task.status == DownloadTaskStatus.resolving ||
        (task.totalBytes > 0 && task.progressBytes > 0);
    final isIndeterminate = task.status == DownloadTaskStatus.resolving ||
        (task.status == DownloadTaskStatus.downloading && task.totalBytes <= 0);

    String progressLabel;
    if (task.totalBytes > 0) {
      progressLabel =
          '${formatDownloadBytes(task.progressBytes)} / ${formatDownloadBytes(task.totalBytes)} ($percent%)';
    } else if (task.progressBytes > 0) {
      progressLabel = '已下载 ${formatDownloadBytes(task.progressBytes)}';
    } else if (task.status == DownloadTaskStatus.resolving) {
      progressLabel = '正在解析可用音源…';
    } else {
      progressLabel = '等待开始';
    }

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: cs.surfaceContainerLow,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              CoverArtImage(
                url: coverUrl,
                localFilePath: localCoverPath,
                width: 44,
                height: 44,
                borderRadius: 10,
                iconSize: 18,
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      task.name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w600,
                        color: cs.onSurface,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: [
                        DownloadStatusBadge(
                          label: style.label,
                          backgroundColor: style.bg,
                          foregroundColor: style.fg,
                        ),
                        DownloadStatusBadge(
                          label: formatDownloadQualityBadge(
                            task.requestedQuality,
                          ),
                          backgroundColor: tokens.washSoft,
                          foregroundColor: tokens.muted,
                        ),
                        Text(
                          task.singer,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontSize: 12,
                            color: cs.onSurfaceVariant,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              if (task.status == DownloadTaskStatus.downloading ||
                  task.status == DownloadTaskStatus.resolving ||
                  task.status == DownloadTaskStatus.queued)
                IconButton(
                  tooltip: '暂停',
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.pause_rounded, size: 20),
                  onPressed: onPause,
                )
              else if (task.status == DownloadTaskStatus.waitingWifi)
                IconButton(
                  tooltip: '流量继续',
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.signal_cellular_alt_rounded, size: 20),
                  onPressed: onResume,
                )
              else if (task.status == DownloadTaskStatus.paused)
                IconButton(
                  tooltip: '继续',
                  visualDensity: VisualDensity.compact,
                  icon: const Icon(Icons.play_arrow_rounded, size: 20),
                  onPressed: onResume,
                )
              else if (task.status == DownloadTaskStatus.failed)
                IconButton(
                  tooltip: '重试',
                  visualDensity: VisualDensity.compact,
                  icon: Icon(Icons.refresh_rounded, size: 20, color: cs.primary),
                  onPressed: onRetry,
                ),
              IconButton(
                tooltip: '取消任务',
                visualDensity: VisualDensity.compact,
                icon: Icon(
                  Icons.close_rounded,
                  size: 19,
                  color: cs.onSurfaceVariant,
                ),
                onPressed: onCancel,
              ),
            ],
          ),
          if (showProgressBar) ...[
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(4),
              child: LinearProgressIndicator(
                value: isIndeterminate ? null : task.progress,
                minHeight: 4,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              progressLabel,
              style: JournalTheme.monoMeta(
                fontSize: 11,
                color: cs.onSurfaceVariant,
              ),
            ),
          ] else if (task.status == DownloadTaskStatus.waitingWifi) ...[
            const SizedBox(height: 6),
            Text(
              '已开启「仅 Wi-Fi 下载」，点击右侧按钮可仅本次使用流量继续',
              style: TextStyle(fontSize: 11.5, color: cs.onSurfaceVariant),
            ),
          ],
          if (task.status == DownloadTaskStatus.failed &&
              task.errorMessage != null &&
              task.errorMessage!.trim().isNotEmpty) ...[
            const SizedBox(height: 6),
            Text(
              task.errorMessage!,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(fontSize: 12, color: cs.error),
            ),
          ],
        ],
      ),
    );
  }
}

class _EmptyDownloadsState extends StatelessWidget {
  const _EmptyDownloadsState({
    required this.icon,
    required this.title,
    required this.subtitle,
  });

  final IconData icon;
  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(
                color: cs.surfaceContainerHigh,
                borderRadius: BorderRadius.circular(20),
              ),
              child: Icon(icon, size: 30, color: cs.onSurfaceVariant),
            ),
            const SizedBox(height: 14),
            Text(
              title,
              style: TextStyle(
                fontSize: 15.5,
                fontWeight: FontWeight.w700,
                color: cs.onSurface,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 12.5,
                color: cs.onSurfaceVariant,
                height: 1.4,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
