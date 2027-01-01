import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_models.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../downloads/download_quality_sheet.dart';
import '../widgets/add_to_playlist_sheet.dart';
import '../widgets/cover_art_image.dart';
import 'hot_comments_view.dart';
import 'netease_lyrics_view.dart';
import 'queue_drawer.dart';
import 'sound_effect_sheet.dart';

enum _PlayDetailTab { cover, lyrics, comments }

class PlayDetailSheet extends ConsumerStatefulWidget {
  const PlayDetailSheet({super.key});

  static Future<void> open(BuildContext context) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: false,
      showDragHandle: false,
      backgroundColor: Theme.of(context).colorScheme.surface,
      builder: (_) => const PlayDetailSheet(),
    );
  }

  @override
  ConsumerState<PlayDetailSheet> createState() => _PlayDetailSheetState();
}

class _PlayDetailSheetState extends ConsumerState<PlayDetailSheet> {
  _PlayDetailTab _activeTab = _PlayDetailTab.cover;

  @override
  Widget build(BuildContext context) {
    ref.watch(libraryRevisionProvider);
    ref.watch(downloadOverviewProvider);
    final snap = ref.watch(playerStateProvider).asData?.value;
    final services = ref.read(mobileServicesProvider);
    final handler = services.audioHandler;
    final track = snap?.currentTrack;

    if (snap == null || track == null) {
      return const SkinBackgroundShell(
        isPlayDetail: true,
        child: Scaffold(
          backgroundColor: Colors.transparent,
          body: Center(child: Text('暂无正在播放的曲目')),
        ),
      );
    }

    final isLoved = services.db.isTrackInPlaylist('love', track.id);
    final downloaded = services.downloadStore.getDownloadedTrack(buildTrackKey(track));
    final localCover = localDownloadCoverPath(services, downloaded);
    final fxState = ref.watch(soundEffectStateProvider).asData?.value ?? services.soundEffects.state;
    final isBusyResolving = snap.resolveStatus.stage == 'resolving' ||
        snap.resolveStatus.stage == 'resolving_primary' ||
        snap.resolveStatus.stage == 'resolving_alternatives' ||
        snap.resolveStatus.stage == 'buffering';

    final mq = MediaQuery.of(context);
    final view = View.of(context);
    final hardwareTop = view.padding.top / view.devicePixelRatio;
    final hardwareBottom = view.padding.bottom / view.devicePixelRatio;
    final topInset = math.max(hardwareTop, math.max(mq.padding.top, mq.viewPadding.top));
    final bottomInset = math.max(hardwareBottom, math.max(mq.padding.bottom, mq.viewPadding.bottom));
    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;

    return SkinBackgroundShell(
      isPlayDetail: true,
      child: Material(
        color: Colors.transparent,
        child: Padding(
          padding: EdgeInsets.fromLTRB(20, topInset + 10, 20, bottomInset + 10),
          child: Column(
              children: [
                // Top bar: down chevron + M3 SegmentedButton ("封面 | 歌词 | 评论") + queue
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
                        child: SegmentedButton<_PlayDetailTab>(
                          showSelectedIcon: false,
                          style: SegmentedButton.styleFrom(
                            visualDensity: VisualDensity.compact,
                            padding: const EdgeInsets.symmetric(horizontal: 13),
                          ),
                          segments: const [
                            ButtonSegment<_PlayDetailTab>(
                              value: _PlayDetailTab.cover,
                              label: Text('封面', maxLines: 1, softWrap: false),
                            ),
                            ButtonSegment<_PlayDetailTab>(
                              value: _PlayDetailTab.lyrics,
                              label: Text('歌词', maxLines: 1, softWrap: false),
                            ),
                            ButtonSegment<_PlayDetailTab>(
                              value: _PlayDetailTab.comments,
                              label: Text('评论', maxLines: 1, softWrap: false),
                            ),
                          ],
                          selected: {_activeTab},
                          onSelectionChanged: (s) => setState(() => _activeTab = s.first),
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

                // Main visual area: Cover Art | NetEase-style Lyrics | Multi-Platform Top 50 Comments
                Expanded(
                  child: AnimatedSwitcher(
                    duration: const Duration(milliseconds: 220),
                    child: switch (_activeTab) {
                      _PlayDetailTab.cover => GestureDetector(
                          key: const ValueKey('cover_tap'),
                          behavior: HitTestBehavior.opaque,
                          onTap: () => setState(() => _activeTab = _PlayDetailTab.lyrics),
                          child: _buildCoverPanel(track, snap.isPlaying, localCover),
                        ),
                      _PlayDetailTab.lyrics => _PlayDetailLyricsSection(
                          key: const ValueKey('lyrics'),
                          lyric: snap.lyric,
                          isLoading: snap.isLyricLoading,
                          onSeekAndPlay: (target) async {
                            await handler.seek(target);
                            if (!handler.snapshot.isPlaying) {
                              await handler.play();
                            }
                          },
                          onTapBackground: () =>
                              setState(() => _activeTab = _PlayDetailTab.cover),
                        ),
                      _PlayDetailTab.comments => HotCommentsView(
                          key: const ValueKey('comments'),
                          track: track,
                          aggregator: services.commentAggregator,
                        ),
                    },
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
                            style: TextStyle(fontSize: 13, color: tokens.muted),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      iconSize: 23,
                      tooltip: '音效设置',
                      icon: Icon(
                        Icons.equalizer_rounded,
                        color: fxState.hasAnyActiveEffect ? cs.primary : tokens.ink,
                      ),
                      onPressed: () => SoundEffectSheet.open(context),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      iconSize: 23,
                      tooltip: downloaded != null ? '已下载 · 切换音质' : '下载',
                      icon: Icon(
                        downloaded != null
                            ? Icons.download_done_rounded
                            : Icons.download_rounded,
                        color: downloaded != null ? cs.primary : tokens.ink,
                      ),
                      onPressed: () =>
                          DownloadQualitySheet.showForTrack(context, ref, track),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      iconSize: 24,
                      tooltip: '添加到歌单',
                      icon: Icon(
                        Icons.playlist_add_rounded,
                        color: tokens.ink,
                      ),
                      onPressed: () => AddToPlaylistSheet.open(context, track),
                    ),
                    IconButton(
                      visualDensity: VisualDensity.compact,
                      iconSize: 25,
                      tooltip: isLoved ? '取消喜欢' : '喜欢',
                      icon: Icon(
                        isLoved ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                        color: isLoved ? tokens.accent : tokens.muted,
                      ),
                      onPressed: () {
                        if (isLoved) {
                          services.db.removeTrackFromPlaylist('love', track.id);
                          unawaited(
                            services.downloadService
                                .onUserPlaylistTracksRemoved('love', [track]),
                          );
                        } else {
                          services.db.addTrackToPlaylist('love', track);
                          unawaited(
                            services.downloadService
                                .onUserPlaylistTracksAdded('love', [track]),
                          );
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
                      if (isBusyResolving)
                        _MetaPill(
                          label: snap.resolveStatus.stage == 'buffering'
                              ? '缓冲中...'
                              : snap.resolveStatus.stage == 'resolving_alternatives'
                                  ? '切换备选音源中...'
                                  : '解析音源中...',
                          highlighted: true,
                        ),
                    ],
                  ),
                ),

                if (snap.resolveStatus.stage == 'error' && snap.resolveStatus.error != null)
                  Container(
                    width: double.infinity,
                    margin: const EdgeInsets.only(top: 8),
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(
                      color: tokens.errorWash,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Row(
                      children: [
                        Expanded(
                          child: Text(
                            FriendlyError.message(
                              snap.resolveStatus.error,
                              fallback: '歌曲加载失败，请稍后重试',
                            ),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(fontSize: 12, color: tokens.error),
                          ),
                        ),
                        const SizedBox(width: 8),
                        TextButton(
                          style: TextButton.styleFrom(
                            foregroundColor: tokens.error,
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                            minimumSize: const Size(48, 32),
                            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                          ),
                          onPressed: () => unawaited(handler.retryCurrentTrack()),
                          child: const Text('重试', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600)),
                        ),
                      ],
                    ),
                  ),

                const SizedBox(height: 8),
                _PlayDetailSeekSection(
                  trackId: track.id,
                  onSeek: (target) => handler.seek(target),
                ),

                const SizedBox(height: 14),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    IconButton(
                      icon: Icon(_loopIcon(snap.loopMode), color: cs.onSurfaceVariant, size: 24),
                      tooltip: _loopLabel(snap.loopMode),
                      onPressed: () {
                        handler.cycleLoopMode();
                        final label = _loopLabel(handler.snapshot.loopMode);
                        ScaffoldMessenger.of(context)
                          ..hideCurrentSnackBar()
                          ..showSnackBar(
                            SnackBar(
                              content: Text('已切换为：$label'),
                              duration: const Duration(milliseconds: 1200),
                            ),
                          );
                      },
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
                        child: isBusyResolving && !snap.isPlaying
                            ? Center(
                                child: SizedBox(
                                  width: 28,
                                  height: 28,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2.8,
                                    color: cs.onPrimary,
                                  ),
                                ),
                              )
                            : Icon(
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

  Widget _buildCoverPanel(
    MusicTrack track,
    bool isPlaying,
    String? localCoverPath,
  ) {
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
                localFilePath: localCoverPath,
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

  static IconData _loopIcon(PlaybackLoopMode mode) {
    return switch (mode) {
      PlaybackLoopMode.listLoop => Icons.repeat_rounded,
      PlaybackLoopMode.singleLoop => Icons.repeat_one_rounded,
      PlaybackLoopMode.shuffle => Icons.shuffle_rounded,
    };
  }

  static String _loopLabel(PlaybackLoopMode mode) {
    return switch (mode) {
      PlaybackLoopMode.listLoop => '列表循环',
      PlaybackLoopMode.singleLoop => '单曲循环',
      PlaybackLoopMode.shuffle => '随机播放',
    };
  }
}

class _PlayDetailLyricsSection extends ConsumerWidget {
  const _PlayDetailLyricsSection({
    super.key,
    required this.lyric,
    required this.isLoading,
    required this.onSeekAndPlay,
    required this.onTapBackground,
  });

  final LyricData? lyric;
  final bool isLoading;
  final Future<void> Function(Duration target) onSeekAndPlay;
  final VoidCallback onTapBackground;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final pos = ref.watch(playerProgressProvider).asData?.value.position ??
        ref.read(mobileServicesProvider).audioHandler.snapshot.position;
    return NetEaseLyricsView(
      lyric: lyric,
      isLoading: isLoading,
      position: pos,
      onSeekAndPlay: onSeekAndPlay,
      onTapBackground: onTapBackground,
    );
  }
}

class _PlayDetailSeekSection extends ConsumerStatefulWidget {
  const _PlayDetailSeekSection({
    required this.trackId,
    required this.onSeek,
  });

  final String trackId;
  final Future<void> Function(Duration target) onSeek;

  @override
  ConsumerState<_PlayDetailSeekSection> createState() => _PlayDetailSeekSectionState();
}

class _PlayDetailSeekSectionState extends ConsumerState<_PlayDetailSeekSection> {
  double? _draggingSeconds;
  double? _pendingSeekSeconds;
  Timer? _pendingSeekTimer;

  @override
  void didUpdateWidget(covariant _PlayDetailSeekSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.trackId != widget.trackId) {
      _pendingSeekTimer?.cancel();
      _draggingSeconds = null;
      _pendingSeekSeconds = null;
    }
  }

  @override
  void dispose() {
    _pendingSeekTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final snap = ref.watch(playerProgressProvider).asData?.value;
    final fallback = ref.read(mobileServicesProvider).audioHandler.snapshot;
    final position = snap?.position ?? fallback.position;
    final buffered = snap?.bufferedPosition ?? fallback.bufferedPosition;
    final duration = snap?.duration ?? fallback.duration;

    final totalSec = duration.inMilliseconds / 1000.0;
    final engineSec = position.inMilliseconds / 1000.0;
    final bufferedSec = buffered.inMilliseconds / 1000.0;
    final safeMax = totalSec > 0 ? totalSec : 1.0;

    if (_pendingSeekSeconds != null && (engineSec - _pendingSeekSeconds!).abs() <= 1.5) {
      _pendingSeekTimer?.cancel();
      _pendingSeekSeconds = null;
    }

    final displaySec = _draggingSeconds ?? _pendingSeekSeconds ?? engineSec;
    final canSeek = totalSec > 0;

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            trackHeight: 4.5,
            activeTrackColor: cs.primary,
            secondaryActiveTrackColor: cs.primary.withValues(alpha: 0.28),
            inactiveTrackColor: cs.surfaceContainerHighest,
            thumbColor: cs.primary,
            thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 7),
            overlayShape: const RoundSliderOverlayShape(overlayRadius: 16),
          ),
          child: Slider(
            min: 0,
            max: safeMax,
            value: displaySec.clamp(0.0, safeMax),
            secondaryTrackValue: canSeek ? bufferedSec.clamp(0.0, safeMax) : null,
            onChangeStart: canSeek
                ? (v) {
                    unawaited(HapticFeedback.selectionClick());
                    setState(() => _draggingSeconds = v);
                  }
                : null,
            onChanged: canSeek ? (v) => setState(() => _draggingSeconds = v) : null,
            onChangeEnd: canSeek
                ? (v) {
                    unawaited(HapticFeedback.selectionClick());
                    _pendingSeekTimer?.cancel();
                    setState(() {
                      _draggingSeconds = null;
                      _pendingSeekSeconds = v;
                    });
                    _pendingSeekTimer = Timer(const Duration(milliseconds: 650), () {
                      if (mounted && _pendingSeekSeconds != null) {
                        setState(() => _pendingSeekSeconds = null);
                      }
                    });
                    unawaited(widget.onSeek(Duration(milliseconds: (v * 1000).round())));
                  }
                : null,
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Text(
                _formatDuration(Duration(milliseconds: (displaySec * 1000).round())),
                style: JournalTheme.monoMeta(fontSize: 11.5),
              ),
              Text(
                _formatDuration(duration),
                style: JournalTheme.monoMeta(fontSize: 11.5),
              ),
            ],
          ),
        ),
      ],
    );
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
    final tokens = context.skinTokens;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3.5),
      decoration: BoxDecoration(
        color: highlighted ? tokens.successWash : cs.surfaceContainerHigh,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w600,
          color: highlighted ? tokens.success : cs.onSurfaceVariant,
        ),
      ),
    );
  }
}
