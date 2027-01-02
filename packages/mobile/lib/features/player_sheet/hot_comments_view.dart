import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import '../../core/comments/comment_aggregator.dart';
import '../../core/models/music_models.dart';
import '../../core/utils/cover_url_utils.dart';
import '../../theme/journal_theme.dart';

/// Multi-platform aggregated Top 50 hot comments panel for [PlayDetailSheet].
/// Fetches up to Top 20 hot comments from each platform (`wy`, `tx`, `kg`, `kw`, `mg`)
/// and displays the deduplicated Top 50 ranked globally by like count descending.
class HotCommentsView extends StatefulWidget {
  const HotCommentsView({
    super.key,
    required this.track,
    required this.aggregator,
  });

  final MusicTrack track;
  final CommentAggregator aggregator;

  @override
  State<HotCommentsView> createState() => _HotCommentsViewState();
}

class _HotCommentsViewState extends State<HotCommentsView> {
  final ScrollController _scrollController = ScrollController();
  AggregatedCommentsResult? _result;
  bool _loading = false;
  String? _error;
  int _loadSeq = 0;

  @override
  void initState() {
    super.initState();
    _load(forceRefresh: false);
  }

  @override
  void didUpdateWidget(covariant HotCommentsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.track.id != widget.track.id) {
      _result = null;
      _error = null;
      if (_scrollController.hasClients) {
        _scrollController.jumpTo(0.0);
      }
      _load(forceRefresh: false);
    }
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _load({required bool forceRefresh}) async {
    final track = widget.track;
    final seq = ++_loadSeq;

    if (!forceRefresh) {
      final cached = widget.aggregator.peekCached(track);
      if (cached != null) {
        if (!mounted) return;
        setState(() {
          _result = cached;
          _loading = false;
          _error = null;
        });
        return;
      }
    }

    setState(() {
      _loading = true;
      _error = null;
    });

    try {
      final res = await widget.aggregator.fetchAggregatedHotComments(
        track,
        forceRefresh: forceRefresh,
      );
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _result = res;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || seq != _loadSeq) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final items = _result?.list ?? const <MusicCommentItem>[];
    final platformCounts = _result?.platformCounts ?? const <String, int>{};

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // Compact header strip: global Top N + contributing platform summary + refresh
        Padding(
          padding: const EdgeInsets.only(top: 10, bottom: 8),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          items.isNotEmpty
                              ? '全平台热评 · Top ${items.length}'
                              : '全平台热评',
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w700,
                            color: cs.onSurface,
                          ),
                        ),
                        if (_loading && items.isNotEmpty) ...[
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 12,
                            height: 12,
                            child: CircularProgressIndicator(
                              strokeWidth: 1.8,
                              color: cs.primary,
                            ),
                          ),
                        ],
                      ],
                    ),
                    const SizedBox(height: 2),
                    Text(
                      _buildPlatformSummary(platformCounts, _loading),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 11.5,
                        color: cs.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
              IconButton(
                tooltip: '刷新热评',
                visualDensity: VisualDensity.compact,
                iconSize: 19,
                color: cs.onSurfaceVariant,
                icon: const Icon(Icons.refresh_rounded),
                onPressed: _loading ? null : () => _load(forceRefresh: true),
              ),
            ],
          ),
        ),

        // Scrollable comment list wrapped in ClipRect + transparent Material to prevent bleed-through
        Expanded(
          child: ClipRect(
            child: Material(
              type: MaterialType.transparency,
              child: _buildBody(cs, items),
            ),
          ),
        ),
      ],
    );
  }

  String _buildPlatformSummary(Map<String, int> counts, bool loading) {
    if (counts.isEmpty) {
      return loading ? '正在抽取各平台 Top 20 并按点赞聚合…' : '各平台 Top 20 按点赞聚合 Top 50';
    }
    final labels = counts.entries
        .map((e) => '${MusicPlatform.fromId(e.key).label} ${e.value}')
        .join(' · ');
    return '按点赞聚合 · $labels';
  }

  Widget _buildBody(ColorScheme cs, List<MusicCommentItem> items) {
    if (_loading && items.isEmpty) {
      return ListView.separated(
        physics: const NeverScrollableScrollPhysics(),
        padding: const EdgeInsets.only(bottom: 12),
        itemCount: 4,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, __) => _CommentSkeletonCard(cs: cs),
      );
    }

    if (items.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(
                Icons.forum_outlined,
                size: 38,
                color: cs.onSurfaceVariant.withValues(alpha: 0.55),
              ),
              const SizedBox(height: 10),
              Text(
                _error != null ? '热门评论加载失败' : '暂未找到各平台热门评论',
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: cs.onSurface,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                '可能因网络波动或曲目暂无热评',
                style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
              ),
              const SizedBox(height: 12),
              FilledButton.tonalIcon(
                onPressed: () => _load(forceRefresh: true),
                icon: const Icon(Icons.refresh_rounded, size: 17),
                label: const Text('重新加载'),
              ),
            ],
          ),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => _load(forceRefresh: true),
      child: ListView.separated(
        controller: _scrollController,
        physics: const BouncingScrollPhysics(parent: AlwaysScrollableScrollPhysics()),
        padding: const EdgeInsets.only(top: 2, bottom: 14),
        itemCount: items.length,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (context, index) {
          return _CommentCard(
            item: items[index],
            rank: index + 1,
          );
        },
      ),
    );
  }
}

