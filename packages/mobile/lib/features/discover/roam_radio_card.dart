import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
import '../../core/roam/roam_controller.dart';
import '../../core/roam/roam_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../widgets/cover_art_image.dart';

/// Mobile 私人漫游 card ported from `packages/view-main/src/views/Discover/RoamRadio.svelte`,
/// styled in the B1「唱片月刊」editorial palette and placed at the top of Discover.
class RoamRadioCard extends ConsumerWidget {
  const RoamRadioCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final roam = ref.watch(roamControllerProvider);
    final controller = ref.read(roamControllerProvider.notifier);
    final services = ref.watch(mobileServicesProvider);

    final playerSnap = ref.watch(playerStateProvider).value ?? services.audioHandler.snapshot;
    final isRoamActive = playerSnap.isRoamActive;
    final currentTrack = playerSnap.currentTrack;
    final isPlaying = playerSnap.isPlaying;
    final currentReason =
        currentTrack != null ? roam.reasonByTrackId[currentTrack.id] : null;
    final currentTrackKey = currentTrack?.trackKey;
    final isLoved = currentTrackKey != null &&
        ref.watch(
          lovedTrackKeysProvider.select((keys) => keys.contains(currentTrackKey)),
        );

    final upcoming = <({int queueIndex, MusicTrack track})>[];
    if (isRoamActive && playerSnap.currentIndex >= 0) {
      for (var i = playerSnap.currentIndex + 1;
          i < playerSnap.queue.length && upcoming.length < 3;
          i++) {
        upcoming.add((queueIndex: i, track: playerSnap.queue[i]));
      }
    }

