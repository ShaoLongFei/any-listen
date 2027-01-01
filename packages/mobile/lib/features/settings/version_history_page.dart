import 'dart:async';

import 'package:flutter/material.dart';

import '../../core/update/app_update_models.dart';
import '../../core/update/app_update_service.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../../theme/skin_background_shell.dart';
import 'release_notes_markdown.dart';

/// Compact timeline page showing Koda's concise version growth history.
/// Renders bundled/cached history immediately (offline-first) and silently
/// refreshes from OSS `changelog.json` when online.
class VersionHistoryPage extends StatefulWidget {
  const VersionHistoryPage({
    super.key,
    required this.service,
    this.currentVersionName,
  });

  final AppUpdateService service;
  final String? currentVersionName;

  @override
  State<VersionHistoryPage> createState() => _VersionHistoryPageState();
}

class _VersionHistoryPageState extends State<VersionHistoryPage> {
  AppChangelogFeed? _feed;
  bool _loadingInitial = true;
  bool _refreshingRemote = false;

  @override
  void initState() {
    super.initState();
    unawaited(_loadHistory());
  }

  Future<void> _loadHistory() async {
    final initial = await widget.service.loadInitialChangelog();
    if (!mounted) return;
    setState(() {
      _feed = initial;
      _loadingInitial = false;
      _refreshingRemote = true;
    });

    final remote = await widget.service.refreshRemoteChangelog();
    if (!mounted) return;
    setState(() {
      if (remote != null && remote.entries.isNotEmpty) {
        _feed = _mergeFeeds(initial, remote);
      }
      _refreshingRemote = false;
    });
  }

  static AppChangelogFeed _mergeFeeds(
    AppChangelogFeed local,
    AppChangelogFeed remote,
  ) {
    final byVersion = <String, AppChangelogEntry>{
      for (final e in local.entries) e.version: e,
      for (final e in remote.entries) e.version: e,
    };
    final sorted = byVersion.values.toList()
      ..sort((a, b) => compareSemanticVersionsDesc(a.version, b.version));
    return AppChangelogFeed(
      schemaVersion: 1,
      entries: List<AppChangelogEntry>.unmodifiable(sorted),
    );
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final entries = _feed?.entries ?? const <AppChangelogEntry>[];
    final normalizedCurrent = widget.currentVersionName != null
        ? normalizeVersionLabel(widget.currentVersionName!)
        : '';

    return SkinBackgroundShell(
      child: Scaffold(
        backgroundColor: Colors.transparent,
        appBar: AppBar(
          title: const Text('版本历程'),
          actions: [
            if (_refreshingRemote)
              Padding(
                padding: const EdgeInsets.only(right: 16),
                child: SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: tokens.accent,
                  ),
                ),
              ),
          ],
        ),
        body: _loadingInitial
            ? const Center(child: CircularProgressIndicator())
            : entries.isEmpty
                ? Center(
                    child: Text(
                      '暂无版本记录',
                      style: TextStyle(color: tokens.muted),
                    ),
                  )
                : ListView.builder(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
                    itemCount: entries.length + 1,
                    itemBuilder: (context, index) {
                      if (index == 0) {
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 14, left: 4),
                          child: Row(
                            children: [
                              Icon(
                                Icons.auto_awesome_outlined,
                                size: 16,
                                color: tokens.accent,
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  'Koda 成长记录 · 共 ${entries.length} 个版本',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: JournalTheme.monoMeta(
                                    fontSize: 12,
                                    color: tokens.muted,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        );
                      }

                      final entry = entries[index - 1];
                      final isFirst = index == 1;
                      final isLast = index == entries.length;
                      final isCurrent = normalizedCurrent.isNotEmpty &&
                          normalizeVersionLabel(entry.version) ==
                              normalizedCurrent;

                      return _TimelineVersionRow(
                        entry: entry,
                        isFirst: isFirst,
                        isLast: isLast,
                        isCurrent: isCurrent,
                      );
                    },
                  ),
      ),
    );
  }
}

