import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../../core/models/music_models.dart';
import '../../theme/journal_theme.dart';

/// NetEase Cloud Music inspired synchronized lyrics view:
/// - Active lyric line is always vertically centered (exact RenderBox measurement,
///   supporting wrapped/multi-line lyrics, translations, first line, and last line).
/// - Dragging vertically reveals a center horizontal guide with the focused line's
///   timestamp on the left and a play button on the right; tapping the play button
///   seeks and plays from that line.
/// - Tapping anywhere else on the lyrics canvas switches back to the cover view.
class NetEaseLyricsView extends StatefulWidget {
  const NetEaseLyricsView({
    super.key,
    required this.lyric,
    required this.position,
    required this.onSeekAndPlay,
    required this.onTapBackground,
  });

  final LyricData? lyric;
  final Duration position;
  final Future<void> Function(Duration target) onSeekAndPlay;
  final VoidCallback onTapBackground;

  @override
  State<NetEaseLyricsView> createState() => _NetEaseLyricsViewState();
}

class _NetEaseLyricsViewState extends State<NetEaseLyricsView> {
  final ScrollController _scrollController = ScrollController();
  final GlobalKey _viewportKey = GlobalKey();
  List<GlobalKey> _lineKeys = const [];

  int _lastCenteredIndex = -1;
  bool _hasInitialCentered = false;
  bool _isUserScrolling = false;
  bool _isSnapping = false;
  int _focusedIndex = 0;
  Timer? _hideGuideTimer;

  @override
  void initState() {
    super.initState();
    _syncLineKeys();
  }