    final showColdStart =
        !isRoamActive && roam.profile != null && !roam.profile!.hasTasteHistory;
    final cs = Theme.of(context).colorScheme;
    final segmentMode = roam.mode == RoamMode.seed ? RoamMode.defaultMode : roam.mode;

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            cs.surfaceContainerLow,
            cs.primaryContainer.withValues(alpha: isRoamActive ? 0.55 : 0.36),
          ],
        ),
        borderRadius: BorderRadius.circular(24),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // ---- Header: M3 tonal 私人漫游 pill + M3 SegmentedButton ----
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                decoration: BoxDecoration(
                  color: cs.primaryContainer,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 7,
                      height: 7,
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        color: isRoamActive && isPlaying
                            ? cs.primary
                            : cs.primary.withValues(alpha: 0.5),
                      ),
                    ),
                    const SizedBox(width: 6),
                    Text(
                      '私人漫游',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: cs.onPrimaryContainer,
                      ),
                    ),
                  ],
                ),
              ),
              if (roam.degraded && isRoamActive) ...[
                const SizedBox(width: 6),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                  decoration: BoxDecoration(
                    color: cs.surfaceContainerHigh,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    '轻享推荐',
                    style: TextStyle(fontSize: 10.5, color: cs.onSurfaceVariant),
                  ),
                ),
              ],
              const Spacer(),
              SegmentedButton<RoamMode>(
                showSelectedIcon: false,
                style: ButtonStyle(
                  visualDensity: const VisualDensity(horizontal: -3, vertical: -3),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  padding: const WidgetStatePropertyAll(
                    EdgeInsets.symmetric(horizontal: 10, vertical: 0),
                  ),
                  side: WidgetStatePropertyAll(
                    BorderSide(color: cs.outlineVariant.withValues(alpha: 0.6)),
                  ),
                ),
                segments: const [
                  ButtonSegment(value: RoamMode.defaultMode, label: Text('默认')),
                  ButtonSegment(value: RoamMode.familiar, label: Text('熟悉')),
                  ButtonSegment(value: RoamMode.explore, label: Text('探索')),
                ],
                selected: {segmentMode},
                onSelectionChanged: roam.loading ? null : (s) => controller.switchMode(s.first),
              ),
            ],
          ),

          const SizedBox(height: 8),

          // ---- Subtitle (pivot notice / seed summary / local taste profile) ----
          _SubtitleLine(
            roam: roam,
            isRoamActive: isRoamActive,
          ),

          if (roam.error != null) ...[
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: context.skinTokens.errorWash,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: context.skinTokens.error.withValues(alpha: 0.28)),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      roam.error!,
                      style: TextStyle(fontSize: 11.5, color: context.skinTokens.error),
                    ),
                  ),
                  const SizedBox(width: 8),
                  GestureDetector(
                    onTap: () => controller.startRoam(),
                    child: Text(
                      '重试',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        color: context.skinTokens.accent,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 12),

          // ---- Main Hero Row: Cover + Track / Idle Copy ----
          Row(
            children: [
              _RoamCoverBadge(
                track: isRoamActive ? currentTrack : null,
                isPlaying: isRoamActive && isPlaying,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (isRoamActive && currentTrack != null) ...[
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              currentTrack.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: JournalTheme.displaySerif(
                                fontSize: 18,
                                color: context.skinTokens.ink,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        currentTrack.albumName.isNotEmpty
                            ? '${currentTrack.singer} · ${currentTrack.albumName}'
                            : currentTrack.singer,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12.5,
                          color: context.skinTokens.muted,
                        ),
                      ),
                      if (currentReason != null) ...[
                        const SizedBox(height: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: context.skinTokens.accent.withValues(alpha: 0.14),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            currentReason.label,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w600,
                              color: context.skinTokens.accent,
                            ),
                          ),
                        ),
                      ],
                    ] else ...[
                      Text(
                        '开启私人漫游',
                        style: JournalTheme.displaySerif(
                          fontSize: 19,
                          color: context.skinTokens.ink,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '按你的听歌品味，实时编排无限电台',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12.5,
                          height: 1.3,
                          color: context.skinTokens.muted,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ),

          const SizedBox(height: 12),

          // ---- Controls Row (always 1 clean horizontal row, zero orphan wraps) ----
          Row(
            children: [
              FilledButton.icon(
                style: FilledButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  minimumSize: const Size(0, 40),
                ),
                onPressed: roam.loading ? null : controller.toggleRoamPlay,
                icon: roam.loading
                    ? SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: cs.onPrimary,
                        ),
                      )
                    : Icon(
                        isRoamActive && isPlaying
                            ? Icons.pause_rounded
                            : Icons.play_arrow_rounded,
                        size: 20,
                      ),
                label: Text(
                  roam.loading
                      ? '选歌中…'
                      : (isRoamActive
                          ? (isPlaying ? '暂停漫游' : '继续漫游')
                          : '开始漫游'),
                ),
              ),
              const SizedBox(width: 8),
              if (isRoamActive) ...[
                IconButton.filledTonal(
                  tooltip: '下一首',
                  style: IconButton.styleFrom(
                    backgroundColor: cs.surfaceContainerLowest.withValues(alpha: 0.88),
                    foregroundColor: cs.onSurface,
                    minimumSize: const Size(38, 38),
                    padding: EdgeInsets.zero,
                  ),
                  icon: const Icon(Icons.skip_next_rounded, size: 20),
                  onPressed: controller.roamNext,
                ),
                const SizedBox(width: 6),
                IconButton.filledTonal(
                  tooltip: isLoved ? '已喜欢' : '红心喜欢',
                  style: IconButton.styleFrom(
                    backgroundColor: isLoved
                        ? cs.primaryContainer
                        : cs.surfaceContainerLowest.withValues(alpha: 0.88),
                    foregroundColor: isLoved ? cs.primary : cs.onSurface,
                    minimumSize: const Size(38, 38),
                    padding: EdgeInsets.zero,
                  ),
                  icon: Icon(
                    isLoved ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                    size: 19,
                  ),
                  onPressed: controller.roamLikeCurrent,
                ),
                const SizedBox(width: 6),
                IconButton.filledTonal(
                  tooltip: '不再推荐',
                  style: IconButton.styleFrom(
                    backgroundColor: cs.surfaceContainerLowest.withValues(alpha: 0.88),
                    foregroundColor: cs.onSurfaceVariant,
                    minimumSize: const Size(38, 38),
                    padding: EdgeInsets.zero,
                  ),
                  icon: const Icon(Icons.thumb_down_alt_outlined, size: 18),
                  onPressed: controller.roamDislikeCurrent,
                ),
                const SizedBox(width: 6),
                IconButton.filledTonal(
                  tooltip: '换一批',
                  style: IconButton.styleFrom(
                    backgroundColor: cs.surfaceContainerLowest.withValues(alpha: 0.88),
                    foregroundColor: cs.primary,
                    minimumSize: const Size(38, 38),
                    padding: EdgeInsets.zero,
                  ),
                  icon: const Icon(Icons.refresh_rounded, size: 19),
                  onPressed: roam.loading ? null : () => controller.startRoam(forceFresh: true),
                ),
              ] else if (currentTrack != null) ...[
                Flexible(
                  child: FilledButton.tonalIcon(
                    style: FilledButton.styleFrom(
                      backgroundColor: cs.surfaceContainerLowest.withValues(alpha: 0.9),
                      foregroundColor: cs.onSurface,
                      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                      minimumSize: const Size(0, 40),
                    ),
                    onPressed: roam.loading ? null : controller.roamFromCurrentTrack,
                    icon: Icon(Icons.radar_rounded, size: 17, color: cs.primary),
                    label: Text(
                      '从《${currentTrack.name}》漫游',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(fontSize: 13),
                    ),
                  ),
                ),
              ],
            ],
          ),

          // ---- Upcoming 3 tracks tonal inset (when Roam active) ----
          if (isRoamActive && upcoming.isNotEmpty) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.fromLTRB(12, 10, 12, 8),
              decoration: BoxDecoration(
                color: cs.surfaceContainerLowest.withValues(alpha: 0.72),
                borderRadius: BorderRadius.circular(16),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        '接下来播',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: cs.onSurfaceVariant,
                        ),
                      ),
                      const Spacer(),
                      if (roam.replenishing)
                        Text(
                          '后台补货中…',
                          style: TextStyle(fontSize: 11, color: cs.primary),
                        ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  ...upcoming.asMap().entries.map((entry) {
                    final idx = entry.key;
                    final item = entry.value;
                    final reason = roam.reasonByTrackId[item.track.id];
                    return InkWell(
                      onTap: () => services.audioHandler.skipToQueueItem(item.queueIndex),
                      borderRadius: BorderRadius.circular(10),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 5, horizontal: 4),
                        child: Row(
                          children: [
                            SizedBox(
                              width: 18,
                              child: Text(
                                '${idx + 1}',
                                style: JournalTheme.monoMeta(
                                  fontSize: 11,
                                  color: cs.onSurfaceVariant,
                                ),
                              ),
                            ),
                            Expanded(
                              child: Text(
                                '${item.track.name} - ${item.track.singer}',
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: TextStyle(
                                  fontSize: 12.5,
                                  color: cs.onSurface,
                                ),
                              ),
                            ),
                            if (reason != null) ...[
                              const SizedBox(width: 8),
                              ConstrainedBox(
                                constraints: const BoxConstraints(maxWidth: 112),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                                  decoration: BoxDecoration(
                                    color: cs.surfaceContainerHigh,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Text(
                                    reason.label,
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      fontSize: 10.5,
                                      color: cs.onSurfaceVariant,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    );
                  }),
                ],
              ),
            ),
          ],

          // ---- Cold-start M3 FilterChips (when no taste history yet) ----
          if (showColdStart) ...[
            const SizedBox(height: 14),
            Text(
              '选 1~4 个偏好风格（可选）',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w500,
                color: cs.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: roam.profile!.starterTags.map((tag) {
                final selected = roam.selectedColdTags.contains(tag);
                return FilterChip(
                  label: Text(tag),
                  selected: selected,
                  visualDensity: VisualDensity.compact,
                  materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  side: BorderSide.none,
                  backgroundColor: cs.surfaceContainerLowest.withValues(alpha: 0.85),
                  selectedColor: cs.primaryContainer,
                  checkmarkColor: cs.onPrimaryContainer,
                  labelStyle: TextStyle(
                    fontSize: 12,
                    fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                    color: selected ? cs.onPrimaryContainer : cs.onSurfaceVariant,
                  ),
                  onSelected: (_) => controller.toggleColdTag(tag),
                );
              }).toList(),
            ),
          ],
        ],
      ),
    );
  }
}