class _CommentCard extends StatelessWidget {
  const _CommentCard({
    required this.item,
    required this.rank,
  });

  final MusicCommentItem item;
  final int rank;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final isTop3 = rank <= 3;
    final platformLabel = MusicPlatform.fromId(item.source).label;
    final metaParts = <String>[
      if (item.timeMs != null) _formatTime(item.timeMs!),
      if (item.location != null && item.location!.isNotEmpty) item.location!,
    ];

    return Container(
      padding: const EdgeInsets.fromLTRB(13, 12, 13, 12),
      decoration: BoxDecoration(
        color: cs.surfaceContainerLowest.withValues(alpha: 0.86),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Header: avatar + user/meta + like count pill
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              _UserAvatar(url: item.avatar, name: item.userName),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.userName,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: cs.onSurface,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 5.5, vertical: 1),
                          decoration: BoxDecoration(
                            color: _platformBadgeBg(item.source, cs),
                            borderRadius: BorderRadius.circular(5),
                          ),
                          child: Text(
                            platformLabel,
                            style: TextStyle(
                              fontSize: 9.5,
                              fontWeight: FontWeight.w600,
                              color: _platformBadgeFg(item.source, cs),
                            ),
                          ),
                        ),
                        if (metaParts.isNotEmpty) ...[
                          const SizedBox(width: 6),
                          Flexible(
                            child: Text(
                              metaParts.join(' · '),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 11,
                                color: cs.onSurfaceVariant,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
                decoration: BoxDecoration(
                  color: isTop3
                      ? cs.primaryContainer.withValues(alpha: 0.72)
                      : cs.surfaceContainerHigh.withValues(alpha: 0.85),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      Icons.thumb_up_alt_rounded,
                      size: 11.5,
                      color: isTop3 ? cs.primary : cs.onSurfaceVariant,
                    ),
                    const SizedBox(width: 4),
                    Text(
                      _formatLikes(item.likedCount),
                      style: JournalTheme.monoMeta(
                        fontSize: 11,
                        fontWeight: isTop3 ? FontWeight.w700 : FontWeight.w600,
                        color: isTop3 ? cs.primary : cs.onSurfaceVariant,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),

          // Body text
          const SizedBox(height: 9),
          Text(
            item.text,
            style: TextStyle(
              fontSize: 13.8,
              height: 1.52,
              color: cs.onSurface.withValues(alpha: 0.92),
              fontFamilyFallback: JournalTheme.sansFallback,
            ),
          ),

          // Optional reply preview (up to 2 nested replies)
          if (item.replies.isNotEmpty) ...[
            const SizedBox(height: 8),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
              decoration: BoxDecoration(
                color: cs.surfaceContainerLow,
                borderRadius: BorderRadius.circular(11),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  for (var i = 0; i < item.replies.length && i < 2; i++) ...[
                    if (i > 0) const SizedBox(height: 5),
                    Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: '${item.replies[i].userName}：',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w600,
                              color: cs.primary.withValues(alpha: 0.9),
                            ),
                          ),
                          TextSpan(
                            text: item.replies[i].text,
                            style: TextStyle(
                              fontSize: 12,
                              height: 1.45,
                              color: cs.onSurfaceVariant,
                            ),
                          ),
                        ],
                      ),
                      maxLines: 3,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ],
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  static Color _platformBadgeBg(String source, ColorScheme cs) {
    return switch (source) {
      'wy' => const Color(0xFFFDEBED),
      'tx' => const Color(0xFFE7F6EE),
      'kg' => const Color(0xFFE8F2FD),
      'kw' => const Color(0xFFFEF4E2),
      'mg' => const Color(0xFFF3EBF9),
      _ => cs.surfaceContainerHigh,
    };
  }

  static Color _platformBadgeFg(String source, ColorScheme cs) {
    return switch (source) {
      'wy' => const Color(0xFFB32638),
      'tx' => const Color(0xFF1F7A4A),
      'kg' => const Color(0xFF1E5FA8),
      'kw' => const Color(0xFF9C6514),
      'mg' => const Color(0xFF7B3FA0),
      _ => cs.onSurfaceVariant,
    };
  }

  static String _formatLikes(int count) {
    if (count >= 100000000) {
      return '${(count / 100000000).toStringAsFixed(1)}亿';
    }
    if (count >= 10000) {
      return '${(count / 10000).toStringAsFixed(1)}万';
    }
    return count.toString();
  }

  static String _formatTime(int timeMs) {
    final dt = DateTime.fromMillisecondsSinceEpoch(timeMs);
    final now = DateTime.now();
    final diff = now.difference(dt);
    if (diff.inMinutes < 1 && !diff.isNegative) return '刚刚';
    if (diff.inHours < 1 && !diff.isNegative) return '${diff.inMinutes}分钟前';
    if (diff.inDays < 1 && !diff.isNegative) return '${diff.inHours}小时前';
    if (dt.year == now.year) {
      return '${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
    }
    return '${dt.year}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
  }
}

class _UserAvatar extends StatelessWidget {
  const _UserAvatar({required this.url, required this.name});

  final String? url;
  final String name;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final initial = name.trim().isNotEmpty ? name.trim().substring(0, 1).toUpperCase() : '乐';

    Widget fallback() => Container(
          width: 34,
          height: 34,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: cs.primaryContainer.withValues(alpha: 0.75),
            shape: BoxShape.circle,
          ),
          child: Text(
            initial,
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: cs.onPrimaryContainer,
            ),
          ),
        );

