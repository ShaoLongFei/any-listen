import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/download/download_models.dart';
import '../../core/download/download_service.dart';
import '../../core/errors/friendly_error.dart';
import '../../core/models/music_models.dart';
import '../../core/net/network_probe.dart';
import '../../theme/journal_theme.dart';
import '../widgets/cover_art_image.dart';

/// Compact quality badge text for downloaded tracks (e.g. `128k`, `320k`, `FLAC`, `Hi-Res`).
String formatDownloadQualityBadge(String quality) {
  switch (quality.trim().toLowerCase()) {
    case '128k':
      return '128k';
    case '320k':
      return '320k';
    case 'flac':
      return 'FLAC';
    case 'flac24bit':
      return 'Hi-Res';
    default:
      final normalized = quality.trim().toLowerCase();
      return kQualityLabels[normalized] ?? quality.toUpperCase();
  }
}

/// Resolves a local downloaded cover path from a [coverFileKey], or `null`.
String? localDownloadCoverPathForKey(
  MobileAppServices services,
  String? coverFileKey,
) {
  if (coverFileKey == null || coverFileKey.isEmpty) return null;
  try {
    return services.downloadStore.coverFileFor(coverFileKey).path;
  } catch (_) {
    return null;
  }
}

/// Resolves the local downloaded cover file path from a reactive [DownloadedTrackSummary].
String? localDownloadCoverPathForSummary(
  MobileAppServices services,
  DownloadedTrackSummary? summary,
) =>
    localDownloadCoverPathForKey(services, summary?.coverFileKey);

/// Resolves the local downloaded cover file path when present, or `null` otherwise.
String? localDownloadCoverPath(
  MobileAppServices services,
  DownloadedTrackRecord? record,
) =>
    localDownloadCoverPathForKey(services, record?.coverFileKey);

class _QualityOption {
  const _QualityOption({
    required this.id,
    required this.label,
    required this.shortLabel,
    required this.subtitle,
  });

  final String id;
  final String label;
  final String shortLabel;
  final String subtitle;
}

const List<_QualityOption> _kQualityOptions = [
  _QualityOption(
    id: '128k',
    label: '128k（标准音质）',
    shortLabel: '标准音质',
    subtitle: 'MP3 · 节省存储空间',
  ),
  _QualityOption(
    id: '320k',
    label: '320k（高品音质）',
    shortLabel: '高品音质',
    subtitle: 'MP3 · 均衡清晰听感',
  ),
  _QualityOption(
    id: 'flac',
    label: 'FLAC（无损音质）',
    shortLabel: '无损音质',
    subtitle: 'FLAC · CD 级无损细节',
  ),
  _QualityOption(
    id: 'flac24bit',
    label: 'FLAC 24bit（Hi-Res 母带）',
    shortLabel: 'Hi-Res 母带',
    subtitle: 'FLAC 24bit · 更高采样精度',
  ),
];

const Set<String> _kTransientPlaylistIds = {'default', 'last_played'};

/// Material 3 BottomSheet for selecting offline download quality for a single
/// track or a playlist/chart collection, with cellular warning under `wifiOnly`
/// and upgrade/disable-sync controls for auto-synced user playlists.
class DownloadQualitySheet extends ConsumerStatefulWidget {
  const DownloadQualitySheet._({
    this.track,
    this.collectionMeta,
    this.tracks = const [],
    this.isUserPlaylist = false,
  });

  final MusicTrack? track;
  final DownloadCollectionMeta? collectionMeta;
  final List<MusicTrack> tracks;
  final bool isUserPlaylist;

  bool get isCollection => collectionMeta != null;

  static Future<void> showForTrack(
    BuildContext context,
    WidgetRef ref,
    MusicTrack track,
  ) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => DownloadQualitySheet._(track: track),
    );
  }

  static Future<void> showForCollection(
    BuildContext context,
    WidgetRef ref, {
    required DownloadCollectionMeta collectionMeta,
    required List<MusicTrack> tracks,
    required bool isUserPlaylist,
  }) async {
    if (isUserPlaylist &&
        _kTransientPlaylistIds.contains(collectionMeta.sourceListId)) {
      return;
    }
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => DownloadQualitySheet._(
        collectionMeta: collectionMeta,
        tracks: tracks,
        isUserPlaylist: isUserPlaylist,
      ),
    );
  }

  @override
  ConsumerState<DownloadQualitySheet> createState() =>
      _DownloadQualitySheetState();
}

