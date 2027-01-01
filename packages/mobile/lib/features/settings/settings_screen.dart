import 'dart:io';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/diagnostics/crash_diagnostics.dart';
import '../../core/download/download_models.dart';
import '../../core/models/music_models.dart';
import '../../core/player/background_keepalive.dart';
import '../../core/player/track_resolver.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import '../../theme/skin_registry.dart';
import '../downloads/downloads_screen.dart';
import '../player_sheet/sound_effect_sheet.dart';
import 'app_update_card.dart';
import 'crash_reports_page.dart';
import 'skin_gallery_section.dart';
import 'skin_settings_page.dart';

class _StorageBreakdown {
  const _StorageBreakdown({
    required this.audioBytes,
    required this.audioTrackCount,
    required this.coverBytes,
    required this.dbAndLyricBytes,
    required this.quotaBytes,
    required this.downloadBytes,
    required this.downloadTrackCount,
  });

  final int audioBytes;
  final int audioTrackCount;
  final int coverBytes;
  final int dbAndLyricBytes;
  final int quotaBytes;
  final int downloadBytes;
  final int downloadTrackCount;

  // Offline downloads are permanently retained and excluded from the 10 GiB LRU quota.
  int get totalUsedBytes => audioBytes + coverBytes + dbAndLyricBytes;
  int get remainingBytes => math.max(0, quotaBytes - totalUsedBytes);
}

