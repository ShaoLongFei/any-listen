import 'dart:async';

// ignore: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
import '../../core/player/source_preference_store.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';

/// Journal-styled bottom sheet allowing mobile users to inspect candidate
/// versions across platforms (`wy`, `tx`, `kg`, `kw`, `mg`) and one-click switch
/// playback while optionally remembering the per-track source preference locally.
class SourceSwitcherSheet extends ConsumerStatefulWidget {
  const SourceSwitcherSheet({super.key, this.initialTrack});

  final MusicTrack? initialTrack;

  static Future<void> open(BuildContext context, {MusicTrack? track}) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => FractionallySizedBox(
        heightFactor: 0.78,
        child: SourceSwitcherSheet(initialTrack: track),
      ),
    );
  }

  @override
  ConsumerState<SourceSwitcherSheet> createState() => _SourceSwitcherSheetState();
}

class _SourceSwitcherSheetState extends ConsumerState<SourceSwitcherSheet> {
  bool _loading = true;
  bool _rememberPreference = true;
  String? _switchingKey;
  String? _error;
  List<TrackSourceCandidate> _candidates = const [];
  TrackSourcePreference? _preference;
  int _scanSeq = 0;

  MusicTrack? _resolveTargetTrack() {
    return widget.initialTrack ??
        ref.read(mobileServicesProvider).audioHandler.snapshot.currentTrack;
  }

  @override
  void initState() {
    super.initState();
    unawaited(_scanCandidates());
  }