class _SubtitleLine extends StatelessWidget {
  const _SubtitleLine({
    required this.roam,
    required this.isRoamActive,
  });

  final RoamUiState roam;
  final bool isRoamActive;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    if (roam.pivotedNotice != null) {
      return Text(
        roam.pivotedNotice!,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
        style: TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w600,
          color: tokens.accent,
        ),
      );
    }

    String text;
    if (isRoamActive && roam.seedSummary.isNotEmpty) {
      text = roam.seedSummary;
    } else if (roam.profile != null && roam.profile!.hasTasteHistory) {
      final tags = roam.profile!.topTags.take(3).join(' · ');
      text = tags.isNotEmpty
          ? '已学习你常听的 ${roam.profile!.libraryCount} 首歌 · $tags'
          : '已学习你常听的 ${roam.profile!.libraryCount} 首歌';
    } else {
      text = '选择偏好风格或直接开启，越听越懂你';
    }

    return Text(
      text,
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
      style: TextStyle(fontSize: 11.5, color: tokens.muted),
    );
  }
}

class _RoamCoverBadge extends StatelessWidget {
  const _RoamCoverBadge({
    required this.track,
    required this.isPlaying,
  });

  final MusicTrack? track;
  final bool isPlaying;

  @override
  Widget build(BuildContext context) {
    if (track == null) {
      final tokens = context.skinTokens;
      final baseStart = Color.lerp(tokens.accent, tokens.paper, tokens.isDark ? 0.28 : 0.08)!;
      final baseMid = tokens.accentActive;
      final baseEnd = Color.lerp(tokens.accentActive, Colors.black, 0.36)!;
      return Container(
        width: 74,
        height: 74,
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topLeft,
            end: Alignment.bottomRight,
            colors: [baseStart, baseMid, baseEnd],
            stops: const [0.0, 0.55, 1.0],
          ),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: tokens.line.withValues(alpha: 0.45),
            width: 0.9,
          ),
          boxShadow: [
            BoxShadow(
              color: tokens.accent.withValues(alpha: 0.24),
              blurRadius: 12,
              offset: const Offset(0, 5),
            ),
          ],
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(13.2),
          child: CustomPaint(
            size: const Size(74, 74),
            painter: _RoamVinylEmblemPainter(),
          ),
        ),
      );
    }

    return Stack(
      clipBehavior: Clip.none,
      children: [
        CoverArtImage(
          url: track!.picUrl,
          width: 74,
          height: 74,
          borderRadius: 12,
          iconSize: 30,
        ),
        if (isPlaying)
          Positioned(
            right: -4,
            bottom: -4,
            child: Container(
              width: 22,
              height: 22,
              decoration: BoxDecoration(
                color: context.skinTokens.accent,
                shape: BoxShape.circle,
                border: Border.all(color: context.skinTokens.surface, width: 2),
              ),
              child: Icon(
                Icons.graphic_eq_rounded,
                size: 12,
                color: context.skinTokens.accentInk,
              ),
            ),
          ),
      ],
    );
  }
}