class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen>
    with WidgetsBindingObserver {
  _StorageBreakdown? _breakdown;
  int _crashReportCount = 0;
  CrashBuildInfo? _buildInfo;
  BackgroundKeepAliveStatus? _keepAliveStatus;
  bool _clearing = false;
  bool _probingNetwork = false;
  bool _renderedWifiOnly = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _refreshBreakdown();
    _refreshDiagnosticsSummary();
    _refreshKeepAliveStatus();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _refreshKeepAliveStatus();
    }
  }

  Future<void> _refreshKeepAliveStatus() async {
    final status = await ref.read(mobileServicesProvider).keepAlive.getStatus();
    if (!mounted) return;
    setState(() => _keepAliveStatus = status);
  }

  Future<void> _handleNotificationTap() async {
    final keepAlive = ref.read(mobileServicesProvider).keepAlive;
    final outcome = await keepAlive.requestNotificationPermission();
    if (outcome == NotificationPermissionOutcome.permanentlyDenied ||
        outcome == NotificationPermissionOutcome.unsupported) {
      await keepAlive.openNotificationSettings();
    }
    await _refreshKeepAliveStatus();
  }

  Future<void> _refreshDiagnosticsSummary() async {
    final diag = ref.read(mobileServicesProvider).diagnostics;
    final results = await Future.wait<dynamic>([
      diag.listReports(includeStackTrace: false),
      diag.getBuildInfo(),
    ]);
    if (!mounted) return;
    setState(() {
      _crashReportCount = (results[0] as List<CrashReport>).length;
      _buildInfo = results[1] as CrashBuildInfo;
    });
  }

  Future<void> _refreshBreakdown() async {
    final services = ref.read(mobileServicesProvider);
    final audioBytes = services.cacheProxy.totalCacheBytes();
    final audioTrackCount = services.cacheProxy.cachedTrackCount;

    var coverBytes = 0;
    final tempPath = services.tempDirPath;
    if (tempPath != null) {
      final imgCacheDir = Directory('$tempPath/libCachedImageData');
      if (imgCacheDir.existsSync()) {
        coverBytes = _directorySizeBytes(imgCacheDir);
      }
    }

    var dbBytes = 0;
    final dbPath = services.dbFilePath;
    if (dbPath != null) {
      for (final suffix in const ['', '-wal', '-shm']) {
        final f = File('$dbPath$suffix');
        if (f.existsSync()) {
          dbBytes += f.lengthSync();
        }
      }
    }

    final downloadBytes = services.downloadStore.totalDownloadBytes();
    final downloadTrackCount = services.downloadStore.totalDownloadedTrackCount();

    if (!mounted) return;
    setState(() {
      _breakdown = _StorageBreakdown(
        audioBytes: audioBytes,
        audioTrackCount: audioTrackCount,
        coverBytes: coverBytes,
        dbAndLyricBytes: dbBytes,
        quotaBytes: MobileAppServices.fixedMaxCacheBytes,
        downloadBytes: downloadBytes,
        downloadTrackCount: downloadTrackCount,
      );
    });
  }

  static bool _collectionsCompletedChanged(
    DownloadOverviewSnapshot prev,
    DownloadOverviewSnapshot next,
  ) {
    if (prev.collections.length != next.collections.length) return true;
    for (var i = 0; i < prev.collections.length; i++) {
      final a = prev.collections[i];
      final b = next.collections[i];
      if (a.collectionId != b.collectionId ||
          a.completedCount != b.completedCount) {
        return true;
      }
    }
    return false;
  }

  static int _directorySizeBytes(Directory dir) {
    var total = 0;
    try {
      for (final entity in dir.listSync(recursive: true, followLinks: false)) {
        if (entity is File) {
          total += entity.lengthSync();
        }
      }
    } catch (_) {}
    return total;
  }

  Future<void> _confirmAndClearCaches() async {
    if (_clearing) return;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('清空缓存'),
        content: const Text(
          '将清理临时音频播放缓存、封面图片缓存与过期临时数据。\n不会删除「我的下载」中的离线歌曲、封面与离线歌词。',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('清空缓存'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await _clearCaches();
  }

  Future<void> _clearCaches() async {
    if (_clearing) return;
    setState(() => _clearing = true);
    try {
      final services = ref.read(mobileServicesProvider);
      services.cacheProxy.clearAllCache();
      // Only prunes expired music_url, raw lyrics, and catalog_snapshot; never touches downloads or downloaded lyrics.
      services.db.pruneExpiredCache();
      try {
        await DefaultCacheManager()
            .emptyCache()
            .timeout(const Duration(seconds: 3));
      } catch (_) {
        final tempPath = services.tempDirPath;
        if (tempPath != null) {
          final imgCacheDir = Directory('$tempPath/libCachedImageData');
          if (imgCacheDir.existsSync()) {
            try {
              imgCacheDir.deleteSync(recursive: true);
            } catch (_) {}
          }
        }
      }
      ref.read(settingsRevisionProvider.notifier).bump();
      await _refreshBreakdown();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('已清空音频与封面缓存，离线下载不受影响')),
        );
      }
    } finally {
      if (mounted) setState(() => _clearing = false);
    }
  }

  Future<void> _probeNetworkNow() async {
    if (_probingNetwork) return;
    setState(() => _probingNetwork = true);
    try {
      await ref.read(mobileServicesProvider).networkProbe.probeNow(force: true);
    } finally {
      if (mounted) setState(() => _probingNetwork = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    ref.watch(settingsRevisionProvider);
    final services = ref.read(mobileServicesProvider);
    // Avoid recursive sync disk I/O on 250ms progressBytes ticks; only rescan
    // storage breakdown when downloaded inventory or bytes actually change.
    ref.listen<AsyncValue<DownloadOverviewSnapshot>>(
      downloadOverviewProvider,
      (prev, next) {
        final nextVal = next.asData?.value;
        if (nextVal == null) return;
        final prevVal = prev?.asData?.value;
        final inventoryChanged = prevVal != null &&
            (prevVal.totalBytes != nextVal.totalBytes ||
                prevVal.singles.length != nextVal.singles.length ||
                _collectionsCompletedChanged(prevVal, nextVal));
        if (inventoryChanged) {
          _refreshBreakdown();
        } else if (services.downloadService.wifiOnlyEnabled != _renderedWifiOnly) {
          setState(() {});
        }
      },
    );
    final preferredQuality = services.db.getSetting('preferred_quality') ?? '128k';
    final autoDowngrade = services.resolver.autoQualityDowngradeEnabled;
    final wifiOnly = services.downloadService.wifiOnlyEnabled;
    _renderedWifiOnly = wifiOnly;
    final netSnap = ref.watch(networkProbeSnapshotProvider).asData?.value ??
        services.networkProbe.snapshot;
    final fxState = ref.watch(soundEffectStateProvider).asData?.value ?? services.soundEffects.state;
    final activeSkin = ref.watch(activeSkinProvider);

    final breakdown = _breakdown ??
        _StorageBreakdown(
          audioBytes: services.cacheProxy.totalCacheBytes(),
          audioTrackCount: services.cacheProxy.cachedTrackCount,
          coverBytes: 0,
          dbAndLyricBytes: 0,
          quotaBytes: MobileAppServices.fixedMaxCacheBytes,
          downloadBytes: services.downloadStore.totalDownloadBytes(),
          downloadTrackCount: services.downloadStore.totalDownloadedTrackCount(),
        );

    final tokens = context.skinTokens;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(title: const Text('设置')),
        body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
        children: [
          const _SectionHeader('外观与皮肤'),
          Card(
            clipBehavior: Clip.antiAlias,
            child: ListTile(
              leading: SkinPreviewThumbnail(
                skin: activeSkin,
                size: 42,
                borderRadius: 11,
              ),
              title: const Text('主题皮肤'),
              subtitle: Text(
                '当前：${activeSkin.name} · 共 ${SkinRegistry.all.length} 套风格与 IP 皮肤',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12),
              ),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: () => Navigator.of(context).push(
                MaterialPageRoute<void>(builder: (_) => const SkinSettingsPage()),
              ),
            ),
          ),
          const SizedBox(height: 20),
          const _SectionHeader('播放音质'),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: const ['128k', '320k', 'flac', 'flac24bit'].map((q) {
                      return _QualityChip(quality: q, selectedQuality: preferredQuality);
                    }).toList(),
                  ),
                  const Divider(height: 20),
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              '弱网自动降音质',
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                            const SizedBox(height: 2),
                            Text(
                              '当前：${netSnap.transportLabel} · ${netSnap.tierLabel} (${netSnap.score}分)'
                              '${netSnap.throughputBps != null ? ' · ${netSnap.throughputLabel}' : (netSnap.rttMs != null ? ' · ${netSnap.rttMs}ms' : '')}',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                color: Theme.of(context).colorScheme.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                      ),
                      IconButton(
                        tooltip: '立即测速',
                        visualDensity: VisualDensity.compact,
                        onPressed: _probingNetwork ? null : _probeNetworkNow,
                        icon: _probingNetwork
                            ? SizedBox(
                                width: 16,
                                height: 16,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Theme.of(context).colorScheme.primary,
                                ),
                              )
                            : const Icon(Icons.speed_rounded, size: 20),
                      ),
                      Switch(
                        value: autoDowngrade,
                        onChanged: (enabled) {
                          services.db.setSetting(
                            TrackResolver.autoQualityDowngradeSettingKey,
                            enabled ? 'true' : 'false',
                          );
                          services.resolver.notifyQualityChanged();
                          ref.read(settingsRevisionProvider.notifier).bump();
                        },
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),

          const SizedBox(height: 20),
          const _SectionHeader('音效设置'),
          Card(
            clipBehavior: Clip.antiAlias,
            child: ListTile(
              leading: Icon(
                Icons.equalizer_rounded,
                color: fxState.hasAnyActiveEffect
                    ? Theme.of(context).colorScheme.primary
                    : Theme.of(context).colorScheme.onSurfaceVariant,
              ),
              title: const Text('JamesDSP 音效与均衡器'),
              subtitle: Text(
                fxState.hasAnyActiveEffect
                    ? '已开启 · 倍速 ${fxState.speed.toStringAsFixed(2)}x / 混响 ${fxState.reverb.label}'
                    : '均衡器、动态重低音、电子管、立体声拓宽、3D HRTF 与混响',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12),
              ),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: () => SoundEffectSheet.open(context),
            ),
          ),

          const SizedBox(height: 20),
          const _SectionHeader('本地缓存统计（上限 10 GB）'),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      // Donut breakdown chart
                      SizedBox(
                        width: 108,
                        height: 108,
                        child: CustomPaint(
                          painter: _StorageDonutPainter(
                            breakdown: breakdown,
                            trackColor: tokens.washSoft,
                            audioColor: tokens.accent,
                            coverColor: tokens.success,
                            dbColor: tokens.warning,
                          ),
                          child: Center(
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Text(
                                  _formatBytesShort(breakdown.totalUsedBytes),
                                  style: JournalTheme.monoMeta(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w700,
                                    color: tokens.ink,
                                  ),
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  '已使用',
                                  style: TextStyle(fontSize: 10.5, color: tokens.subtle),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 18),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            _LegendItem(
                              color: tokens.accent,
                              label: '音频缓存 (${breakdown.audioTrackCount} 首)',
                              value: _formatBytes(breakdown.audioBytes),
                            ),
                            const SizedBox(height: 8),
                            _LegendItem(
                              color: tokens.success,
                              label: '封面图片缓存',
                              value: _formatBytes(breakdown.coverBytes),
                            ),
                            const SizedBox(height: 8),
                            _LegendItem(
                              color: tokens.warning,
                              label: '歌词与曲库数据',
                              value: _formatBytes(breakdown.dbAndLyricBytes),
                            ),
                            const SizedBox(height: 8),
                            _LegendItem(
                              color: tokens.line,
                              label: '剩余可用配额',
                              value: _formatBytes(breakdown.remainingBytes),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                  // Stacked horizontal bar for quick visual proportion
                  _StackedQuotaBar(breakdown: breakdown),
                  const SizedBox(height: 14),
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '固定 10 GB 智能 LRU 配额，超出时自动淘汰最久未播缓存；不影响「我的下载」',
                          style: TextStyle(fontSize: 11.5, color: tokens.subtle),
                        ),
                      ),
                      const SizedBox(width: 10),
                      OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: tokens.accent,
                          side: BorderSide(color: tokens.line),
                          visualDensity: VisualDensity.compact,
                        ),
                        onPressed: _clearing ? null : _confirmAndClearCaches,
                        icon: const Icon(Icons.cleaning_services_outlined, size: 16),
                        label: Text(_clearing ? '清空中…' : '清空缓存'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),

          const SizedBox(height: 20),
          const _SectionHeader('离线下载'),
          Card(
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                ListTile(
                  key: const Key('settings_download_storage_row'),
                  leading: Icon(Icons.download_done_rounded, color: tokens.accent),
                  title: Text(
                    '离线下载：${breakdown.downloadTrackCount} 首 · ${_formatBytes(breakdown.downloadBytes)}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: const Text(
                    '永久保留，不受清空缓存影响',
                    style: TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(builder: (_) => const DownloadsScreen()),
                  ),
                ),
                const Divider(height: 1),
                SwitchListTile(
                  key: const Key('settings_wifi_only_switch'),
                  secondary: Icon(
                    Icons.wifi_rounded,
                    color: wifiOnly ? tokens.accent : tokens.muted,
                  ),
                  title: const Text('仅在 Wi-Fi 下下载'),
                  subtitle: const Text(
                    '开启后，移动网络下将暂停下载任务',
                    style: TextStyle(fontSize: 12),
                  ),
                  value: wifiOnly,
                  onChanged: (enabled) {
                    services.downloadService.setWifiOnly(enabled);
                    ref.read(settingsRevisionProvider.notifier).bump();
                  },
                ),
              ],
            ),
          ),

          if (_keepAliveStatus?.supported == true) ...[
            const SizedBox(height: 20),
            const _SectionHeader('后台播放保活'),
            Card(
              clipBehavior: Clip.antiAlias,
              child: Column(
                children: [
                  ListTile(
                    leading: Icon(
                      Icons.notifications_active_outlined,
                      color: _keepAliveStatus!.notificationGranted
                          ? tokens.success
                          : tokens.warning,
                    ),
                    title: const Text('媒体通知权限'),
                    subtitle: Text(
                      _keepAliveStatus!.notificationGranted
                          ? '已开启 · 锁屏与通知栏播控正常'
                          : '未开启 · 点击授权以保持前台媒体通知与锁屏控制',
                      style: const TextStyle(fontSize: 12),
                    ),
                    trailing: _KeepAliveStatusChip(
                      active: _keepAliveStatus!.notificationGranted,
                      activeLabel: '已开启',
                      inactiveLabel: '去开启',
                    ),
                    onTap: _keepAliveStatus!.notificationGranted
                        ? () => ref.read(mobileServicesProvider).keepAlive.openNotificationSettings()
                        : _handleNotificationTap,
                  ),
                  const Divider(height: 1),
                  ListTile(
                    leading: Icon(
                      Icons.battery_saver_rounded,
                      color: _keepAliveStatus!.ignoringBatteryOptimizations
                          ? tokens.success
                          : tokens.warning,
                    ),
                    title: const Text('忽略电池优化'),
                    subtitle: Text(
                      _keepAliveStatus!.ignoringBatteryOptimizations
                          ? '已加入系统省电白名单'
                          : '未加入白名单 · 锁屏切歌或后台易被冻结',
                      style: const TextStyle(fontSize: 12),
                    ),
                    trailing: _KeepAliveStatusChip(
                      active: _keepAliveStatus!.ignoringBatteryOptimizations,
                      activeLabel: '已开启',
                      inactiveLabel: '去开启',
                    ),
                    onTap: () async {
                      await ref
                          .read(mobileServicesProvider)
                          .keepAlive
                          .requestIgnoreBatteryOptimizations();
                      await _refreshKeepAliveStatus();
                    },
                  ),
                  if (_keepAliveStatus!.hasOemBatterySettings) ...[
                    const Divider(height: 1),
                    ListTile(
                      leading: Icon(Icons.shield_outlined, color: tokens.accent),
                      title: Text(_keepAliveStatus!.oemPolicyTitle),
                      subtitle: Text(
                        _keepAliveStatus!.oemPolicySubtitle,
                        style: const TextStyle(fontSize: 12),
                      ),
                      trailing: const Icon(Icons.chevron_right_rounded),
                      onTap: () => ref
                          .read(mobileServicesProvider)
                          .keepAlive
                          .openOemBatterySettings(),
                    ),
                  ],
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                    child: Align(
                      alignment: Alignment.centerLeft,
                      child: Text(
                        '播放与切歌期间自动维持前台媒体服务；暂停 30 分钟无操作后自动释放省电',
                        style: TextStyle(fontSize: 11.5, color: tokens.subtle),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],

          const SizedBox(height: 20),
          const _SectionHeader('应用更新'),
          AppUpdateCard(
            service: services.appUpdate,
            buildInfo: _buildInfo,
          ),

          const SizedBox(height: 20),
          const _SectionHeader('运行诊断'),
          Card(
            clipBehavior: Clip.antiAlias,
            child: Column(
              children: [
                ListTile(
                  leading: Icon(
                    Icons.bug_report_outlined,
                    color: _crashReportCount > 0 ? tokens.error : tokens.muted,
                  ),
                  title: const Text('崩溃与异常退出记录'),
                  subtitle: Text(
                    _crashReportCount > 0
                        ? '已记录 $_crashReportCount 条 · ${_buildInfo?.shortVersionLabel ?? ''}'
                        : '自动捕捉崩溃、ANR 与系统杀后台${_buildInfo != null ? ' · ${_buildInfo!.shortVersionLabel}' : ''}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12),
                  ),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () async {
                    await Navigator.of(context).push(
                      MaterialPageRoute<void>(builder: (_) => const CrashReportsPage()),
                    );
                    await _refreshDiagnosticsSummary();
                  },
                ),
                const Divider(height: 1),
                ListTile(
                  leading: Icon(Icons.terminal_rounded, color: tokens.muted),
                  title: const Text('查看本地运行日志'),
                  subtitle: const Text('所有引擎与缓存完全在手机本地运行'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute<void>(builder: (_) => const _LogsViewerPage()),
                  ),
                ),
              ],
            ),
          ),

          if (_buildInfo != null) ...[
            const SizedBox(height: 20),
            Center(
              child: InkWell(
                key: const Key('settings_build_footer'),
                borderRadius: BorderRadius.circular(10),
                onTap: () async {
                  final info = _buildInfo!;
                  await Clipboard.setData(ClipboardData(text: info.copyableSummary));
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    const SnackBar(
                      content: Text('已复制版本与构建信息'),
                      duration: Duration(seconds: 2),
                    ),
                  );
                },
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                  child: Column(
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            'Koda ${_buildInfo!.shortVersionLabel} (${_buildInfo!.buildType})',
                            style: JournalTheme.monoMeta(
                              fontSize: 11.5,
                              color: tokens.muted,
                            ),
                          ),
                          const SizedBox(width: 5),
                          Icon(Icons.copy_rounded, size: 12.5, color: tokens.subtle),
                        ],
                      ),
                      if (_buildInfo!.formattedBuildTime.isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 3),
                          child: Text(
                            '编译时间 ${_buildInfo!.formattedBuildTime}',
                            style: JournalTheme.monoMeta(
                              fontSize: 11,
                              color: tokens.subtle,
                            ),
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
      ),
    );
  }

  static String _formatBytes(int bytes) {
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

  static String _formatBytesShort(int bytes) {
    if (bytes >= 1024 * 1024 * 1024) {
      return '${(bytes / (1024 * 1024 * 1024)).toStringAsFixed(2)}G';
    }
    if (bytes >= 1024 * 1024) {
      return '${(bytes / (1024 * 1024)).toStringAsFixed(1)}M';
    }
    if (bytes >= 1024) {
      return '${(bytes / 1024).toStringAsFixed(0)}K';
    }
    return '${bytes}B';
  }
}

class _StorageDonutPainter extends CustomPainter {
  const _StorageDonutPainter({
    required this.breakdown,
    required this.trackColor,
    required this.audioColor,
    required this.coverColor,
    required this.dbColor,
  });

  final _StorageBreakdown breakdown;
  final Color trackColor;
  final Color audioColor;
  final Color coverColor;
  final Color dbColor;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) / 2 - 8;
    const strokeWidth = 11.0;

    final trackPaint = Paint()
      ..color = trackColor
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth;
    canvas.drawCircle(center, radius, trackPaint);

    // Proportions relative to used bytes (so even small caches show clear segment breakdown)
    final totalUsed = breakdown.totalUsedBytes;
    if (totalUsed <= 0) return;

    final rect = Rect.fromCircle(center: center, radius: radius);
    final segments = <(int, Color)>[
      (breakdown.audioBytes, audioColor),
      (breakdown.coverBytes, coverColor),
      (breakdown.dbAndLyricBytes, dbColor),
    ];

    var startAngle = -math.pi / 2;
    for (final (bytes, color) in segments) {
      if (bytes <= 0) continue;
      final sweep = (bytes / totalUsed) * 2 * math.pi;
      final paint = Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = strokeWidth
        ..strokeCap = StrokeCap.butt;
      canvas.drawArc(rect, startAngle, sweep, false, paint);
      startAngle += sweep;
    }
  }

  @override
  bool shouldRepaint(covariant _StorageDonutPainter oldDelegate) =>
      oldDelegate.breakdown.audioBytes != breakdown.audioBytes ||
      oldDelegate.breakdown.coverBytes != breakdown.coverBytes ||
      oldDelegate.breakdown.dbAndLyricBytes != breakdown.dbAndLyricBytes ||
      oldDelegate.audioColor != audioColor ||
      oldDelegate.trackColor != trackColor;
}

class _StackedQuotaBar extends StatelessWidget {
  const _StackedQuotaBar({required this.breakdown});

  final _StorageBreakdown breakdown;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final quota = breakdown.quotaBytes.toDouble();
    final audioFrac = (breakdown.audioBytes / quota).clamp(0.0, 1.0);
    final coverFrac = (breakdown.coverBytes / quota).clamp(0.0, 1.0);
    final dbFrac = (breakdown.dbAndLyricBytes / quota).clamp(0.0, 1.0);

    // Ensure non-zero categories remain subtly visible even at small MB vs 10 GB
    int weight(double frac, int rawBytes) =>
        rawBytes <= 0 ? 0 : math.max(12, (frac * 1000).round());

    final audioW = weight(audioFrac, breakdown.audioBytes);
    final coverW = weight(coverFrac, breakdown.coverBytes);
    final dbW = weight(dbFrac, breakdown.dbAndLyricBytes);
    final usedW = audioW + coverW + dbW;
    final remW = math.max(100, 1000 - usedW);

    return ClipRRect(
      borderRadius: BorderRadius.circular(5),
      child: SizedBox(
        height: 8,
        child: Row(
          children: [
            if (audioW > 0)
              Expanded(flex: audioW, child: Container(color: tokens.accent)),
            if (coverW > 0)
              Expanded(flex: coverW, child: Container(color: tokens.success)),
            if (dbW > 0)
              Expanded(flex: dbW, child: Container(color: tokens.warning)),
            Expanded(flex: remW, child: Container(color: tokens.washSoft)),
          ],
        ),
      ),
    );
  }
}