class _DownloadQualitySheetState extends ConsumerState<DownloadQualitySheet> {
  late String _selectedQuality;
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    final services = ref.read(mobileServicesProvider);
    final existingCol = widget.collectionMeta != null
        ? services.downloadStore.getCollection(widget.collectionMeta!.collectionId)
        : null;
    final pref = services.db.getSetting('preferred_quality')?.trim().toLowerCase();
    final colPref = existingCol?.preferredQuality.trim().toLowerCase();

    if (colPref != null && kDownloadableQualities.contains(colPref)) {
      _selectedQuality = colPref;
    } else if (pref != null && kDownloadableQualities.contains(pref)) {
      _selectedQuality = pref;
    } else {
      _selectedQuality = '128k';
    }
  }

  bool _audioFileExists(MobileAppServices services, String audioFileKey) {
    if (audioFileKey.isEmpty) return false;
    try {
      final file = services.downloadStore.audioFileFor(audioFileKey);
      return file.existsSync() && file.lengthSync() > 0;
    } catch (_) {
      return false;
    }
  }

  List<MusicTrack> _dedupTracks(List<MusicTrack> input) {
    final seen = <String>{};
    final result = <MusicTrack>[];
    for (final track in input) {
      if (seen.add(buildTrackKey(track))) {
        result.add(track);
      }
    }
    return result;
  }

  bool _isWifiRestricted(NetworkProbeSnapshot snap) {
    return snap.transport == NetworkTransport.cellular ||
        snap.transport == NetworkTransport.offline ||
        snap.isMetered;
  }

  ({int reusableCount, int upgradeCount, int newDownloadCount})
      _collectionCounts(
    MobileAppServices services,
    List<MusicTrack> uniqueTracks,
    String quality,
  ) {
    var reusableCount = 0;
    var upgradeCount = 0;
    final selectedRank = downloadQualityRank(quality);
    for (final track in uniqueTracks) {
      final rec =
          services.downloadStore.getDownloadedTrack(buildTrackKey(track));
      if (rec == null || !_audioFileExists(services, rec.audioFileKey)) {
        continue;
      }
      if (downloadQualityRank(rec.actualQuality) >= selectedRank) {
        reusableCount++;
      } else {
        upgradeCount++;
      }
    }
    final newDownloadCount = (uniqueTracks.length - reusableCount - upgradeCount)
        .clamp(0, uniqueTracks.length);
    return (
      reusableCount: reusableCount,
      upgradeCount: upgradeCount,
      newDownloadCount: newDownloadCount,
    );
  }

  Future<void> _submit({required bool allowCellular}) async {
    if (_submitting) return;
    setState(() => _submitting = true);
    final services = ref.read(mobileServicesProvider);
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    final wifiRestricted = services.downloadService.wifiOnlyEnabled &&
        _isWifiRestricted(services.networkProbe.snapshot) &&
        !allowCellular;

    try {
      if (widget.isCollection) {
        final meta = widget.collectionMeta!;
        final existingCol =
            services.downloadStore.getCollection(meta.collectionId);
        final uniqueTracks = _dedupTracks(widget.tracks);
        final counts = _collectionCounts(services, uniqueTracks, _selectedQuality);
        final needsNetwork =
            counts.newDownloadCount > 0 || counts.upgradeCount > 0;
        final isRaisingQuality = existingCol != null &&
            widget.isUserPlaylist &&
            downloadQualityRank(_selectedQuality) >
                downloadQualityRank(existingCol.preferredQuality);

        if (isRaisingQuality) {
          await services.downloadService.upgradeCollectionQuality(
            meta.collectionId,
            _selectedQuality,
            allowCellular: allowCellular,
          );
        } else {
          await services.downloadService.enqueueCollection(
            meta,
            uniqueTracks,
            _selectedQuality,
            autoSync: widget.isUserPlaylist,
            allowCellular: allowCellular,
          );
        }

        if (!mounted) return;
        navigator.pop();
        final notice = (wifiRestricted && needsNetwork)
            ? '已加入队列，等待连接 Wi-Fi 后自动下载'
            : isRaisingQuality
                ? '已开始升级并同步「${meta.name}」'
                : '已加入离线下载（${meta.name}）';
        messenger
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(notice)));
        return;
      }

      final track = widget.track!;
      final existing = services.downloadStore.getDownloadedTrack(
        buildTrackKey(track),
      );
      final existingValid =
          existing != null && _audioFileExists(services, existing.audioFileKey);
      final alreadySatisfied = existingValid &&
          downloadQualityRank(existing.actualQuality) >=
              downloadQualityRank(_selectedQuality);
      final alreadySatisfiedSingle = alreadySatisfied && existing.isSingle;

      if (alreadySatisfiedSingle) {
        if (!mounted) return;
        navigator.pop();
        messenger
          ..hideCurrentSnackBar()
          ..showSnackBar(
            SnackBar(
              content: Text(
                '已下载 ${formatDownloadQualityBadge(existing.actualQuality)}，无需重复下载',
              ),
            ),
          );
        return;
      }

      await services.downloadService.enqueueTracks(
        [track],
        _selectedQuality,
        allowCellular: allowCellular,
      );
      if (!mounted) return;
      navigator.pop();
      final shortLabel = _kQualityOptions
          .firstWhere((o) => o.id == _selectedQuality, orElse: () => _kQualityOptions.first)
          .shortLabel;
      final notice = (wifiRestricted && !alreadySatisfied)
          ? '已加入队列，等待连接 Wi-Fi 后自动下载'
          : alreadySatisfied
              ? '已加入单曲离线列表（免重复下载）'
              : '已加入下载队列（$shortLabel）';
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(notice)));
    } catch (e) {
      if (!mounted) return;
      final msg = FriendlyError.report(
        e,
        scope: 'downloads',
        db: services.db,
        fallback: '加入下载队列失败，请稍后重试',
      );
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(msg)));
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  Future<void> _confirmDisableSync(DownloadCollectionMeta meta) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogCtx) => AlertDialog(
        title: const Text('关闭离线同步'),
        content: Text(
          '确定关闭「${meta.name}」的离线同步？仅清理未被其他歌单或单曲引用的离线文件。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogCtx, false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: Theme.of(dialogCtx).colorScheme.error,
              foregroundColor: Theme.of(dialogCtx).colorScheme.onError,
            ),
            onPressed: () => Navigator.pop(dialogCtx, true),
            child: const Text('确定关闭'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    setState(() => _submitting = true);
    final services = ref.read(mobileServicesProvider);
    final messenger = ScaffoldMessenger.of(context);
    final navigator = Navigator.of(context);
    try {
      final freed =
          await services.downloadService.removeCollection(meta.collectionId);
      if (!mounted) return;
      navigator.pop();
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            freed > 0 ? '已关闭离线同步，释放 $freed 个无引用文件' : '已关闭离线同步',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      final msg = FriendlyError.report(
        e,
        scope: 'downloads',
        db: services.db,
        fallback: '关闭离线同步失败，请稍后重试',
      );
      messenger
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text(msg)));
    } finally {
      if (mounted) {
        setState(() => _submitting = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final services = ref.read(mobileServicesProvider);
    // Watch overview & network probe reactively with synchronous snapshot fallback.
    ref.watch(downloadOverviewProvider);
    final networkSnap =
        ref.watch(networkProbeSnapshotProvider).asData?.value ??
            services.networkProbe.snapshot;
    final cs = Theme.of(context).colorScheme;

    final meta = widget.collectionMeta;
    final existingCol = meta != null
        ? services.downloadStore.getCollection(meta.collectionId)
        : null;
    final isSyncedUserPlaylist = existingCol != null && widget.isUserPlaylist;
    final isRaisingQuality = isSyncedUserPlaylist &&
        downloadQualityRank(_selectedQuality) >
            downloadQualityRank(existingCol.preferredQuality);

    final uniqueTracks =
        widget.isCollection ? _dedupTracks(widget.tracks) : const <MusicTrack>[];
    final counts = widget.isCollection
        ? _collectionCounts(services, uniqueTracks, _selectedQuality)
        : (reusableCount: 0, upgradeCount: 0, newDownloadCount: 0);
    final reusableCount = counts.reusableCount;
    final upgradeCount = counts.upgradeCount;
    final newDownloadCount = counts.newDownloadCount;

    final singleTrack = widget.track;
    final existingTrack = singleTrack != null
        ? ref.watch(downloadedTrackSummaryProvider(singleTrack.trackKey))
        : null;
    final existingTrackValid = existingTrack != null &&
        _audioFileExists(services, existingTrack.audioFileKey);
    final singleWillUpgrade = existingTrackValid &&
        downloadQualityRank(_selectedQuality) >
            downloadQualityRank(existingTrack.actualQuality);
    final singleAlreadySatisfied = existingTrackValid &&
        downloadQualityRank(existingTrack.actualQuality) >=
            downloadQualityRank(_selectedQuality);

    final needsNetworkDownload = widget.isCollection
        ? (newDownloadCount > 0 || upgradeCount > 0)
        : !singleAlreadySatisfied;
    final isCellularTransport =
        networkSnap.transport == NetworkTransport.cellular;
    final isOfflineTransport =
        networkSnap.transport == NetworkTransport.offline;
    final isMeteredOrCellular =
        isCellularTransport || networkSnap.isMetered;
    final showMeteredPrompt = services.downloadService.wifiOnlyEnabled &&
        needsNetworkDownload &&
        isMeteredOrCellular;
    final showOfflineNotice = services.downloadService.wifiOnlyEnabled &&
        needsNetworkDownload &&
        isOfflineTransport;

    final canSubmit = !_submitting &&
        (widget.isCollection
            ? (uniqueTracks.isNotEmpty || widget.isUserPlaylist)
            : true);

    String primaryLabel;
    if (widget.isCollection) {
      if (isRaisingQuality) {
        primaryLabel = '确认升级并同步';
      } else if (isSyncedUserPlaylist) {
        primaryLabel = '保存并同步新增';
      } else if (existingCol != null) {
        primaryLabel = '重新校验并下载';
      } else if (widget.isUserPlaylist) {
        primaryLabel = '开启离线同步并下载';
      } else {
        primaryLabel =
            uniqueTracks.isNotEmpty ? '开始下载 (${uniqueTracks.length} 首)' : '开始下载';
      }
    } else if (singleAlreadySatisfied && existingTrack.isSingle) {
      primaryLabel = '已下载 ${formatDownloadQualityBadge(existingTrack.actualQuality)}';
    } else if (singleAlreadySatisfied && !existingTrack.isSingle) {
      primaryLabel = '加入单曲离线列表（免重复下载）';
    } else if (singleWillUpgrade) {
      primaryLabel = '升级并下载';
    } else {
      primaryLabel = '开始下载';
    }

    return SafeArea(
      top: false,
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Header
            Row(
              children: [
                if (widget.isCollection)
                  CoverArtImage(
                    url: meta!.coverUrl,
                    localFilePath: existingCol?.coverFileKey != null
                        ? (() {
                            try {
                              return services.downloadStore
                                  .coverFileFor(existingCol!.coverFileKey!)
                                  .path;
                            } catch (_) {
                              return null;
                            }
                          })()
                        : null,
                    width: 48,
                    height: 48,
                    borderRadius: 12,
                    iconSize: 22,
                  )
                else
                  CoverArtImage(
                    url: singleTrack!.picUrl,
                    localFilePath:
                        localDownloadCoverPathForSummary(services, existingTrack),
                    width: 48,
                    height: 48,
                    borderRadius: 12,
                    iconSize: 22,
                  ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        widget.isCollection
                            ? (isSyncedUserPlaylist ? '管理歌单离线同步' : '下载歌单')
                            : (existingTrackValid ? '切换离线音质' : '下载单曲'),
                        style: JournalTheme.displaySerif(fontSize: 18),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        widget.isCollection
                            ? meta!.name
                            : '${singleTrack!.name} · ${singleTrack.singer}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12.5,
                          color: cs.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 14),

            // Summary banner
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              decoration: BoxDecoration(
                color: cs.surfaceContainerLow,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  if (widget.isCollection) ...[
                    Text(
                      newDownloadCount > 0
                          ? '共 ${uniqueTracks.length} 首 · 可直接复用 $reusableCount 首 · 需下载 $newDownloadCount 首'
                          : '共 ${uniqueTracks.length} 首 · 可直接复用 $reusableCount 首',
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: cs.onSurface,
                      ),
                    ),
                    if (isRaisingQuality && upgradeCount > 0) ...[
                      const SizedBox(height: 4),
                      Text(
                        '将升级已有 $upgradeCount 首低音质曲目',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: cs.primary,
                        ),
                      ),
                    ],
                    if (widget.isUserPlaylist) ...[
                      const SizedBox(height: 4),
                      Text(
                        isSyncedUserPlaylist
                            ? '已开启自动同步：歌单增删曲目将自动更新离线文件'
                            : '开启后，向此歌单添加或移除曲目将自动同步离线文件',
                        style: TextStyle(
                          fontSize: 12,
                          color: cs.onSurfaceVariant,
                        ),
                      ),
                    ],
                  ] else ...[
                    Text(
                      existingTrackValid
                          ? singleWillUpgrade
                              ? '当前已下载 ${formatDownloadQualityBadge(existingTrack.actualQuality)}，将升级至更高音质（失败时保留原文件）'
                              : '当前已下载 ${formatDownloadQualityBadge(existingTrack.actualQuality)}，可直接复用现有文件'
                          : '选择离线下载音质',
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: existingTrackValid ? cs.primary : cs.onSurface,
                      ),
                    ),
                  ],
                  const SizedBox(height: 4),
                  Text(
                    '若目标音质全音源不可用，将自动下载最高可用音质',
                    style: TextStyle(
                      fontSize: 11.5,
                      color: cs.onSurfaceVariant,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 12),

            // Quality radio list
            RadioGroup<String>(
              groupValue: _selectedQuality,
              onChanged: (val) {
                if (val == null || _submitting) return;
                setState(() => _selectedQuality = val);
              },
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: _kQualityOptions.map((option) {
                  final selected = _selectedQuality == option.id;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Material(
                      color: selected
                          ? cs.primaryContainer.withValues(alpha: 0.55)
                          : cs.surfaceContainerLowest,
                      borderRadius: BorderRadius.circular(14),
                      clipBehavior: Clip.antiAlias,
                      child: RadioListTile<String>(
                        value: option.id,
                        contentPadding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 2,
                        ),
                        title: Text(
                          option.label,
                          style: TextStyle(
                            fontSize: 14.5,
                            fontWeight:
                                selected ? FontWeight.w700 : FontWeight.w500,
                            color: selected
                                ? cs.onPrimaryContainer
                                : cs.onSurface,
                          ),
                        ),
                        subtitle: Text(
                          option.subtitle,
                          style: TextStyle(
                            fontSize: 12,
                            color: selected
                                ? cs.onPrimaryContainer.withValues(alpha: 0.78)
                                : cs.onSurfaceVariant,
                          ),
                        ),
                        activeColor: cs.primary,
                      ),
                    ),
                  );
                }).toList(),
              ),
            ),

            // Metered/cellular warning under wifiOnly (mirrors DownloadService._isWifiAllowedForSnapshot)
            if (showMeteredPrompt) ...[
              const SizedBox(height: 6),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: cs.tertiaryContainer.withValues(alpha: 0.65),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Icon(
                          isCellularTransport
                              ? Icons.signal_cellular_alt_rounded
                              : Icons.wifi_tethering_rounded,
                          size: 18,
                          color: cs.onTertiaryContainer,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            isCellularTransport
                                ? '当前为移动网络，已开启「仅 Wi-Fi 下载」'
                                : '当前为按流量计费网络（热点），已开启「仅 Wi-Fi 下载」',
                            style: TextStyle(
                              fontSize: 13,
                              fontWeight: FontWeight.w600,
                              color: cs.onTertiaryContainer,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: canSubmit
                                ? () => _submit(allowCellular: false)
                                : null,
                            child: const Text(
                              '等待 Wi-Fi 后自动开始',
                              textAlign: TextAlign.center,
                              maxLines: 2,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: FilledButton(
                            onPressed: canSubmit
                                ? () => _submit(allowCellular: true)
                                : null,
                            child: const Text(
                              '仅本次用流量下载',
                              textAlign: TextAlign.center,
                              maxLines: 2,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ] else ...[
              if (showOfflineNotice) ...[
                const SizedBox(height: 6),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 14,
                    vertical: 10,
                  ),
                  decoration: BoxDecoration(
                    color: cs.tertiaryContainer.withValues(alpha: 0.65),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Row(
                    children: [
                      Icon(
                        Icons.wifi_off_rounded,
                        size: 18,
                        color: cs.onTertiaryContainer,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          '当前处于离线状态，已开启「仅 Wi-Fi 下载」，将在连接 Wi-Fi 后自动下载',
                          style: TextStyle(
                            fontSize: 12.5,
                            fontWeight: FontWeight.w600,
                            color: cs.onTertiaryContainer,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
              const SizedBox(height: 8),
              FilledButton(
                onPressed: canSubmit
                    ? () => _submit(allowCellular: false)
                    : null,
                child: Padding(
                  padding: const EdgeInsets.symmetric(vertical: 2),
                  child: Text(primaryLabel),
                ),
              ),
            ],

            // Disable auto-sync destructive action for already-synced user playlists
            if (isSyncedUserPlaylist) ...[
              const SizedBox(height: 8),
              TextButton.icon(
                style: TextButton.styleFrom(
                  foregroundColor: cs.error,
                ),
                onPressed: _submitting ? null : () => _confirmDisableSync(meta!),
                icon: const Icon(Icons.sync_disabled_rounded, size: 18),
                label: const Text('关闭离线同步并释放无引用文件'),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