class _TimelineVersionRow extends StatelessWidget {
  const _TimelineVersionRow({
    required this.entry,
    required this.isFirst,
    required this.isLast,
    required this.isCurrent,
  });

  final AppChangelogEntry entry;
  final bool isFirst;
  final bool isLast;
  final bool isCurrent;

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final highlightColor = (isCurrent || isFirst) ? tokens.accent : tokens.muted;

    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 24,
            child: Column(
              children: [
                const SizedBox(height: 16),
                Container(
                  width: isCurrent || isFirst ? 11 : 9,
                  height: isCurrent || isFirst ? 11 : 9,
                  decoration: BoxDecoration(
                    color: highlightColor,
                    shape: BoxShape.circle,
                    border: (isCurrent || isFirst)
                        ? Border.all(
                            color: tokens.accent.withValues(alpha: 0.28),
                            width: 2.5,
                          )
                        : null,
                  ),
                ),
                if (!isLast)
                  Expanded(
                    child: Container(
                      width: 1.5,
                      margin: const EdgeInsets.only(top: 4),
                      color: tokens.line,
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(bottom: isLast ? 0 : 12),
              child: Card(
                margin: EdgeInsets.zero,
                clipBehavior: Clip.antiAlias,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      SizedBox(
                        width: double.infinity,
                        child: Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 8,
                          runSpacing: 4,
                          children: [
                            Wrap(
                              crossAxisAlignment: WrapCrossAlignment.center,
                              spacing: 7,
                              runSpacing: 4,
                              children: [
                                Text(
                                  'v${entry.version}',
                                  style: JournalTheme.monoMeta(
                                    fontSize: 14,
                                    fontWeight: FontWeight.w700,
                                    color: highlightColor,
                                  ),
                                ),
                                if (isCurrent)
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 6,
                                      vertical: 1.5,
                                    ),
                                    decoration: BoxDecoration(
                                      color:
                                          tokens.accent.withValues(alpha: 0.14),
                                      borderRadius: BorderRadius.circular(5),
                                    ),
                                    child: Text(
                                      '当前',
                                      style: TextStyle(
                                        fontSize: 10.5,
                                        fontWeight: FontWeight.w600,
                                        color: tokens.accent,
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                            if (entry.date.isNotEmpty)
                              Text(
                                entry.date,
                                style: JournalTheme.monoMeta(
                                  fontSize: 11,
                                  color: tokens.subtle,
                                ),
                              ),
                          ],
                        ),
                      ),
                      if (entry.summary.isNotEmpty) ...[
                        const SizedBox(height: 6),
                        Text(
                          entry.summary,
                          style: TextStyle(
                            fontSize: 13.5,
                            fontWeight: FontWeight.w600,
                            height: 1.4,
                            color: tokens.ink,
                          ),
                        ),
                      ],
                      if (entry.highlights.isNotEmpty) ...[
                        const SizedBox(height: 8),
                        for (var i = 0; i < entry.highlights.length; i++)
                          Padding(
                            padding: EdgeInsets.only(
                              bottom: i == entry.highlights.length - 1 ? 0 : 4,
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Padding(
                                  padding: const EdgeInsets.only(top: 6.5, right: 7),
                                  child: Container(
                                    width: 4,
                                    height: 4,
                                    decoration: BoxDecoration(
                                      color: tokens.subtle,
                                      shape: BoxShape.circle,
                                    ),
                                  ),
                                ),
                                Expanded(
                                  child: Text.rich(
                                    TextSpan(
                                      children: buildInlineMarkdownSpans(
                                        entry.highlights[i],
                                        baseStyle: TextStyle(
                                          fontSize: 12.5,
                                          height: 1.45,
                                          color: tokens.muted,
                                        ),
                                        tokens: tokens,
                                      ),
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