class _LegendItem extends StatelessWidget {
  const _LegendItem({
    required this.color,
    required this.label,
    required this.value,
  });

  final Color color;
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    return Row(
      children: [
        Container(
          width: 9,
          height: 9,
          decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(2.5)),
        ),
        const SizedBox(width: 7),
        Expanded(
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: 12, color: tokens.muted),
          ),
        ),
        Text(
          value,
          style: JournalTheme.monoMeta(
            fontSize: 11.5,
            fontWeight: FontWeight.w600,
            color: tokens.ink,
          ),
        ),
      ],
    );
  }
}

class _QualityChip extends ConsumerWidget {
  const _QualityChip({required this.quality, required this.selectedQuality});

  final String quality;
  final String selectedQuality;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return ChoiceChip(
      label: Text(kQualityLabels[quality] ?? quality),
      selected: quality == selectedQuality,
      onSelected: (_) {
        final services = ref.read(mobileServicesProvider);
        services.db.setSetting('preferred_quality', quality);
        services.resolver.notifyQualityChanged();
        ref.read(settingsRevisionProvider.notifier).bump();
      },
    );
  }
}

class _KeepAliveStatusChip extends StatelessWidget {
  const _KeepAliveStatusChip({
    required this.active,
    required this.activeLabel,
    required this.inactiveLabel,
  });

