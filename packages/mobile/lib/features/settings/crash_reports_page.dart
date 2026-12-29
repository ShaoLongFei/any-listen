import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/diagnostics/crash_diagnostics.dart';
import '../../core/errors/friendly_error.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';

class CrashReportsPage extends ConsumerStatefulWidget {
  const CrashReportsPage({super.key});

  @override
  ConsumerState<CrashReportsPage> createState() => _CrashReportsPageState();
}

class _CrashReportsPageState extends ConsumerState<CrashReportsPage> {
  List<CrashReport>? _reports;
  CrashBuildInfo? _buildInfo;
  bool _exporting = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final diag = ref.read(mobileServicesProvider).diagnostics;
    final results = await Future.wait<dynamic>([
      diag.listReports(includeStackTrace: false),
      diag.getBuildInfo(),
    ]);
    if (!mounted) return;
    setState(() {
      _reports = results[0] as List<CrashReport>;
      _buildInfo = results[1] as CrashBuildInfo;
    });
  }

  Future<void> _exportAll() async {
    if (_exporting) return;
    setState(() => _exporting = true);
    try {
      final path = await ref.read(mobileServicesProvider).diagnostics.exportAllReports();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('已导出至 $path')),
      );
    } catch (e) {
      if (!mounted) return;
      final msg = FriendlyError.report(
        e,
        scope: 'diagnostics.export',
        db: ref.read(mobileServicesProvider).db,
        fallback: '导出失败，请稍后重试',
      );
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(msg)),
      );
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  Future<void> _confirmClear() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('清空崩溃与异常记录？'),
        content: const Text('清空后本地保存的历史诊断报告将无法恢复。'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('清空')),
        ],
      ),
    );
    if (ok != true) return;
    await ref.read(mobileServicesProvider).diagnostics.clearReports();
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final reports = _reports;
    final buildInfo = _buildInfo;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          title: const Text('崩溃与异常退出记录'),
          actions: [
            IconButton(
              icon: const Icon(Icons.download_rounded),
              tooltip: '导出全部到下载目录',
              onPressed: (reports == null || reports.isEmpty || _exporting) ? null : _exportAll,
            ),
            IconButton(
              icon: const Icon(Icons.delete_outline_rounded),
              tooltip: '清空记录',
              onPressed: (reports == null || reports.isEmpty) ? null : _confirmClear,
            ),
          ],
        ),
        body: reports == null
            ? const Center(child: CircularProgressIndicator(strokeWidth: 2.2))
            : ListView(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 28),
                children: [
                  if (buildInfo != null)
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(14),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '当前构建 ${buildInfo.shortVersionLabel} (${buildInfo.buildType})',
                              style: JournalTheme.monoMeta(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w600,
                                color: tokens.ink,
                              ),
                            ),
                            if (buildInfo.formattedBuildTime.isNotEmpty || buildInfo.device.isNotEmpty)
                              Padding(
                                padding: const EdgeInsets.only(top: 4),
                                child: Text(
                                  [
                                    if (buildInfo.device.isNotEmpty) buildInfo.device,
                                    if (buildInfo.osVersion.isNotEmpty) buildInfo.osVersion,
                                    if (buildInfo.formattedBuildTime.isNotEmpty)
                                      buildInfo.formattedBuildTime,
                                  ].join(' · '),
                                  style: TextStyle(fontSize: 11.5, color: tokens.subtle),
                                ),
                              ),
                          ],
                        ),
                      ),
                    ),
                  const SizedBox(height: 12),
                  if (reports.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 48),
                      child: Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.verified_user_outlined, size: 42, color: tokens.subtle),
                            const SizedBox(height: 12),
                            Text(
                              '暂无崩溃、ANR 或异常退出记录',
                              style: TextStyle(fontSize: 14, color: tokens.muted),
                            ),
                            const SizedBox(height: 6),
                            Text(
                              '若后续发生异常，重启后会自动归档并附带版本号与堆栈',
                              style: TextStyle(fontSize: 12, color: tokens.subtle),
                            ),
                          ],
                        ),
                      ),
                    )
                  else
                    for (final report in reports) ...[
                      _CrashReportCard(
                        report: report,
                        onTap: () async {
                          await Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) => CrashReportDetailPage(report: report),
                            ),
                          );
                          await _load();
                        },
                      ),
                      const SizedBox(height: 10),
                    ],
                ],
              ),
      ),
    );
  }
}

