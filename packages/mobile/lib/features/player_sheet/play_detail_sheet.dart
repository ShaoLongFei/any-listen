import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
import '../../theme/journal_theme.dart';
import '../widgets/add_to_playlist_sheet.dart';
import '../widgets/cover_art_image.dart';
import 'queue_drawer.dart';

class PlayDetailSheet extends ConsumerStatefulWidget {
  const PlayDetailSheet({super.key});

  static Future<void> open(BuildContext context) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: false,
      showDragHandle: false,
      backgroundColor: JournalColors.paper,
      builder: (_) => const PlayDetailSheet(),
    );
  }

  @override
  ConsumerState<PlayDetailSheet> createState() => _PlayDetailSheetState();
}

class _PlayDetailSheetState extends ConsumerState<PlayDetailSheet> {
  bool _showLyrics = false;
  double? _draggingSeconds;
  final ScrollController _lyricScrollController = ScrollController();
  int _lastScrolledLine = -1;

  @override
  void dispose() {
    _lyricScrollController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(libraryRevisionProvider);
    final snap = ref.watch(playerSnapshotProvider).asData?.value;
    final services = ref.read(mobileServicesProvider);
    final handler = services.audioHandler;
    final track = snap?.currentTrack;

    if (snap == null || track == null) {
      return const Scaffold(
        body: Center(child: Text('暂无正在播放的曲目')),
      );
    }

    final isLoved = services.db.isTrackInPlaylist('love', track.id);
    final totalSec = snap.duration.inMilliseconds / 1000.0;
    final curSec = _draggingSeconds ?? (snap.position.inMilliseconds / 1000.0);
    final safeMax = totalSec > 0 ? totalSec : 1.0;

    final mq = MediaQuery.of(context);
    final view = View.of(context);
    final hardwareTop = view.padding.top / view.devicePixelRatio;
    final hardwareBottom = view.padding.bottom / view.devicePixelRatio;
    final topInset = math.max(hardwareTop, math.max(mq.padding.top, mq.viewPadding.top));
    final bottomInset = math.max(hardwareBottom, math.max(mq.padding.bottom, mq.viewPadding.bottom));
    final cs = Theme.of(context).colorScheme;

    return Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            cs.primaryContainer.withValues(alpha: 0.42),
            cs.surface,
            cs.surfaceContainerLow,
          ],
          stops: const [0.0, 0.42, 1.0],
        ),
      ),
      child: Material(
        color: Colors.transparent,
        child: Padding(
          padding: EdgeInsets.fromLTRB(20, topInset + 10, 20, bottomInset + 10),
          child: Column(
              children: [
                // Top bar: down chevron + M3 SegmentedButton ("封面 | 歌词") + queue
                Row(
                  children: [
                    IconButton.filledTonal(
                      style: IconButton.styleFrom(
                        backgroundColor: cs.surfaceContainerHigh.withValues(alpha: 0.8),
                        foregroundColor: cs.onSurface,
                      ),
                      icon: const Icon(Icons.keyboard_arrow_down_rounded, size: 26),
                      onPressed: () => Navigator.of(context).pop(),
                    ),
                    Expanded(
                      child: Center(
                        child: SegmentedButton<bool>(
                          showSelectedIcon: false,
                          segments: const [
                            ButtonSegment<bool>(value: false, label: Text('封面')),
                            ButtonSegment<bool>(value: true, label: Text('歌词')),
                          ],
                          selected: {_showLyrics},
                          onSelectionChanged: (s) => setState(() => _showLyrics = s.first),
                        ),
                      ),
                    ),
                    IconButton.filledTonal(
                      style: IconButton.styleFrom(
                        backgroundColor: cs.surfaceContainerHigh.withValues(alpha: 0.8),
                        foregroundColor: cs.onSurface,
                      ),
                      icon: const Icon(Icons.queue_music_rounded, size: 22),
                      onPressed: () => QueueDrawer.open(context),
                    ),
                  ],
                ),

                // Main visual area: Vinyl/Editorial Cover Art OR Synchronized Lyrics
                Expanded(
                  child: GestureDetector(
                    onTap: () => setState(() => _showLyrics = !_showLyrics),
                    child: AnimatedSwitcher(
                      duration: const Duration(milliseconds: 220),
                      child: _showLyrics
                          ? _buildLyricsPanel(snap.lyric, snap.position, handler.seek)
                          : _buildCoverPanel(track, snap.isPlaying),
                    ),
                  ),
                ),

                // Song info + Favorite + Source badges (NetEase/QQ mobile layout above seekbar)
                Row(
                  crossAxisAlignment: CrossAxisAlignment.center,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            track.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: JournalTheme.displaySerif(fontSize: 21),
                          ),
                          const SizedBox(height: 3),
                          Text(
                            [
                              track.singer,
                              if (track.albumName.isNotEmpty) track.albumName,
                            ].join(' · '),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 13, color: JournalColors.muted),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      iconSize: 25,
                      tooltip: '添加到歌单',
                      icon: const Icon(
                        Icons.playlist_add_rounded,
                        color: JournalColors.ink,
                      ),
                      onPressed: () => AddToPlaylistSheet.open(context, track),
                    ),
                    IconButton(
                      iconSize: 26,
                      tooltip: isLoved ? '取消喜欢' : '喜欢',
                      icon: Icon(
                        isLoved ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                        color: isLoved ? JournalColors.accent : JournalColors.muted,
                      ),
                      onPressed: () {
                        if (isLoved) {
                          services.db.removeTrackFromPlaylist('love', track.id);
                        } else {
                          services.db.addTrackToPlaylist('love', track);
                        }
                        ref.read(libraryRevisionProvider.notifier).bump();
                      },
                    ),
                  ],
                ),

                const SizedBox(height: 6),
                Align(
                  alignment: Alignment.centerLeft,
                  child: Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    children: [
                      _MetaPill(label: MusicPlatform.fromId(track.source).label),
                      if (snap.resolveStatus.quality != null)
                        _MetaPill(
                          label: kQualityLabels[snap.resolveStatus.quality] ??
                              snap.resolveStatus.quality!,
                        ),
                      if (snap.resolveStatus.sourceName != null)
                        _MetaPill(
                          label: snap.resolveStatus.fromCache
                              ? '缓存 · ${snap.resolveStatus.sourceName}'
                              : '音源 · ${snap.resolveStatus.sourceName}',
                          highlighted: snap.resolveStatus.fromCache,
                        ),
                    ],
                  ),
                ),

                if (snap.resolveStatus.stage == 'error' && snap.resolveStatus.error != null)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.only(top: 8),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                    decoration: BoxDecoration(
                      color: JournalColors.errorWash,
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      '解析失败：${snap.resolveStatus.error}',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 12, color: JournalColors.error),
                    ),
                  ),

                const SizedBox(height: 8),
                SliderTheme(
                  data: SliderTheme.of(context).copyWith(
                    trackHeight: 4.5,
                    activeTrackColor: cs.primary,
                    inactiveTrackColor: cs.surfaceContainerHighest,
                    thumbColor: cs.primary,
                    thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 7),
                    overlayShape: const RoundSliderOverlayShape(overlayRadius: 16),
                  ),
                  child: Slider(
                    min: 0,
                    max: safeMax,
                    value: curSec.clamp(0.0, safeMax),
                    onChanged: (v) => setState(() => _draggingSeconds = v),
                    onChangeEnd: (v) {
                      setState(() => _draggingSeconds = null);
                      handler.seek(Duration(milliseconds: (v * 1000).round()));
                    },
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text(
                        _formatDuration(Duration(milliseconds: (curSec * 1000).round())),
                        style: JournalTheme.monoMeta(fontSize: 11.5),
                      ),
                      Text(
                        _formatDuration(snap.duration),
                        style: JournalTheme.monoMeta(fontSize: 11.5),
                      ),
                    ],
                  ),
                ),

                const SizedBox(height: 14),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    IconButton(
                      icon: Icon(_loopIcon(snap.loopMode), color: cs.onSurfaceVariant, size: 24),
                      onPressed: handler.cycleLoopMode,
                    ),
                    IconButton.filledTonal(
                      style: IconButton.styleFrom(
                        backgroundColor: cs.surfaceContainerHigh,
                        foregroundColor: cs.onSurface,
                        minimumSize: const Size(52, 52),
                      ),
                      icon: const Icon(Icons.skip_previous_rounded, size: 30),
                      onPressed: handler.skipToPrevious,
                    ),
                    // Material 3 Expressive morphing Play/Pause control (squircle when playing, circle when paused)
                    GestureDetector(
                      onTap: () => snap.isPlaying ? handler.pause() : handler.play(),
                      child: AnimatedContainer(
                        duration: const Duration(milliseconds: 220),
                        curve: Curves.easeOutCubic,
                        width: 72,
                        height: 72,
                        decoration: BoxDecoration(
                          color: cs.primary,
                          borderRadius: BorderRadius.circular(snap.isPlaying ? 22 : 36),
                          boxShadow: [
                            BoxShadow(
                              color: cs.primary.withValues(alpha: 0.28),
                              blurRadius: 16,
                              offset: const Offset(0, 6),
                            ),
                          ],
                        ),
                        child: Icon(
                          snap.isPlaying ? Icons.pause_rounded : Icons.play_arrow_rounded,
                          color: cs.onPrimary,
                          size: 38,
                        ),
                      ),
                    ),
                    IconButton.filledTonal(
                      style: IconButton.styleFrom(
                        backgroundColor: cs.surfaceContainerHigh,
                        foregroundColor: cs.onSurface,
                        minimumSize: const Size(52, 52),
                      ),
                      icon: const Icon(Icons.skip_next_rounded, size: 30),
                      onPressed: handler.skipToNext,
                    ),
                    IconButton(
                      icon: Icon(
                        Icons.queue_music_rounded,
                        color: cs.onSurfaceVariant,
                        size: 24,
                      ),
                      onPressed: () => QueueDrawer.open(context),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
              ],
            ),
          ),
        ),
      );
  }

  Widget _buildCoverPanel(MusicTrack track, bool isPlaying) {
    final cs = Theme.of(context).colorScheme;
    return Center(
      key: const ValueKey('cover'),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          AnimatedScale(
            scale: isPlaying ? 1.0 : 0.94,
            duration: const Duration(milliseconds: 260),
            curve: Curves.easeOutCubic,
            child: Container(
              width: 278,
              height: 278,
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(28),
                boxShadow: [
                  BoxShadow(
                    color: cs.primary.withValues(alpha: 0.18),
                    blurRadius: 32,
                    offset: const Offset(0, 14),
                  ),
                ],
              ),
              child: CoverArtImage(
                url: track.picUrl,
                width: 278,
                height: 278,
                borderRadius: 28,
                iconSize: 72,
                thumbnailSize: 600,
              ),
            ),
          ),
          const SizedBox(height: 18),
          Text(
            '轻点封面查看同步歌词',
            style: TextStyle(
              fontSize: 12.5,
              color: cs.onSurfaceVariant,
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildLyricsPanel(
    LyricData? lyric,
    Duration position,
    Future<void> Function(Duration) onSeek,
  ) {
    if (lyric == null || lyric.lines.isEmpty) {
      return const Center(
        key: ValueKey('lyrics_empty'),
        child: Text(
          '暂无同步歌词\n轻点切换回唱片视图',
          textAlign: TextAlign.center,
          style: TextStyle(color: JournalColors.muted, height: 1.8),
        ),
      );
    }

    var activeIndex = 0;
    for (var i = 0; i < lyric.lines.length; i++) {
      if (position >= lyric.lines[i].time) {
        activeIndex = i;
      } else {
        break;
      }
    }

    if (activeIndex != _lastScrolledLine && _lyricScrollController.hasClients) {
      _lastScrolledLine = activeIndex;
      final targetOffset = (activeIndex * 54.0 - 140.0).clamp(
        0.0,
        _lyricScrollController.position.maxScrollExtent,
      );
      _lyricScrollController.animateTo(
        targetOffset,
        duration: const Duration(milliseconds: 280),
        curve: Curves.easeOutCubic,
      );
    }

    return ShaderMask(
      key: const ValueKey('lyrics_list'),
      shaderCallback: (rect) => const LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [Colors.transparent, Colors.black, Colors.black, Colors.transparent],
        stops: [0.0, 0.12, 0.88, 1.0],
      ).createShader(rect),
      blendMode: BlendMode.dstIn,
      child: ListView.builder(
        controller: _lyricScrollController,
        padding: const EdgeInsets.symmetric(vertical: 56),
        itemCount: lyric.lines.length,
        itemBuilder: (context, idx) {
          final line = lyric.lines[idx];
          final isActive = idx == activeIndex;
          return InkWell(
            onTap: () => onSeek(line.time),
            borderRadius: BorderRadius.circular(8),
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 10, horizontal: 8),
              child: Column(
                children: [
                  Text(
                    line.text,
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      fontSize: isActive ? 18 : 14.5,
                      fontWeight: isActive ? FontWeight.w700 : FontWeight.w400,
                      color: isActive ? JournalColors.accent : JournalColors.muted,
                      height: 1.4,
                    ),
                  ),
                  if (line.translation != null && line.translation!.isNotEmpty) ...[
                    const SizedBox(height: 3),
                    Text(
                      line.translation!,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 12.5,
                        color: isActive ? JournalColors.ink : JournalColors.subtle,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          );
        },
      ),
    );
  }

  static IconData _loopIcon(PlaybackLoopMode mode) {
    return switch (mode) {
      PlaybackLoopMode.listLoop => Icons.repeat_rounded,
      PlaybackLoopMode.singleLoop => Icons.repeat_one_rounded,
      PlaybackLoopMode.shuffle => Icons.shuffle_rounded,
    };
  }

  static String _formatDuration(Duration d) {
    final totalSecs = d.inSeconds.clamp(0, 359999);
    final mins = totalSecs ~/ 60;
    final secs = totalSecs % 60;
    return '${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }
}

class _MetaPill extends StatelessWidget {
  const _MetaPill({required this.label, this.highlighted = false});

  final String label;
  final bool highlighted;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3.5),
      decoration: BoxDecoration(
        color: highlighted ? JournalColors.successWash : cs.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w600,
          color: highlighted ? JournalColors.success : cs.onSurfaceVariant,
        ),
      ),
    );
  }
}