  final bool active;
  final String activeLabel;
  final String inactiveLabel;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final color = active ? tokens.success : tokens.warning;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(
        active ? activeLabel : inactiveLabel,
        style: TextStyle(
          fontSize: 11.5,
          fontWeight: FontWeight.w600,
          color: color,
        ),
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader(this.title);
  final String title;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Text(title, style: JournalTheme.displaySerif(fontSize: 17)),
    );
  }
}

class _LogsViewerPage extends ConsumerStatefulWidget {
  const _LogsViewerPage();

  @override
  ConsumerState<_LogsViewerPage> createState() => _LogsViewerPageState();
}

class _LogsViewerPageState extends ConsumerState<_LogsViewerPage> {
  @override
  Widget build(BuildContext context) {
    final db = ref.read(mobileServicesProvider).db;
    final logs = db.getRecentLogs(limit: 150);
    final tokens = context.skinTokens;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
        title: const Text('运行日志'),
        actions: [
          IconButton(
            icon: const Icon(Icons.copy_all_rounded),
            tooltip: '复制日志',
            onPressed: () {
              final text = logs
                  .map(
                    (l) =>
                        '[${l['level']}] ${DateTime.fromMillisecondsSinceEpoch(l['time'] as int)} ${l['message']}',
                  )
                  .join('\n');
              Clipboard.setData(ClipboardData(text: text));
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('已复制全部日志')),
              );
            },
          ),
          IconButton(
            icon: const Icon(Icons.delete_outline_rounded),
            tooltip: '清空日志',
            onPressed: () {
              db.clearLogs();
              setState(() {});
            },
          ),
        ],
      ),
      body: logs.isEmpty
          ? const Center(child: Text('暂无日志'))
          : ListView.separated(
              padding: const EdgeInsets.all(12),
              itemCount: logs.length,
              separatorBuilder: (_, _) => const Divider(),
              itemBuilder: (ctx, i) {
                final l = logs[i];
                final level = l['level'].toString();
                final ts = DateTime.fromMillisecondsSinceEpoch(l['time'] as int);
                final color = level == 'error'
                    ? tokens.error
                    : level == 'warn'
                        ? tokens.warning
                        : tokens.muted;
                return Text(
                  '${ts.hour.toString().padLeft(2, '0')}:${ts.minute.toString().padLeft(2, '0')}:${ts.second.toString().padLeft(2, '0')} [$level] ${l['message']}',
                  style: JournalTheme.monoMeta(fontSize: 11.5, color: color),
                );
              },
            ),
      ),
    );
  }
}