class _RoamVinylEmblemPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;

    // 1. Subtle warm radial spotlight in top-left corner
    final glowPaint = Paint()
      ..shader = RadialGradient(
        center: const Alignment(-0.75, -0.75),
        radius: 1.05,
        colors: [
          const Color(0x38FFEAD8),
          const Color(0x00FFEAD8),
        ],
      ).createShader(Rect.fromLTWH(0, 0, w, h));
    canvas.drawRect(Rect.fromLTWH(0, 0, w, h), glowPaint);

    // 2. Subtle radiating Roam signal waves at top-left
    final waveOrigin = Offset(w * 0.16, h * 0.18);
    for (var i = 0; i < 2; i++) {
      final r = w * (0.14 + i * 0.10);
      final wavePaint = Paint()
        ..color = Color.fromRGBO(255, 241, 224, i == 0 ? 0.42 : 0.22)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.35
        ..strokeCap = StrokeCap.round;
      canvas.drawArc(
        Rect.fromCircle(center: waveOrigin, radius: r),
        -0.12,
        math.pi * 0.46,
        false,
        wavePaint,
      );
    }

    // 3. Vinyl record disc (slightly offset down-left to give turntable composition)
    final discCenter = Offset(w * 0.44, h * 0.56);
    final discRadius = w * 0.34;

    // Soft drop shadow beneath disc
    canvas.drawCircle(
      discCenter + const Offset(0, 2.2),
      discRadius,
      Paint()
        ..color = const Color(0x521F0910)
        ..maskFilter = const MaskFilter.blur(BlurStyle.normal, 4),
    );

    // Disc body gradient
    final discPaint = Paint()
      ..shader = RadialGradient(
        center: const Alignment(-0.25, -0.25),
        radius: 1.0,
        colors: const [
          Color(0xFF3A272D),
          Color(0xFF211519),
          Color(0xFF160E11),
        ],
        stops: const [0.0, 0.58, 1.0],
      ).createShader(Rect.fromCircle(center: discCenter, radius: discRadius));
    canvas.drawCircle(discCenter, discRadius, discPaint);

    // Outer subtle rim highlight
    canvas.drawCircle(
      discCenter,
      discRadius - 0.5,
      Paint()
        ..color = const Color(0x38FFF1E2)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 0.85,
    );

    // Concentric vinyl grooves
    final groovePaint = Paint()
      ..color = const Color(0x1CFFF1E2)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 0.7;
    for (final factor in const [0.84, 0.71, 0.58]) {
      canvas.drawCircle(discCenter, discRadius * factor, groovePaint);
    }

    // Dual opposite specular vinyl sheen arcs
    final sheenPaint = Paint()
      ..color = const Color(0x3BFFEAD5)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.6
      ..strokeCap = StrokeCap.round;
    final sheenRect = Rect.fromCircle(center: discCenter, radius: discRadius * 0.76);
    canvas.drawArc(sheenRect, -math.pi * 0.78, math.pi * 0.24, false, sheenPaint);
    canvas.drawArc(sheenRect, math.pi * 0.22, math.pi * 0.24, false, sheenPaint);

    // Warm champagne-ivory center label
    final labelRadius = discRadius * 0.42;
    final labelPaint = Paint()
      ..shader = const LinearGradient(
        begin: Alignment.topLeft,
        end: Alignment.bottomRight,
        colors: [Color(0xFFFDF1E1), Color(0xFFE3C099)],
      ).createShader(Rect.fromCircle(center: discCenter, radius: labelRadius));
    canvas.drawCircle(discCenter, labelRadius, labelPaint);

    // Burgundy inner accent ring on label
    canvas.drawCircle(
      discCenter,
      labelRadius * 0.74,
      Paint()
        ..color = const Color(0x99883449)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.0,
    );

    // Tiny center spindle hole
    canvas.drawCircle(discCenter, labelRadius * 0.25, Paint()..color = const Color(0xFF471825));

    // 4. Minimalist champagne-gold turntable tonearm (top-right pivot resting onto disc)
    final pivot = Offset(w * 0.80, h * 0.23);
    final elbow = Offset(w * 0.78, h * 0.48);
    final tip = Offset(w * 0.68, h * 0.60);

    // Pivot outer base
    canvas.drawCircle(
      pivot,
      4.8,
      Paint()..color = const Color(0x3DFFF2E2),
    );
    canvas.drawCircle(
      pivot,
      3.1,
      Paint()..color = const Color(0xFFF3DEC4),
    );

    // Arm rod
    final armPath = Path()
      ..moveTo(pivot.dx, pivot.dy)
      ..lineTo(elbow.dx, elbow.dy)
      ..lineTo(tip.dx, tip.dy);
    canvas.drawPath(
      armPath,
      Paint()
        ..color = const Color(0xFFF5E3CC)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2.0
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );

    // Tiny stylus head
    canvas.drawCircle(
      tip,
      2.3,
      Paint()..color = const Color(0xFFFFF6EB),
    );
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}