    final normalized = CoverUrlUtils.normalizeUrl(url, thumbnailSize: 120);
    if (normalized == null) return fallback();
    return ClipOval(
      child: CachedNetworkImage(
        imageUrl: normalized,
        httpHeaders: CoverUrlUtils.headersForUrl(normalized),
        width: 34,
        height: 34,
        memCacheWidth: 96,
        memCacheHeight: 96,
        fit: BoxFit.cover,
        placeholder: (_, _) => fallback(),
        errorWidget: (_, _, _) => fallback(),
      ),
    );
  }
}

class _CommentSkeletonCard extends StatelessWidget {
  const _CommentSkeletonCard({required this.cs});

  final ColorScheme cs;

  @override
  Widget build(BuildContext context) {
    final block = cs.surfaceContainerHigh.withValues(alpha: 0.7);
    return Container(
      padding: const EdgeInsets.all(13),
      decoration: BoxDecoration(
        color: cs.surfaceContainerLowest.withValues(alpha: 0.72),
        borderRadius: BorderRadius.circular(18),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(color: block, shape: BoxShape.circle),
              ),
              const SizedBox(width: 10),
              Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Container(
                    width: 88,
                    height: 11,
                    decoration: BoxDecoration(
                      color: block,
                      borderRadius: BorderRadius.circular(4),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Container(
                    width: 120,
                    height: 9,
                    decoration: BoxDecoration(
                      color: block.withValues(alpha: 0.65),
                      borderRadius: BorderRadius.circular(4),
                    ),
                  ),
                ],
              ),
            ],
          ),
          const SizedBox(height: 11),
          Container(
            width: double.infinity,
            height: 11,
            decoration: BoxDecoration(
              color: block.withValues(alpha: 0.75),
              borderRadius: BorderRadius.circular(4),
            ),
          ),
          const SizedBox(height: 7),
          Container(
            width: 210,
            height: 11,
            decoration: BoxDecoration(
              color: block.withValues(alpha: 0.55),
              borderRadius: BorderRadius.circular(4),
            ),
          ),
        ],
      ),
    );
  }
}