class _CrashReportCard extends StatelessWidget {
  const _CrashReportCard({required this.report, required this.onTap});

  final CrashReport report;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final badgeColor = _badgeColor(report.type, tokens);
    final ts = _formatDateTime(report.timestamp);

    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                    decoration: BoxDecoration(
                      color: badgeColor.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(color: badgeColor.withValues(alpha: 0.4)),
                    ),
                    child: Text(
                      report.type.label,
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        color: badgeColor,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      report.buildInfo.shortVersionLabel,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: JournalTheme.monoMeta(fontSize: 11, color: tokens.subtle),
                    ),
                  ),
                  Text(
                    ts,
                    style: JournalTheme.monoMeta(fontSize: 11, color: tokens.subtle),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                report.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w600,
                  color: tokens.ink,
                ),
              ),
              if (report.summary.isNotEmpty) ...[
                const SizedBox(height: 4),
                Text(
                  report.summary,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: tokens.muted),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class CrashReportDetailPage extends ConsumerStatefulWidget {
  const CrashReportDetailPage({super.key, required this.report});

  final CrashReport report;

  @override
  ConsumerState<CrashReportDetailPage> createState() => _CrashReportDetailPageState();
}

class _CrashReportDetailPageState extends ConsumerState<CrashReportDetailPage> {
  static const int _previewCharLimit = 16 * 1024;

  CrashReport? _loadedReport;
  bool _loadingDetail = false;
  bool _traceExpanded = false;
  bool _exporting = false;

  CrashReport get _report => _loadedReport ?? widget.report;

  @override
  void initState() {
    super.initState();
    if (widget.report.stackTrace.isEmpty && widget.report.breadcrumbs.isEmpty) {
      _loadFullDetail();
    }
  }

  Future<void> _loadFullDetail() async {
    setState(() => _loadingDetail = true);
    try {
      final full = await ref
          .read(mobileServicesProvider)
          .diagnostics
          .getReportDetail(widget.report.id);
      if (mounted && full != null) {
        setState(() => _loadedReport = full);
      }
    } finally {
      if (mounted) setState(() => _loadingDetail = false);
    }
  }

  Future<void> _copyReport() async {
    await Clipboard.setData(ClipboardData(text: _report.toReadableText()));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(content: Text('已复制完整诊断报告')),
    );
  }

  Future<void> _exportSingle() async {
    if (_exporting) return;
    setState(() => _exporting = true);
    try {
      final path = await ref
          .read(mobileServicesProvider)
          .diagnostics
          .exportReport(_report);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('已导出至 $path')),
      );
    } catch (e) {
      if (!mounted) return;
      final msg = FriendlyError.report(
        e,
        scope: 'diagnostics.export',
        db: ref.read(mobileServicesProvider).db,
        fallback: '导出失败，请稍后重试',
      );
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(msg)),
      );
    } finally {
      if (mounted) setState(() => _exporting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final r = _report;
    final bi = r.buildInfo;
    final ex = r.exitInfo;
    final badgeColor = _badgeColor(r.type, tokens);
    final isTraceTruncated = !_traceExpanded && r.stackTrace.length > _previewCharLimit;
    final displayTrace = isTraceTruncated
        ? '${r.stackTrace.substring(0, _previewCharLimit)}\n... (已折叠，共 ${(r.stackTrace.length / 1024).toStringAsFixed(1)} KB)'
        : r.stackTrace;

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          title: Text(r.type.label),
          actions: [
            IconButton(
              icon: const Icon(Icons.copy_all_rounded),
              tooltip: '复制报告',
              onPressed: _copyReport,
            ),
            IconButton(
              icon: const Icon(Icons.download_rounded),
              tooltip: '导出到下载目录',
              onPressed: _exporting ? null : _exportSingle,
            ),
          ],
        ),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
          children: [
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                          decoration: BoxDecoration(
                            color: badgeColor.withValues(alpha: 0.14),
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            '${r.type.label} (${r.type.wireKey})',
                            style: TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w700,
                              color: badgeColor,
                            ),
                          ),
                        ),
                        const Spacer(),
                        Text(
                          _formatDateTime(r.timestamp),
                          style: JournalTheme.monoMeta(fontSize: 11, color: tokens.subtle),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    SelectableText(
                      r.title,
                      style: TextStyle(
                        fontSize: 14.5,
                        fontWeight: FontWeight.w700,
                        color: tokens.ink,
                      ),
                    ),
                    if (r.summary.isNotEmpty) ...[
                      const SizedBox(height: 6),
                      SelectableText(
                        r.summary,
                        style: TextStyle(fontSize: 12.5, color: tokens.muted),
                      ),
                    ],
                    const Divider(height: 22),
                    _MetaRow(label: '版本', value: 'v${bi.versionName}+${bi.versionCode} (${bi.buildType})'),
                    _MetaRow(label: '代码提交', value: bi.gitCommit),
                    if (bi.buildTime.isNotEmpty) _MetaRow(label: '编译时间', value: bi.buildTime),
                    if (bi.device.isNotEmpty) _MetaRow(label: '设备', value: bi.device),
                    if (bi.osVersion.isNotEmpty) _MetaRow(label: '系统', value: bi.osVersion),
                    if (bi.abi.isNotEmpty) _MetaRow(label: 'ABI', value: bi.abi),
                    if (ex != null) ...[
                      const Divider(height: 20),
                      _MetaRow(label: '退出原因', value: '${ex.reasonName} (PID ${ex.pid})'),
                      _MetaRow(
                        label: '内存 / 重要级',
                        value:
                            'PSS ${(ex.pssKb / 1024).toStringAsFixed(1)} MB · RSS ${(ex.rssKb / 1024).toStringAsFixed(1)} MB · imp=${ex.importance}',
                      ),
                      if (ex.description != null && ex.description!.isNotEmpty)
                        _MetaRow(label: '系统描述', value: ex.description!),
                    ],
                  ],
                ),
              ),
            ),
            if (r.breadcrumbs.isNotEmpty) ...[
              const SizedBox(height: 14),
              Text(
                '近期播放与运行轨迹 (${r.breadcrumbs.length})',
                style: JournalTheme.displaySerif(fontSize: 15.5),
              ),
              const SizedBox(height: 6),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: SelectableText(
                    r.breadcrumbs.join('\n'),
                    style: JournalTheme.monoMeta(fontSize: 11, color: tokens.muted),
                  ),
                ),
              ),
            ],
            if (_loadingDetail) ...[
              const SizedBox(height: 16),
              const Center(child: CircularProgressIndicator(strokeWidth: 2)),
            ],
            if (r.stackTrace.isNotEmpty) ...[
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      '堆栈 / 现场转储',
                      style: JournalTheme.displaySerif(fontSize: 15.5),
                    ),
                  ),
                  if (isTraceTruncated)
                    TextButton(
                      onPressed: () => setState(() => _traceExpanded = true),
                      child: const Text('展开全部'),
                    ),
                ],
              ),
              const SizedBox(height: 6),
              Card(
                child: Padding(
                  padding: const EdgeInsets.all(12),
                  child: SelectableText(
                    displayTrace,
                    style: JournalTheme.monoMeta(fontSize: 10.5, color: tokens.ink),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _MetaRow extends StatelessWidget {
  const _MetaRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    return Padding(
      padding: const EdgeInsets.only(bottom: 5),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 78,
            child: Text(label, style: TextStyle(fontSize: 12, color: tokens.subtle)),
          ),
          Expanded(
            child: SelectableText(
              value,
              style: JournalTheme.monoMeta(fontSize: 11.5, color: tokens.ink),
            ),
          ),
        ],
      ),
    );
  }
}

Color _badgeColor(CrashReportType type, AppSkinTokens tokens) {
  return switch (type) {
    CrashReportType.anrSystem ||
    CrashReportType.anrWatchdog ||
    CrashReportType.nativeCrash ||
    CrashReportType.javaCrash =>
      tokens.error,
    CrashReportType.dartError => tokens.warning,
    CrashReportType.systemKill => tokens.accent,
  };
}

String _formatDateTime(DateTime dt) {
  final m = dt.month.toString().padLeft(2, '0');
  final d = dt.day.toString().padLeft(2, '0');
  final h = dt.hour.toString().padLeft(2, '0');
  final min = dt.minute.toString().padLeft(2, '0');
  final s = dt.second.toString().padLeft(2, '0');
  return '$m-$d $h:$min:$s';
}