  Future<void> _scanCandidates() async {
    final target = _resolveTargetTrack();
    if (target == null) {
      if (mounted) {
        setState(() {
          _loading = false;
          _candidates = const [];
        });
      }
      return;
    }
    final seq = ++_scanSeq;
    if (mounted) {
      setState(() {
        _loading = true;
        _error = null;
      });
    }
    try {
      final services = ref.read(mobileServicesProvider);
      final result = await SourceCandidateDiscovery.discover(
        currentTrack: target,
        catalog: services.catalog,
        sourcePool: services.sourcePool,
        scorer: services.scorer,
        cacheProxy: services.cacheProxy,
        preferenceStore: services.resolver.preferenceStore,
        downloadStore: services.downloadStore,
      );
      if (!mounted || seq != _scanSeq) return;
      setState(() {
        _candidates = result.candidates;
        _preference = result.preference;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || seq != _scanSeq) return;
      setState(() {
        _error = e.toString();
        _loading = false;
      });
    }
  }

  Future<void> _selectCandidate(TrackSourceCandidate candidate) async {
    if (candidate.status == TrackSourceCandidateStatus.unavailable ||
        candidate.isCurrent ||
        _switchingKey != null) {
      return;
    }
    final key = '${candidate.platform}:${candidate.musicId}';
    setState(() => _switchingKey = key);
    try {
      final handler = ref.read(mobileServicesProvider).audioHandler;
      await handler.switchCurrentTrackSource(
        candidate.track,
        rememberPreference: _rememberPreference,
      );
      if (mounted) Navigator.of(context).pop();
    } finally {
      if (mounted) setState(() => _switchingKey = null);
    }
  }

  void _clearPreference() {
    final target = _resolveTargetTrack();
    if (target == null) return;
    final cleared =
        ref.read(mobileServicesProvider).resolver.preferenceStore.clearPreference(target);
    if (!cleared || !mounted) return;
    setState(() {
      _preference = null;
      _candidates = _candidates
          .map(
            (c) => TrackSourceCandidate(
              platform: c.platform,
              musicId: c.musicId,
              name: c.name,
              singer: c.singer,
              albumName: c.albumName,
              interval: c.interval,
              durationSec: c.durationSec,
              qualitys: c.qualitys,
              bestQuality: c.bestQuality,
              latencyMs: c.latencyMs,
              healthScore: c.healthScore,
              isCurrent: c.isCurrent,
              isPreferred: false,
              status: c.status,
              track: c.track,
            ),
          )
          .toList();
    });
  }

  static String _shortQualityLabel(String? q) {
    return switch (q) {
      'flac24bit' => 'Hi-Res',
      'flac' => 'FLAC',
      'wav' => 'WAV',
      'dolby' => 'Dolby',
      'master' => 'Master',
      null => '',
      _ => q,
    };
  }

  static String _statusLabel(TrackSourceCandidateStatus status) {
    return switch (status) {
      TrackSourceCandidateStatus.cached => '已缓存',
      TrackSourceCandidateStatus.ready => '可用',
      TrackSourceCandidateStatus.previewBlocked => '试听拦截',
      TrackSourceCandidateStatus.unavailable => '暂不可用',
    };
  }

  static Color _platformTint(String platform, AppSkinTokens tokens) {
    return switch (platform) {
      'wy' => const Color(0xFFB43131),
      'tx' => const Color(0xFF257348),
      'kg' => const Color(0xFF225CA6),
      'kw' => const Color(0xFF8F6015),
      'mg' => const Color(0xFF832F6D),
      _ => tokens.accent,
    };
  }

  @override
  Widget build(BuildContext context) {
    final target = _resolveTargetTrack();
    final tokens = context.skinTokens;
    final cs = Theme.of(context).colorScheme;

    return SafeArea(
      top: false,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 2, 12, 10),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '一键换源 / 切换版本',
                        style: JournalTheme.displaySerif(
                          fontSize: 19,
                          color: tokens.ink,
                        ),
                      ),
                      if (target != null)
                        Text(
                          '${target.name} · ${target.singer}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(fontSize: 12, color: tokens.muted),
                        ),
                    ],
                  ),
                ),
                IconButton(
                  tooltip: '重新扫描',
                  onPressed: _loading ? null : _scanCandidates,
                  icon: _loading
                      ? SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                            strokeWidth: 2,
                            color: cs.primary,
                          ),
                        )
                      : Icon(Icons.refresh_rounded, color: tokens.muted),
                ),
              ],
            ),
          ),

          // Remember preference toggle bar
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
            decoration: BoxDecoration(
              color: tokens.side,
              border: Border.symmetric(
                horizontal: BorderSide(color: tokens.line, width: 0.8),
              ),
            ),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '切换并记住偏好',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: tokens.ink,
                        ),
                      ),
                      Text(
                        '下次播放自动优先使用所选平台音源',
                        style: TextStyle(fontSize: 11, color: tokens.muted),
                      ),
                    ],
                  ),
                ),
                if (_preference != null) ...[
                  TextButton(
                    style: TextButton.styleFrom(
                      visualDensity: VisualDensity.compact,
                      foregroundColor: tokens.error,
                    ),
                    onPressed: _clearPreference,
                    child: Text(
                      '清除(${MusicPlatform.fromId(_preference!.platform).label})',
                      style: const TextStyle(fontSize: 11.5),
                    ),
                  ),
                  const SizedBox(width: 4),
                ],
                Switch(
                  value: _rememberPreference,
                  onChanged: (v) => setState(() => _rememberPreference = v),
                ),
              ],
            ),
          ),

          Expanded(
            child: _buildBody(context, tokens, cs),
          ),
        ],
      ),
    );
  }

  Widget _buildBody(
    BuildContext context,
    AppSkinTokens tokens,
    ColorScheme cs,
  ) {
    if (_loading && _candidates.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            CircularProgressIndicator(strokeWidth: 2.2, color: cs.primary),
            const SizedBox(height: 12),
            Text(
              '正在跨平台检索可用音源与音质...',
              style: TextStyle(fontSize: 12.5, color: tokens.muted),
            ),
          ],
        ),
      );
    }

    if (_error != null && _candidates.isEmpty) {
      return Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              '扫描候选音源失败',
              style: TextStyle(fontSize: 13.5, color: tokens.error),
            ),
            const SizedBox(height: 10),
            FilledButton.tonal(
              onPressed: _scanCandidates,
              child: const Text('重试扫描'),
            ),
          ],
        ),
      );
    }

    if (_candidates.isEmpty) {
      return Center(
        child: Text(
          '暂未发现其他可用音源版本',
          style: TextStyle(fontSize: 13, color: tokens.muted),
        ),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
      itemCount: _candidates.length,
      separatorBuilder: (_, _) => const SizedBox(height: 8),
      itemBuilder: (context, index) {
        final cand = _candidates[index];
        final candKey = '${cand.platform}:${cand.musicId}';
        final isSwitching = _switchingKey == candKey;
        final unavailable = cand.status == TrackSourceCandidateStatus.unavailable;
        final disabled = unavailable || cand.isCurrent || _switchingKey != null;
        final platColor = _platformTint(cand.platform, tokens);
        final statusBg = switch (cand.status) {
          TrackSourceCandidateStatus.cached => tokens.successWash,
          TrackSourceCandidateStatus.ready => tokens.washSoft,
          TrackSourceCandidateStatus.previewBlocked => tokens.warningWash,
          TrackSourceCandidateStatus.unavailable => tokens.errorWash,
        };
        final statusFg = switch (cand.status) {
          TrackSourceCandidateStatus.cached => tokens.success,
          TrackSourceCandidateStatus.ready => tokens.muted,
          TrackSourceCandidateStatus.previewBlocked => tokens.warning,
          TrackSourceCandidateStatus.unavailable => tokens.error,
        };
        final latencyColor = cand.latencyMs == null
            ? tokens.subtle
            : cand.latencyMs! <= 160
                ? tokens.success
                : cand.latencyMs! <= 420
                    ? tokens.warning
                    : tokens.error;

        return Opacity(
          opacity: unavailable ? 0.56 : 1.0,
          child: Material(
            color: cand.isCurrent
                ? tokens.accent.withValues(alpha: 0.08)
                : tokens.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(12),
              side: BorderSide(
                color: cand.isCurrent ? tokens.accent : tokens.line,
                width: cand.isCurrent ? 1.2 : 0.9,
              ),
            ),
            clipBehavior: Clip.antiAlias,
            child: InkWell(
              onTap: disabled ? null : () => unawaited(_selectCandidate(cand)),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 11),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            spacing: 6,
                            runSpacing: 4,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 7,
                                  vertical: 2,
                                ),
                                decoration: BoxDecoration(
                                  color: platColor.withValues(alpha: 0.14),
                                  borderRadius: BorderRadius.circular(5),
                                ),
                                child: Text(
                                  MusicPlatform.fromId(cand.platform).label,
                                  style: TextStyle(
                                    fontSize: 11,
                                    fontWeight: FontWeight.w700,
                                    color: platColor,
                                  ),
                                ),
                              ),
                              if (cand.bestQuality != null)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 6,
                                    vertical: 1.5,
                                  ),
                                  decoration: BoxDecoration(
                                    color: tokens.paper,
                                    borderRadius: BorderRadius.circular(5),
                                    border: Border.all(
                                      color: tokens.lineStrong,
                                      width: 0.8,
                                    ),
                                  ),
                                  child: Text(
                                    _shortQualityLabel(cand.bestQuality),
                                    style: JournalTheme.monoMeta(
                                      fontSize: 10.5,
                                      color: tokens.ink,
                                    ),
                                  ),
                                ),
                              if (cand.isCurrent)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 7,
                                    vertical: 1.5,
                                  ),
                                  decoration: BoxDecoration(
                                    color: tokens.accent,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: Text(
                                    '当前播放',
                                    style: TextStyle(
                                      fontSize: 10.5,
                                      fontWeight: FontWeight.w600,
                                      color: tokens.accentInk,
                                    ),
                                  ),
                                ),
                              if (cand.isPreferred)
                                Container(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 7,
                                    vertical: 1.5,
                                  ),
                                  decoration: BoxDecoration(
                                    color: tokens.warningWash,
                                    borderRadius: BorderRadius.circular(999),
                                  ),
                                  child: Text(
                                    '★ 偏好',
                                    style: TextStyle(
                                      fontSize: 10.5,
                                      fontWeight: FontWeight.w600,
                                      color: tokens.warning,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                          const SizedBox(height: 5),
                          Text(
                            cand.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                              color: tokens.ink,
                            ),
                          ),
                          const SizedBox(height: 3),
                          Row(
                            children: [
                              Expanded(
                                child: Text(
                                  [
                                    cand.singer,
                                    if (cand.albumName.isNotEmpty) cand.albumName,
                                  ].join(' · '),
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontSize: 11.5,
                                    color: tokens.muted,
                                  ),
                                ),
                              ),
                              if (cand.interval != null) ...[
                                const SizedBox(width: 8),
                                Text(
                                  cand.interval!,
                                  style: JournalTheme.monoMeta(
                                    fontSize: 11,
                                    color: tokens.subtle,
                                  ),
                                ),
                              ],
                              const SizedBox(width: 8),
                              Container(
                                width: 6,
                                height: 6,
                                decoration: BoxDecoration(
                                  color: latencyColor,
                                  shape: BoxShape.circle,
                                ),
                              ),
                              const SizedBox(width: 4),
                              Text(
                                cand.latencyMs != null ? '${cand.latencyMs} ms' : '待测',
                                style: JournalTheme.monoMeta(
                                  fontSize: 11,
                                  color: latencyColor,
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 10),
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 8,
                            vertical: 2.5,
                          ),
                          decoration: BoxDecoration(
                            color: statusBg,
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: Text(
                            _statusLabel(cand.status),
                            style: TextStyle(
                              fontSize: 10.5,
                              fontWeight: FontWeight.w600,
                              color: statusFg,
                            ),
                          ),
                        ),
                        if (!cand.isCurrent && !unavailable) ...[
                          const SizedBox(height: 6),
                          isSwitching
                              ? SizedBox(
                                  width: 14,
                                  height: 14,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: tokens.accent,
                                  ),
                                )
                              : Text(
                                  '切换',
                                  style: TextStyle(
                                    fontSize: 12,
                                    fontWeight: FontWeight.w600,
                                    color: tokens.accent,
                                  ),
                                ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
        );
      },
    );
  }
}
