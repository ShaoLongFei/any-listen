import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/player/sound_effect_controller.dart';
import '../../theme/journal_theme.dart';

/// Material Design 3 JamesDSP Sound Effects & Equalizer bottom sheet:
/// - 10-band EQ (mapped to JamesDSP 15-band IIR MultimodalEQ) + all 9 Desktop presets + custom presets
/// - Dynamic Bass Boost (DBB), Vacuum Tube Modeling, Post Gain + Limiter
/// - Stereo Enhancement (Warped Polyphase) & BS2B / HRTF 3D Surround Crossfeed
/// - Progenitor2 Studio Reverb (9 room/hall/plate presets)
/// - Native Media3 Playback Speed (0.50x–2.00x) & Pitch Shifter (0.50x–1.50x)
class SoundEffectSheet extends ConsumerWidget {
  const SoundEffectSheet({super.key});

  static Future<void> open(BuildContext context) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => const FractionallySizedBox(
        heightFactor: 0.88,
        child: SoundEffectSheet(),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final fx = ref.read(mobileServicesProvider).soundEffects;
    final state = ref.watch(soundEffectStateProvider).asData?.value ?? fx.state;
    final cs = Theme.of(context).colorScheme;

    return SafeArea(
      top: false,
      child: Column(
        children: [
          // Header
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 2, 14, 10),
            child: Row(
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'JamesDSP 音效',
                      style: JournalTheme.displaySerif(fontSize: 19),
                    ),
                    Text(
                      state.jamesDspActive ? '原生 PCM 实时引擎 · 已就绪' : '系统均衡器兜底模式',
                      style: TextStyle(fontSize: 11, color: cs.onSurfaceVariant),
                    ),
                  ],
                ),
                const Spacer(),
                TextButton(
                  onPressed: fx.resetAll,
                  child: const Text('全部重置'),
                ),
                const SizedBox(width: 4),
                Switch(
                  value: state.enabled,
                  onChanged: fx.setEnabled,
                ),
              ],
            ),
          ),
          const Divider(height: 1),

          // Scrollable content wrapped in ClipRect + transparent Material to prevent bleed-through
          Expanded(
            child: ClipRect(
              child: Material(
                type: MaterialType.transparency,
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
                  children: [
                    // 0. Unified Loudness Normalization (-14 LUFS + Anti-Clipping Limiter)
                    _EffectCard(
                      title: '统一响度均衡 (-14 LUFS)',
                      trailing: Switch(
                        key: const Key('sound_effect_loudness_switch'),
                        value: state.loudnessNormalizationEnabled,
                        onChanged: fx.setLoudnessNormalizationEnabled,
                      ),
                      child: Text(
                        '自动将跨曲目响度平衡至 -14 LUFS，并启用 -1 dBFS 防削波限幅器保护。',
                        style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
                      ),
                    ),
                    const SizedBox(height: 12),

                    // 1. Equalizer (Desktop-parity 10-band -> JamesDSP 15-band IIR MultimodalEQ)
                    _EffectCard(
                      title: '10 段均衡器',
                      trailing: TextButton(
                        onPressed: fx.resetEq,
                        style: TextButton.styleFrom(
                          visualDensity: VisualDensity.compact,
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                        ),
                        child: const Text('重置'),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            spacing: 7,
                            runSpacing: 7,
                            children: [
                              for (final preset in kBuiltInEqPresets)
                                ChoiceChip(
                                  label: Text(preset.name),
                                  selected: state.enabled && state.activePresetId == preset.id,
                                  visualDensity: VisualDensity.compact,
                                  onSelected: (_) => fx.applyEqPreset(preset),
                                ),
                              for (final preset in state.customPresets)
                                InputChip(
                                  label: Text(preset.name),
                                  selected: state.enabled && state.activePresetId == preset.id,
                                  visualDensity: VisualDensity.compact,
                                  onSelected: (_) => fx.applyEqPreset(preset),
                                  onDeleted: () => fx.deleteCustomPreset(preset.id),
                                ),
                              ActionChip(
                                avatar: Icon(Icons.add_rounded, size: 16, color: cs.primary),
                                label: const Text('保存预设'),
                                visualDensity: VisualDensity.compact,
                                onPressed: () => _promptSavePreset(context, fx),
                              ),
                            ],
                          ),
                          const SizedBox(height: 12),
                          for (final band in state.bands)
                            _BandSliderRow(
                              label: band.label,
                              value: band.gainDb,
                              min: state.minDb,
                              max: state.maxDb,
                              enabled: state.enabled,
                              onChanged: (v) => fx.setBandGain(band.index, v),
                            ),
                        ],
                      ),
                    ),

                    const SizedBox(height: 14),

                    // 2. Dynamic Bass, Vacuum Tube & Post Gain (protected by JLimiter)
                    _EffectCard(
                      title: '动态低音与音色增强',
                      subtitle: '心理声学动态低音 · 电子管暖声 · 防削波限幅',
                      child: Column(
                        children: [
                          _LabeledSlider(
                            label: '动态重低音 (DBB)',
                            valueText: '+${state.bassGainDb.toStringAsFixed(1)} dB',
                            value: state.bassGainDb,
                            min: 0.0,
                            max: 15.0,
                            onChanged: fx.setBassGainDb,
                          ),
                          _LabeledSlider(
                            label: '电子管暖声 (Tube)',
                            valueText: '+${state.tubeDriveDb.toStringAsFixed(1)} dB',
                            value: state.tubeDriveDb,
                            min: 0.0,
                            max: 12.0,
                            onChanged: fx.setTubeDriveDb,
                          ),
                          _LabeledSlider(
                            label: '响度增益 (Post Gain)',
                            valueText: '+${state.postGainDb.toStringAsFixed(1)} dB',
                            value: state.postGainDb,
                            min: 0.0,
                            max: 12.0,
                            onChanged: fx.setPostGainDb,
                          ),
                        ],
                      ),
                    ),

                    const SizedBox(height: 14),

                    // 3. Stereo Enhancement & BS2B / HRTF 3D Surround
                    _EffectCard(
                      title: '立体声拓宽与 3D 环绕',
                      subtitle: '多相声场拓宽 + BS2B / HRTF 双耳空间化',
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _LabeledSlider(
                            label: '立体声场拓宽',
                            valueText: '${(state.stereoLevel * 100).round()}%',
                            value: state.stereoLevel,
                            min: 0.0,
                            max: 1.0,
                            onChanged: fx.setStereoLevel,
                          ),
                          const SizedBox(height: 8),
                          Text(
                            '耳机声场 / 3D HRTF 模式',
                            style: TextStyle(fontSize: 12.5, color: cs.onSurfaceVariant),
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 7,
                            runSpacing: 7,
                            children: CrossfeedMode.values.map((mode) {
                              final selected = (mode == CrossfeedMode.off &&
                                      (!state.enabled || state.crossfeed == CrossfeedMode.off)) ||
                                  (state.enabled && state.crossfeed == mode);
                              return ChoiceChip(
                                label: Text(mode.label),
                                selected: selected,
                                visualDensity: VisualDensity.compact,
                                onSelected: (_) => fx.setCrossfeed(mode),
                              );
                            }).toList(),
                          ),
                        ],
                      ),
                    ),

                    const SizedBox(height: 14),

                    // 4. Progenitor2 Studio Reverb
                    _EffectCard(
                      title: '空间混响 (Progenitor2)',
                      child: Wrap(
                        spacing: 7,
                        runSpacing: 7,
                        children: ReverbPreset.values.map((preset) {
                          final selected = (preset == ReverbPreset.none &&
                                  (!state.enabled || state.reverb == ReverbPreset.none)) ||
                              (state.enabled && state.reverb == preset);
                          return ChoiceChip(
                            label: Text(preset.label),
                            selected: selected,
                            visualDensity: VisualDensity.compact,
                            onSelected: (_) => fx.setReverb(preset),
                          );
                        }).toList(),
                      ),
                    ),

                    const SizedBox(height: 14),

                    // 5. Speed & Pitch
                    _EffectCard(
                      title: '倍速与变调',
                      subtitle: '原生 Media3 实时处理，独立于音效总开关',
                      trailing: TextButton(
                        onPressed: () async {
                          await fx.setSpeed(1.0);
                          await fx.setPitch(1.0);
                        },
                        style: TextButton.styleFrom(
                          visualDensity: VisualDensity.compact,
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                        ),
                        child: const Text('恢复 1.0x'),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _LabeledSlider(
                            label: '播放倍速',
                            valueText: '${state.speed.toStringAsFixed(2)}x',
                            value: state.speed,
                            min: 0.5,
                            max: 2.0,
                            divisions: 30,
                            onChanged: fx.setSpeed,
                          ),
                          const SizedBox(height: 4),
                          Wrap(
                            spacing: 7,
                            children: const [0.75, 1.0, 1.25, 1.5, 2.0].map((rate) {
                              return ChoiceChip(
                                label: Text('${rate}x'),
                                selected: (state.speed - rate).abs() < 0.01,
                                visualDensity: VisualDensity.compact,
                                onSelected: (_) => fx.setSpeed(rate),
                              );
                            }).toList(),
                          ),
                          const SizedBox(height: 12),
                          _LabeledSlider(
                            label: '音调升降',
                            valueText: '${state.pitch.toStringAsFixed(2)}x',
                            value: state.pitch,
                            min: 0.5,
                            max: 1.5,
                            divisions: 20,
                            onChanged: fx.setPitch,
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _promptSavePreset(
    BuildContext context,
    SoundEffectController fx,
  ) async {
    final ctrl = TextEditingController();
    final name = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('保存均衡器预设'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          maxLength: 16,
          decoration: const InputDecoration(
            hintText: '输入预设名称，如：夜跑低音',
          ),
          onSubmitted: (v) => Navigator.pop(ctx, v),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (name != null && name.trim().isNotEmpty) {
      fx.saveCustomPreset(name);
    }
  }
}

class _EffectCard extends StatelessWidget {
  const _EffectCard({
    required this.title,
    required this.child,
    this.subtitle,
    this.trailing,
  });

  final String title;
  final String? subtitle;
  final Widget? trailing;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      decoration: BoxDecoration(
        color: cs.surfaceContainerLow,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                        color: cs.onSurface,
                      ),
                    ),
                    if (subtitle != null)
                      Text(
                        subtitle!,
                        style: TextStyle(fontSize: 11.5, color: cs.onSurfaceVariant),
                      ),
                  ],
                ),
              ),
              if (trailing != null) trailing!,
            ],
          ),
          const SizedBox(height: 10),
          child,
        ],
      ),
    );
  }
}

