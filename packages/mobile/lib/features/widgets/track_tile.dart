import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_models.dart';
import '../../core/models/music_models.dart';
import '../../core/utils/cover_url_utils.dart';
import '../../theme/journal_theme.dart';
import '../downloads/download_quality_sheet.dart';
import 'add_to_playlist_sheet.dart';
import 'cover_art_image.dart';

/// Material Design 3 track list row with borderless tonal active highlight and M3 bottom sheet menu.
class TrackTile extends ConsumerWidget {
  const TrackTile({
    super.key,
    required this.track,
    required this.onTap,
    this.index,
    this.isActive = false,
    this.trailingAction,
  });

  final MusicTrack track;
  final VoidCallback onTap;
  final int? index;
  final bool isActive;
  final Widget? trailingAction;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final services = ref.read(mobileServicesProvider);
    final trackKey = track.trackKey;
    final isLoved = ref.watch(
      lovedTrackKeysProvider.select((keys) => keys.contains(trackKey)),
    );
    final downloaded = ref.watch(downloadedTrackSummaryProvider(trackKey));
    final localCover = localDownloadCoverPathForSummary(services, downloaded);
    final cs = Theme.of(context).colorScheme;

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 2),
      child: Material(
        color: isActive ? cs.secondaryContainer.withValues(alpha: 0.55) : Colors.transparent,
        borderRadius: BorderRadius.circular(14),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTapDown: (_) => services.resolver.speculativeTouchWarm(track),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
            child: Row(
              children: [
                if (index != null)
                  SizedBox(
                    width: 28,
                    child: Text(
                      '${index! + 1}'.padLeft(2, '0'),
                      style: JournalTheme.monoMeta(
                        fontSize: 12,
                        color: isActive ? cs.primary : cs.onSurfaceVariant,
                        fontWeight: isActive ? FontWeight.w700 : FontWeight.w500,
                      ),
                    ),
                  ),
                TrackCoverArt(
                  track: track,
                  localFilePath: localCover,
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  iconSize: 20,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        track.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 14.5,
                          fontWeight: isActive ? FontWeight.w700 : FontWeight.w500,
                          color: isActive ? cs.primary : cs.onSurface,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Row(
                        children: [
                          if (downloaded != null) ...[
                            Icon(
                              Icons.download_done_rounded,
                              size: 13.5,
                              color: cs.primary,
                            ),
                            const SizedBox(width: 3),
                          ],
                          Expanded(
                            child: Text(
                              [
                                track.singer,
                                if (track.albumName.isNotEmpty) track.albumName,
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
                if (track.interval != null) ...[
                  const SizedBox(width: 8),
                  Text(track.interval!, style: JournalTheme.monoMeta(fontSize: 11.5)),
                ],
                IconButton(
                  visualDensity: VisualDensity.compact,
                  icon: Icon(
                    isLoved ? Icons.favorite_rounded : Icons.favorite_border_rounded,
                    size: 20,
                    color: isLoved ? cs.primary : cs.onSurfaceVariant,
                  ),
                  onPressed: () {
                    ref.read(lovedTrackKeysProvider.notifier).toggleLove(track);
                  },
                ),
                if (trailingAction != null)
                  trailingAction!
                else
                  IconButton(
                    visualDensity: VisualDensity.compact,
                    icon: Icon(Icons.more_vert_rounded, size: 20, color: cs.onSurfaceVariant),
                    onPressed: () => _showTrackMenu(context, ref, downloaded, localCover),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _showTrackMenu(
    BuildContext context,
    WidgetRef ref,
    DownloadedTrackSummary? downloaded,
    String? localCover,
  ) {
    final services = ref.read(mobileServicesProvider);
    final cs = Theme.of(context).colorScheme;

    showModalBottomSheet<void>(
      context: context,
      builder: (ctx) {
        return SafeArea(
          top: false,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                leading: TrackCoverArt(
                  track: track,
                  localFilePath: localCover,
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  iconSize: 20,
                ),
                title: Text(
                  track.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
                subtitle: Text(track.singer, maxLines: 1, overflow: TextOverflow.ellipsis),
              ),
              const Divider(),
              ListTile(
                leading: Icon(Icons.queue_music_rounded, color: cs.primary),
                title: const Text('下一首播放'),
                onTap: () {
                  services.audioHandler.addToQueueNext(track);
                  Navigator.pop(ctx);
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(content: Text('已加入下一首播放')),
                  );
                },
              ),
              ListTile(
                leading: Icon(
                  downloaded != null
                      ? Icons.download_done_rounded
                      : Icons.download_rounded,
                  color: downloaded != null ? cs.primary : cs.onSurface,
                ),
                title: Text(
                  downloaded != null
                      ? '已下载 · ${formatDownloadQualityBadge(downloaded.actualQuality)} / 切换音质'
                      : '下载',
                ),
                onTap: () {
                  Navigator.pop(ctx);
                  DownloadQualitySheet.showForTrack(context, ref, track);
                },
              ),
              ListTile(
                leading: Icon(Icons.playlist_add_rounded, color: cs.onSurface),
                title: const Text('添加到我的歌单'),
                onTap: () {
                  Navigator.pop(ctx);
                  AddToPlaylistSheet.open(context, track);
                },
              ),
              const SizedBox(height: 8),
            ],
          ),
        );
      },
    );
  }
}

/// Renders a track's cover art and lazily hydrates missing/invalid cover URLs
/// via [TrackResolver.hydrateTrackCover] without affecting rows that already
/// carry a valid cover or offline cover file.
class TrackCoverArt extends ConsumerStatefulWidget {
  const TrackCoverArt({
    super.key,
    required this.track,
    this.localFilePath,
    required this.width,
    required this.height,
    required this.borderRadius,
    required this.iconSize,
    this.thumbnailSize = 400,
  });

  final MusicTrack track;
  final String? localFilePath;
  final double width;
  final double height;
  final double borderRadius;
  final double iconSize;
  final int thumbnailSize;

  @override
  ConsumerState<TrackCoverArt> createState() => _TrackCoverArtState();
}

class _TrackCoverArtState extends ConsumerState<TrackCoverArt> {
  String? _hydratedUrl;

  @override
  void initState() {
    super.initState();
    _maybeHydrate();
  }

  @override
  void didUpdateWidget(covariant TrackCoverArt oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.track.trackKey != widget.track.trackKey ||
        oldWidget.track.picUrl != widget.track.picUrl ||
        oldWidget.localFilePath != widget.localFilePath) {
      _hydratedUrl = null;
      _maybeHydrate();
    }
  }

  void _maybeHydrate() {
    if (widget.localFilePath != null && widget.localFilePath!.trim().isNotEmpty) {
      return;
    }
    if (CoverUrlUtils.normalizeUrl(widget.track.picUrl) != null) {
      return;
    }
    final resolver = ref.read(mobileServicesProvider).resolver;
    final trackKey = widget.track.trackKey;
    final cached = resolver.peekHydratedCoverUrl(trackKey);
    if (cached != null) {
      _hydratedUrl = cached;
      return;
    }
    unawaited(
      resolver.hydrateTrackCover(widget.track).then((url) {
        if (!mounted || widget.track.trackKey != trackKey) return;
        if (url != null && url != _hydratedUrl) {
          setState(() {
            _hydratedUrl = url;
          });
        }
      }),
    );
  }

  @override
  Widget build(BuildContext context) {
    final effectiveUrl = CoverUrlUtils.normalizeUrl(widget.track.picUrl) != null
        ? widget.track.picUrl
        : _hydratedUrl;
    return CoverArtImage(
      url: effectiveUrl,
      localFilePath: widget.localFilePath,
      width: widget.width,
      height: widget.height,
      borderRadius: widget.borderRadius,
      iconSize: widget.iconSize,
      thumbnailSize: widget.thumbnailSize,
    );
  }
}
