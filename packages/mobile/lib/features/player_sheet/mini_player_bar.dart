import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_models.dart';
import '../../theme/app_skin.dart';
import '../downloads/download_quality_sheet.dart';
import '../widgets/cover_art_image.dart';
import 'play_detail_sheet.dart';
import 'queue_drawer.dart';

/// Material Design 3 floating tonal mini-player card positioned above NavigationBar.
class MiniPlayerBar extends ConsumerWidget {
  const MiniPlayerBar({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(downloadOverviewProvider);
    final snap = ref.watch(playerStateProvider).asData?.value;
    final track = snap?.currentTrack;
    if (snap == null || track == null) return const SizedBox.shrink();

    final services = ref.read(mobileServicesProvider);
    final handler = services.audioHandler;
    final downloaded = services.downloadStore.getDownloadedTrack(buildTrackKey(track));
    final cs = Theme.of(context).colorScheme;
    final tokens = context.skinTokens;
    final isIndeterminate = snap.resolveStatus.stage == 'resolving' ||
        snap.resolveStatus.stage == 'resolving_primary' ||
        snap.resolveStatus.stage == 'resolving_alternatives';

    return Container(
      color: tokens.hasBackdrop ? Colors.transparent : cs.surface,
      padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
      child: GestureDetector(
        onVerticalDragEnd: (details) {
          if ((details.primaryVelocity ?? 0) < -180) {
            PlayDetailSheet.open(context);
          }
        },
        child: Material(
          color: tokens.hasBackdrop
              ? tokens.surface.withValues(alpha: tokens.barOpacity)
              : cs.surfaceContainerHigh,
          elevation: 2,
          shadowColor: cs.shadow.withValues(alpha: 0.14),
          borderRadius: BorderRadius.circular(20),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: () => PlayDetailSheet.open(context),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(10, 8, 8, 8),
                  child: Row(
                    children: [
                      CoverArtImage(
                        url: track.picUrl,
                        localFilePath: localDownloadCoverPath(services, downloaded),
                        width: 44,
                        height: 44,
                        borderRadius: 12,
                        iconSize: 20,
                        thumbnailSize: 200,
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              track.name,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: cs.onSurface,
                              ),
                            ),
                            const SizedBox(height: 1),
                            Text(
                              _subtitleText(
                                track.singer,
                                snap.resolveStatus.stage,
                                snap.resolveStatus.sourceName,
                                snap.resolveStatus.fromCache,
                                snap.resolveStatus.error,
                              ),
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                color: _isActiveStatus(snap.resolveStatus.stage)
                                    ? cs.primary
                                    : cs.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 6),
                      IconButton.filledTonal(
                        style: IconButton.styleFrom(
                          backgroundColor: cs.primaryContainer,
                          foregroundColor: cs.onPrimaryContainer,
                          minimumSize: const Size(40, 40),
                        ),
                        icon: Icon(
                          snap.isPlaying ? Icons.pause_rounded : Icons.play_arrow_rounded,
                          size: 22,
                        ),
                        onPressed: () => snap.isPlaying ? handler.pause() : handler.play(),
                      ),
                      IconButton(
                        icon: Icon(
                          Icons.queue_music_rounded,
                          color: cs.onSurfaceVariant,
                          size: 22,
                        ),
                        onPressed: () => QueueDrawer.open(context),
                      ),
                    ],
                  ),
                ),
                // Crisp M3 linear progress indicator isolated to its own ConsumerWidget
                _MiniPlayerProgressBar(isIndeterminate: isIndeterminate),
              ],
            ),
          ),
        ),
      ),
    );
  }

  bool _isActiveStatus(String stage) =>
      stage == 'resolving' ||
      stage == 'resolving_primary' ||
      stage == 'resolving_alternatives' ||
      stage == 'buffering' ||
      stage == 'error';

  String _subtitleText(
    String singer,
    String stage,
    String? sourceName,
    bool fromCache,
    String? error,
  ) {
    switch (stage) {
      case 'resolving':
      case 'resolving_primary':
        return '解析主音源中...';
      case 'resolving_alternatives':
        return '跨平台寻找替代源中...';
      case 'buffering':
        return fromCache ? '缓存播放中...' : '缓冲播放中...';
      case 'error':
        return error ?? '播放失败 · 点击重试或切歌';
      default:
        return sourceName != null ? '$singer · $sourceName' : singer;
    }
  }
}

class _MiniPlayerProgressBar extends ConsumerWidget {
  const _MiniPlayerProgressBar({required this.isIndeterminate});

  final bool isIndeterminate;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final cs = Theme.of(context).colorScheme;
    if (isIndeterminate) {
      return LinearProgressIndicator(
        value: null,
        minHeight: 2.5,
        backgroundColor: cs.surfaceContainerHighest,
        valueColor: AlwaysStoppedAnimation<Color>(cs.primary),
      );
    }
    final prog = ref.watch(playerProgressProvider).asData?.value;
    final durMs = prog?.duration.inMilliseconds ?? 0;
    final posMs = prog?.position.inMilliseconds ?? 0;
    final progress = durMs > 0 ? (posMs / durMs).clamp(0.0, 1.0) : 0.0;
    return LinearProgressIndicator(
      value: progress,
      minHeight: 2.5,
      backgroundColor: cs.surfaceContainerHighest,
      valueColor: AlwaysStoppedAnimation<Color>(cs.primary),
    );
  }
}