class _BandSliderRow extends StatelessWidget {
  const _BandSliderRow({
    required this.label,
    required this.value,
    required this.min,
    required this.max,
    required this.enabled,
    required this.onChanged,
  });

  final String label;
  final double value;
  final double min;
  final double max;
  final bool enabled;
  final ValueChanged<double> onChanged;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final sign = value > 0.05 ? '+' : '';
    return SizedBox(
      height: 32,
      child: Row(
        children: [
          SizedBox(
            width: 44,
            child: Text(
              label,
              style: JournalTheme.monoMeta(
                fontSize: 11.5,
                color: cs.onSurfaceVariant,
              ),
            ),
          ),
          Expanded(
            child: SliderTheme(
              data: SliderTheme.of(context).copyWith(
                trackHeight: 3.5,
                thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 7),
                overlayShape: const RoundSliderOverlayShape(overlayRadius: 14),
              ),
              child: Slider(
                value: value.clamp(min, max),
                min: min,
                max: max,
                activeColor: enabled ? cs.primary : cs.outline,
                onChanged: onChanged,
              ),
            ),
          ),
          SizedBox(
            width: 52,
            child: Text(
              '$sign${value.toStringAsFixed(1)}dB',
              textAlign: TextAlign.right,
              style: JournalTheme.monoMeta(
                fontSize: 11,
                fontWeight: value.abs() > 0.05 ? FontWeight.w700 : FontWeight.w500,
                color: enabled && value.abs() > 0.05 ? cs.primary : cs.onSurfaceVariant,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _LabeledSlider extends StatelessWidget {
  const _LabeledSlider({
    required this.label,
    required this.valueText,
    required this.value,
    required this.min,
    required this.max,
    required this.onChanged,
    this.divisions,
  });

  final String label;
  final String valueText;
  final double value;
  final double min;
  final double max;
  final int? divisions;
  final ValueChanged<double> onChanged;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                label,
                style: TextStyle(fontSize: 13, color: cs.onSurface),
              ),
            ),
            Text(
              valueText,
              style: JournalTheme.monoMeta(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: cs.primary,
              ),
            ),
          ],
        ),
        SliderTheme(
          data: SliderTheme.of(context).copyWith(
            trackHeight: 3.5,
            thumbShape: const RoundSliderThumbShape(enabledThumbRadius: 7),
            overlayShape: const RoundSliderOverlayShape(overlayRadius: 14),
          ),
          child: Slider(
            value: value.clamp(min, max),
            min: min,
            max: max,
            divisions: divisions,
            onChanged: onChanged,
          ),
        ),
      ],
    );
  }
}
