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
    this.isLoading = false,
    this.activeIndexOverride,
  });

  final LyricData? lyric;
  final Duration position;
  final Future<void> Function(Duration target) onSeekAndPlay;
  final VoidCallback onTapBackground;
  final bool isLoading;

  /// Optional pre-computed active line index (allows callers to subscribe via
  /// `.select(...)` so 5 Hz position ticks only rebuild when the line changes).
  final int? activeIndexOverride;

  /// O(log N) active lyric line lookup for [pos].
  static int computeActiveIndex(List<LyricLine> lines, Duration pos) {
    if (lines.isEmpty) return 0;
    if (pos < lines.first.time) return 0;
    var lo = 0;
    var hi = lines.length - 1;
    while (lo < hi) {
      final mid = (lo + hi + 1) >> 1;
      if (lines[mid].time <= pos) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo;
  }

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
  int? _pendingSeekIndex;
  Timer? _hideGuideTimer;
  Timer? _pendingSeekTimer;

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
      _pendingSeekIndex = null;
      _hideGuideTimer?.cancel();
      _pendingSeekTimer?.cancel();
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
    _pendingSeekTimer?.cancel();
    _scrollController.dispose();
    super.dispose();
  }

  int _computeActiveIndex(List<LyricLine> lines, Duration pos) {
    if (lines.isEmpty) return 0;
    final override = widget.activeIndexOverride;
    if (override != null) {
      return override.clamp(0, lines.length - 1);
    }
    return NetEaseLyricsView.computeActiveIndex(lines, pos);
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

    double? lineCenterAt(int idx) {
      if (idx < 0 || idx >= _lineKeys.length) return null;
      final lineBox =
          _lineKeys[idx].currentContext?.findRenderObject() as RenderBox?;
      if (lineBox == null || !lineBox.hasSize) return null;
      final localTop = lineBox.localToGlobal(Offset.zero, ancestor: viewportBox).dy;
      return localTop + lineBox.size.height / 2;
    }

    // O(log N) binary search over monotonically ordered Column rows.
    var lo = 0;
    var hi = _lineKeys.length - 1;
    var binaryOk = true;
    while (lo < hi) {
      final mid = (lo + hi) >> 1;
      final cy = lineCenterAt(mid);
      if (cy == null) {
        binaryOk = false;
        break;
      }
      if (cy < centerY) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    var closestIdx = _focusedIndex;
    var bestDist = double.infinity;

    if (binaryOk) {
      for (final idx in [lo - 1, lo, lo + 1]) {
        final cy = lineCenterAt(idx);
        if (cy == null) continue;
        final dist = (cy - centerY).abs();
        if (dist < bestDist) {
          bestDist = dist;
          closestIdx = idx;
        }
      }
    } else {
      for (var i = 0; i < _lineKeys.length; i++) {
        final cy = lineCenterAt(i);
        if (cy == null) continue;
        final dist = (cy - centerY).abs();
        if (dist < bestDist) {
          bestDist = dist;
          closestIdx = i;
        }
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
    _pendingSeekTimer?.cancel();
    setState(() {
      _isUserScrolling = false;
      _isSnapping = false;
      _pendingSeekIndex = targetIndex;
      _lastCenteredIndex = targetIndex;
    });
    _pendingSeekTimer = Timer(const Duration(milliseconds: 750), () {
      if (mounted && _pendingSeekIndex != null) {
        setState(() => _pendingSeekIndex = null);
      }
    });
    await widget.onSeekAndPlay(targetTime);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !_isUserScrolling) {
        _centerLine(targetIndex, animate: true);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final lines = widget.lyric?.lines ?? const <LyricLine>[];

    if (lines.isEmpty) {
      if (widget.isLoading && widget.lyric == null) {
        return GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTapBackground,
          child: Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 22,
                  height: 22,
                  child: CircularProgressIndicator(
                    strokeWidth: 2.2,
                    color: cs.primary,
                  ),
                ),
                const SizedBox(height: 12),
                Text(
                  '正在加载歌词...',
                  style: TextStyle(color: cs.onSurfaceVariant, fontSize: 13.5),
                ),
              ],
            ),
          ),
        );
      }
      final rawPlain = widget.lyric?.lyric.trim() ?? '';
      if (rawPlain.isNotEmpty) {
        final plainLines = rawPlain
            .split(RegExp(r'\r?\n'))
            .map((l) => l.trim())
            .where((l) => l.isNotEmpty)
            .toList();
        return GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTapBackground,
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 32),
            child: Column(
              children: [
                Text(
                  '纯文本歌词（暂不支持滚动同步）',
                  style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant.withValues(alpha: 0.7)),
                ),
                const SizedBox(height: 16),
                for (final l in plainLines)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Text(
                      l,
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 15.5,
                        height: 1.55,
                        color: cs.onSurface.withValues(alpha: 0.88),
                        fontFamilyFallback: JournalTheme.sansFallback,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        );
      }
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

    final rawActiveIndex = _computeActiveIndex(lines, widget.position);
    if (_pendingSeekIndex != null && rawActiveIndex == _pendingSeekIndex) {
      _pendingSeekTimer?.cancel();
      _pendingSeekIndex = null;
    }
    final activeIndex =
        (_pendingSeekIndex != null && _pendingSeekIndex! < lines.length)
            ? _pendingSeekIndex!
            : rawActiveIndex;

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
              top: math.max(0.0, viewportHeight / 2 - 24.0),
              height: 48,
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
                      // Right play-at-line button (48x48 touch target, visual 36x36 pill)
                      Material(
                        color: Colors.transparent,
                        child: InkWell(
                          customBorder: const CircleBorder(),
                          onTap: () => _playFocusedLine(lines),
                          child: SizedBox(
                            width: 48,
                            height: 48,
                            child: Center(
                              child: Container(
                                width: 36,
                                height: 36,
                                decoration: BoxDecoration(
                                  color: cs.primaryContainer,
                                  shape: BoxShape.circle,
                                ),
                                child: Icon(
                                  Icons.play_arrow_rounded,
                                  size: 20,
                                  color: cs.onPrimaryContainer,
                                ),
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
    final mainWeight = isActive
        ? FontWeight.w700
        : (isFocused ? FontWeight.w600 : FontWeight.w400);
    // Use compositor scale instead of fontSize re-layout so centering measurement stays rock-solid.
    final scale = isActive ? 1.14 : (isFocused ? 1.05 : 1.0);

    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 11, horizontal: 58),
      child: AnimatedScale(
        scale: scale,
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOutCubic,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
              Text(
                line.text,
                textAlign: TextAlign.center,
                style: TextStyle(
                  fontSize: 16.0,
                  fontWeight: mainWeight,
                  color: mainColor,
                  height: 1.45,
                  fontFamilyFallback: JournalTheme.sansFallback,
                ),
              ),
              if (line.romanization != null && line.romanization!.isNotEmpty) ...[
                const SizedBox(height: 3),
                Text(
                  line.romanization!,
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 12.0,
                    color: isActive
                        ? cs.primary.withValues(alpha: 0.72)
                        : cs.onSurfaceVariant.withValues(alpha: isFocused ? 0.72 : 0.42),
                    height: 1.3,
                  ),
                ),
              ],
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
        ),
      );
  }
}