  @override
  void didUpdateWidget(covariant NetEaseLyricsView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.lyric, widget.lyric) ||
        (oldWidget.lyric?.lines.length ?? 0) != (widget.lyric?.lines.length ?? 0)) {
      _syncLineKeys();
      _lastCenteredIndex = -1;
      _hasInitialCentered = false;
      _isUserScrolling = false;
      _isSnapping = false;
      _hideGuideTimer?.cancel();
    }
  }

  void _syncLineKeys() {
    final count = widget.lyric?.lines.length ?? 0;
    _lineKeys = List.generate(count, (_) => GlobalKey());
    if (_focusedIndex >= count) {
      _focusedIndex = math.max(0, count - 1);
    }
  }

  @override
  void dispose() {
    _hideGuideTimer?.cancel();
    _scrollController.dispose();
    super.dispose();
  }

  int _computeActiveIndex(List<LyricLine> lines, Duration pos) {
    if (lines.isEmpty) return 0;
    var active = 0;
    for (var i = 0; i < lines.length; i++) {
      if (pos >= lines[i].time) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }

  bool _centerLine(int index, {required bool animate}) {
    if (!mounted || !_scrollController.hasClients) return false;
    if (index < 0 || index >= _lineKeys.length) return false;

    final viewportCtx = _viewportKey.currentContext;
    final lineCtx = _lineKeys[index].currentContext;
    if (viewportCtx == null || lineCtx == null) return false;

    final viewportBox = viewportCtx.findRenderObject() as RenderBox?;
    final lineBox = lineCtx.findRenderObject() as RenderBox?;
    if (viewportBox == null || lineBox == null || !viewportBox.hasSize || !lineBox.hasSize) {
      return false;
    }

    final localTop = lineBox.localToGlobal(Offset.zero, ancestor: viewportBox).dy;
    final lineCenterY = localTop + lineBox.size.height / 2;
    final viewportCenterY = viewportBox.size.height / 2;
    final delta = lineCenterY - viewportCenterY;
    final targetOffset = (_scrollController.offset + delta).clamp(
      0.0,
      _scrollController.position.maxScrollExtent,
    );

    if (!animate) {
      _scrollController.jumpTo(targetOffset);
      return true;
    } else if ((targetOffset - _scrollController.offset).abs() > 1.0) {
      _scrollController.animateTo(
        targetOffset,
        duration: const Duration(milliseconds: 240),
        curve: Curves.easeOutCubic,
      );
      return true;
    }
    return false;
  }

  void _updateFocusedLineFromViewport() {
    if (!mounted || _lineKeys.isEmpty) return;
    final viewportCtx = _viewportKey.currentContext;
    final viewportBox = viewportCtx?.findRenderObject() as RenderBox?;
    if (viewportBox == null || !viewportBox.hasSize) return;

    final centerY = viewportBox.size.height / 2;
    var closestIdx = _focusedIndex;
    var bestDist = double.infinity;

    for (var i = 0; i < _lineKeys.length; i++) {
      final lineBox = _lineKeys[i].currentContext?.findRenderObject() as RenderBox?;
      if (lineBox == null || !lineBox.hasSize) continue;
      final localTop = lineBox.localToGlobal(Offset.zero, ancestor: viewportBox).dy;
      final lineCenterY = localTop + lineBox.size.height / 2;
      final dist = (lineCenterY - centerY).abs();
      if (dist < bestDist) {
        bestDist = dist;
        closestIdx = i;
      }
    }

    if (closestIdx != _focusedIndex) {
      setState(() => _focusedIndex = closestIdx);
    }
  }

  void _scheduleHideGuide() {
    _hideGuideTimer?.cancel();
    _hideGuideTimer = Timer(const Duration(seconds: 3), () {
      if (!mounted) return;
      setState(() {
        _isUserScrolling = false;
        _isSnapping = false;
      });
      final lines = widget.lyric?.lines ?? const <LyricLine>[];
      if (lines.isNotEmpty) {
        final active = _computeActiveIndex(lines, widget.position);
        _lastCenteredIndex = active;
        _centerLine(active, animate: true);
      }
    });
  }

  bool _handleScrollNotification(ScrollNotification notification) {
    if (notification is ScrollStartNotification && notification.dragDetails != null) {
      _hideGuideTimer?.cancel();
      _isSnapping = false;
      if (!_isUserScrolling) {
        setState(() => _isUserScrolling = true);
      }
      _updateFocusedLineFromViewport();
    } else if (notification is ScrollUpdateNotification) {
      if (notification.dragDetails != null && !_isUserScrolling) {
        _hideGuideTimer?.cancel();
        _isSnapping = false;
        setState(() => _isUserScrolling = true);
      }
      if (_isUserScrolling && !_isSnapping) {
        _updateFocusedLineFromViewport();
      }
    } else if (notification is ScrollEndNotification && _isUserScrolling) {
      if (_isSnapping) {
        _isSnapping = false;
      } else {
        _updateFocusedLineFromViewport();
        // Magnetically align the focused line cleanly to the vertical center guide
        // so the focused lyric sits squarely between the left timestamp and right play button.
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted || !_isUserScrolling) return;
          _isSnapping = _centerLine(_focusedIndex, animate: true);
        });
        _scheduleHideGuide();
      }
    }
    return false;
  }

  Future<void> _playFocusedLine(List<LyricLine> lines) async {
    if (_focusedIndex < 0 || _focusedIndex >= lines.length) return;
    final targetIndex = _focusedIndex;
    final targetTime = lines[targetIndex].time;
    _hideGuideTimer?.cancel();
    setState(() {
      _isUserScrolling = false;
      _isSnapping = false;
      _lastCenteredIndex = targetIndex;
    });
    await widget.onSeekAndPlay(targetTime);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _centerLine(targetIndex, animate: true);
    });
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final lines = widget.lyric?.lines ?? const <LyricLine>[];

    if (lines.isEmpty) {
      return GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: widget.onTapBackground,
        child: Center(
          child: Text(
            '暂无同步歌词\n轻点切换回封面视图',
            textAlign: TextAlign.center,
            style: TextStyle(color: cs.onSurfaceVariant, height: 1.8),
          ),
        ),
      );
    }

    final activeIndex = _computeActiveIndex(lines, widget.position);

    if (!_isUserScrolling && (!_hasInitialCentered || activeIndex != _lastCenteredIndex)) {
      final shouldAnimate = _hasInitialCentered;
      _lastCenteredIndex = activeIndex;
      _hasInitialCentered = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_isUserScrolling) {
          _centerLine(activeIndex, animate: shouldAnimate);
        }
      });
    }

    final safeFocused = _focusedIndex.clamp(0, lines.length - 1);
    final focusedTimeLabel = _formatDuration(lines[safeFocused].time);

    return LayoutBuilder(
      builder: (context, constraints) {
        final viewportHeight = constraints.maxHeight;
        final edgeSpacer = math.max(0.0, viewportHeight / 2 - 28.0);

        return Stack(
          key: _viewportKey,
          alignment: Alignment.center,
          children: [
            // 0. Subtle center focus band behind lyrics when user scrolls (never strikes through text)
            Positioned(
              left: 0,
              right: 0,
              top: math.max(0.0, viewportHeight / 2 - 24.0),
              height: 48,
              child: IgnorePointer(
                child: AnimatedOpacity(
                  opacity: _isUserScrolling ? 1.0 : 0.0,
                  duration: const Duration(milliseconds: 160),
                  child: Container(
                    decoration: BoxDecoration(
                      color: cs.primary.withValues(alpha: 0.055),
                      borderRadius: BorderRadius.circular(14),
                    ),
                  ),
                ),
              ),
            ),

            // 1. Tap anywhere on lyrics canvas -> toggle back to Cover view
            Positioned.fill(
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: widget.onTapBackground,
                child: NotificationListener<ScrollNotification>(
                  onNotification: _handleScrollNotification,
                  child: ShaderMask(
                    shaderCallback: (rect) => const LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [
                        Colors.transparent,
                        Colors.black,
                        Colors.black,
                        Colors.transparent,
                      ],
                      stops: [0.0, 0.14, 0.86, 1.0],
                    ).createShader(rect),
                    blendMode: BlendMode.dstIn,
                    child: SingleChildScrollView(
                      controller: _scrollController,
                      physics: const BouncingScrollPhysics(
                        parent: AlwaysScrollableScrollPhysics(),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          SizedBox(height: edgeSpacer),
                          for (var idx = 0; idx < lines.length; idx++)
                            _LyricRow(
                              key: _lineKeys[idx],
                              line: lines[idx],
                              isActive: idx == activeIndex,
                              isFocused: _isUserScrolling && idx == safeFocused,
                            ),
                          SizedBox(height: edgeSpacer),
                        ],
                      ),
                    ),
                  ),
                ),
              ),
            ),

            // 2. NetEase-style center horizontal guide: left timestamp + subtle edge ticks + right play button
            Positioned(
              left: 0,
              right: 0,
              top: math.max(0.0, viewportHeight / 2 - 20.0),
              height: 40,
              child: IgnorePointer(
                ignoring: !_isUserScrolling,
                child: AnimatedOpacity(
                  opacity: _isUserScrolling ? 1.0 : 0.0,
                  duration: const Duration(milliseconds: 160),
                  child: Row(
                    children: [
                      // Left timestamp pill (non-interactive so drag & tap-to-close pass through cleanly)
                      IgnorePointer(
                        child: Padding(
                          padding: const EdgeInsets.only(left: 4),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                            decoration: BoxDecoration(
                              color: cs.surfaceContainerHigh.withValues(alpha: 0.94),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              focusedTimeLabel,
                              style: JournalTheme.monoMeta(
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                color: cs.primary,
                              ),
                            ),
                          ),
                        ),
                      ),
                      // Short left tick pointing toward the focused lyric without striking through text
                      IgnorePointer(
                        child: Container(
                          width: 10,
                          height: 1.2,
                          margin: const EdgeInsets.only(left: 5),
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              colors: [
                                cs.primary.withValues(alpha: 0.36),
                                cs.primary.withValues(alpha: 0.0),
                              ],
                            ),
                          ),
                        ),
                      ),
                      const Expanded(child: SizedBox.shrink()),
                      // Short right tick pointing toward the right play button
                      IgnorePointer(
                        child: Container(
                          width: 10,
                          height: 1.2,
                          margin: const EdgeInsets.only(right: 5),
                          decoration: BoxDecoration(
                            gradient: LinearGradient(
                              colors: [
                                cs.primary.withValues(alpha: 0.0),
                                cs.primary.withValues(alpha: 0.36),
                              ],
                            ),
                          ),
                        ),
                      ),
                      // Right play-at-line button (captures tap so it seeks instead of closing lyrics)
                      Padding(
                        padding: const EdgeInsets.only(right: 4),
                        child: Material(
                          color: cs.primaryContainer,
                          shape: const CircleBorder(),
                          clipBehavior: Clip.antiAlias,
                          child: InkWell(
                            onTap: () => _playFocusedLine(lines),
                            child: SizedBox(
                              width: 34,
                              height: 34,
                              child: Icon(
                                Icons.play_arrow_rounded,
                                size: 20,
                                color: cs.onPrimaryContainer,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        );
      },
    );
  }

  static String _formatDuration(Duration d) {
    final totalSecs = d.inSeconds.clamp(0, 359999);
    final mins = totalSecs ~/ 60;
    final secs = totalSecs % 60;
    return '${mins.toString().padLeft(2, '0')}:${secs.toString().padLeft(2, '0')}';
  }
}

class _LyricRow extends StatelessWidget {
  const _LyricRow({
    super.key,
    required this.line,
    required this.isActive,
    required this.isFocused,
  });

  final LyricLine line;
  final bool isActive;
  final bool isFocused;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final mainColor = isActive
        ? cs.primary
        : isFocused
            ? cs.onSurface
            : cs.onSurfaceVariant.withValues(alpha: 0.56);
    final mainSize = isActive ? 19.0 : (isFocused ? 16.5 : 15.0);
    final mainWeight = isActive
        ? FontWeight.w700
        : (isFocused ? FontWeight.w600 : FontWeight.w400);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 62),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          AnimatedDefaultTextStyle(
            duration: const Duration(milliseconds: 180),
            style: TextStyle(
              fontSize: mainSize,
              fontWeight: mainWeight,
              color: mainColor,
              height: 1.45,
              fontFamilyFallback: JournalTheme.sansFallback,
            ),
            child: Text(
              line.text,
              textAlign: TextAlign.center,
            ),
          ),
          if (line.translation != null && line.translation!.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              line.translation!,
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: 12.5,
                height: 1.35,
                color: isActive
                    ? cs.onSurface.withValues(alpha: 0.82)
                    : cs.onSurfaceVariant.withValues(alpha: 0.48),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
