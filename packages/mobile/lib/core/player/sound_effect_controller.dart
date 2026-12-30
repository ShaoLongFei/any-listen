import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math' as math;

import 'package:just_audio/just_audio.dart';

import '../storage/mobile_database.dart';
import 'jamesdsp_player_bridge.dart';
import 'loudness_normalizer.dart';

/// Standard 10-band center frequencies matching Desktop UI (`packages/view-main/src/plugins/player/index.ts`).
const List<int> kDesktopEqFreqs = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
const List<double> kDesktopEqFreqsDouble = [
  31,
  62,
  125,
  250,
  500,
  1000,
  2000,
  4000,
  8000,
  16000,
];

/// Native 15-band JamesDSP MultimodalEQ frequency axis.
const List<double> kJamesDspEqFreqs15 = [
  25,
  40,
  63,
  100,
  160,
  250,
  400,
  630,
  1000,
  1600,
  2500,
  4000,
  6300,
  10000,
  16000,
];

/// JamesDSP Progenitor2 studio reverb presets (mapped directly to `sf_reverb_preset` enum in `jdsp_header.h`).
enum ReverbPreset {
  none(-1, '关闭'),
  smallRoom(7, '小房间'), // SF_REVERB_PRESET_SMALLROOM1
  mediumRoom(9, '中房间'), // SF_REVERB_PRESET_MEDIUMROOM1
  largeRoom(11, '大房间'), // SF_REVERB_PRESET_LARGEROOM1
  smallHall(1, '小大厅'), // SF_REVERB_PRESET_SMALLHALL1
  mediumHall(3, '中大厅'), // SF_REVERB_PRESET_MEDIUMHALL1
  largeHall(5, '音乐厅'), // SF_REVERB_PRESET_LARGEHALL1
  plateHigh(15, '高频金属板'), // SF_REVERB_PRESET_PLATEHIGH
  plateLow(16, '低频金属板'), // SF_REVERB_PRESET_PLATELOW
  longReverb(17, '教堂长混响'); // SF_REVERB_PRESET_LONGREVERB1

  const ReverbPreset(this.code, this.label);
  final int code;
  final String label;

  static ReverbPreset fromCode(int code) {
    return ReverbPreset.values.firstWhere(
      (p) => p.code == code,
      orElse: () => ReverbPreset.none,
    );
  }
}

/// JamesDSP Crossfeed / BS2B / HRTF 3D surround modes (`CrossfeedChangeMode` 0..5).
enum CrossfeedMode {
  off(-1, '关闭'),
  bs2bLight(0, 'BS2B 轻度'),
  bs2bStandard(1, 'BS2B 标准'),
  hrtfCrossfeed(2, 'HRTF 声场'),
  hrtfSurround1(3, 'HRTF 环绕 1'),
  hrtfSurround2(4, 'HRTF 环绕 2'),
  hrtfSurround3(5, 'HRTF 环绕 3');

  const CrossfeedMode(this.code, this.label);
  final int code;
  final String label;

  static CrossfeedMode fromCode(int code) {
    return CrossfeedMode.values.firstWhere(
      (m) => m.code == code,
      orElse: () => CrossfeedMode.off,
    );
  }
}

class EqPreset {
  const EqPreset({
    required this.id,
    required this.name,
    required this.bandsDb,
    this.isCustom = false,
  });

  final String id;
  final String name;
  final Map<int, double> bandsDb;
  final bool isCustom;

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'bandsDb': {for (final e in bandsDb.entries) '${e.key}': e.value},
        'isCustom': isCustom,
      };

  static EqPreset? fromJson(Map<String, dynamic> json) {
    final id = json['id']?.toString().trim() ?? '';
    final name = json['name']?.toString().trim() ?? '';
    if (id.isEmpty || name.isEmpty) return null;
    final rawBands = json['bandsDb'];
    final map = <int, double>{};
    if (rawBands is Map) {
      for (final entry in rawBands.entries) {
        final hz = int.tryParse(entry.key.toString());
        final db = (entry.value is num) ? (entry.value as num).toDouble() : null;
        if (hz != null && db != null && db.isFinite) {
          map[hz] = db.clamp(-15.0, 15.0);
        }
      }
    }
    return EqPreset(
      id: id,
      name: name,
      bandsDb: map,
      isCustom: json['isCustom'] == true,
    );
  }
}

/// All 9 Desktop EQ presets ported verbatim + flat baseline.
const List<EqPreset> kBuiltInEqPresets = [
  EqPreset(
    id: 'flat',
    name: '原声',
    bandsDb: {31: 0, 62: 0, 125: 0, 250: 0, 500: 0, 1000: 0, 2000: 0, 4000: 0, 8000: 0, 16000: 0},
  ),
  EqPreset(
    id: 'pop',
    name: '流行',
    bandsDb: {31: 6, 62: 5, 125: -3, 250: -2, 500: 5, 1000: 4, 2000: -4, 4000: -3, 8000: 6, 16000: 4},
  ),
  EqPreset(
    id: 'dance',
    name: '舞曲',
    bandsDb: {31: 4, 62: 3, 125: -4, 250: -6, 500: 0, 1000: 0, 2000: 3, 4000: 4, 8000: 4, 16000: 5},
  ),
  EqPreset(
    id: 'rock',
    name: '摇滚',
    bandsDb: {31: 7, 62: 6, 125: 2, 250: 1, 500: -3, 1000: -4, 2000: 2, 4000: 1, 8000: 4, 16000: 5},
  ),
  EqPreset(
    id: 'classical',
    name: '古典',
    bandsDb: {31: 6, 62: 7, 125: 1, 250: 2, 500: -1, 1000: 1, 2000: -4, 4000: -6, 8000: -7, 16000: -8},
  ),
  EqPreset(
    id: 'vocal',
    name: '人声',
    bandsDb: {31: -5, 62: -6, 125: -4, 250: -3, 500: 3, 1000: 4, 2000: 5, 4000: 4, 8000: -3, 16000: -3},
  ),
  EqPreset(
    id: 'slow',
    name: '慢歌',
    bandsDb: {31: 5, 62: 4, 125: 2, 250: 0, 500: -2, 1000: 0, 2000: 3, 4000: 6, 8000: 7, 16000: 8},
  ),
  EqPreset(
    id: 'electronic',
    name: '电子乐',
    bandsDb: {31: 6, 62: 5, 125: 0, 250: -5, 500: -4, 1000: 0, 2000: 6, 4000: 8, 8000: 8, 16000: 7},
  ),
  EqPreset(
    id: 'subwoofer',
    name: '重低音',
    bandsDb: {31: 8, 62: 7, 125: 5, 250: 4, 500: 0, 1000: 0, 2000: 0, 4000: 0, 8000: 0, 16000: 0},
  ),
  EqPreset(
    id: 'soft',
    name: '柔和',
    bandsDb: {31: -5, 62: -5, 125: -4, 250: -4, 500: 3, 1000: 2, 2000: 4, 4000: 4, 8000: 0, 16000: 0},
  ),
];

/// Log-frequency interpolation for mapping 10-band curves cleanly onto JamesDSP's 15 bands (or fallback 5 bands).
double interpolateEqGainAtHz(double targetHz, Map<int, double> curveDb) {
  if (curveDb.isEmpty) return 0.0;
  final sorted = curveDb.entries.toList()..sort((a, b) => a.key.compareTo(b.key));
  if (targetHz <= sorted.first.key) return sorted.first.value;
  if (targetHz >= sorted.last.key) return sorted.last.value;

  final logTarget = math.log(targetHz);
  for (var i = 0; i < sorted.length - 1; i++) {
    final lo = sorted[i];
    final hi = sorted[i + 1];
    if (targetHz >= lo.key && targetHz <= hi.key) {
      final logLo = math.log(lo.key);
      final logHi = math.log(hi.key);
      final t = (logHi - logLo) > 0 ? (logTarget - logLo) / (logHi - logLo) : 0.0;
      return lo.value + (hi.value - lo.value) * t;
    }
  }
  return 0.0;
}

class EqBandInfo {
  const EqBandInfo({
    required this.index,
    required this.centerHz,
    required this.gainDb,
  });

  final int index;
  final double centerHz;
  final double gainDb;

  String get label {
    if (centerHz >= 1000) {
      final khz = centerHz / 1000.0;
      return khz == khz.roundToDouble() ? '${khz.round()}k' : '${khz.toStringAsFixed(1)}k';
    }
    return '${centerHz.round()}Hz';
  }
}

class SoundEffectState {
  const SoundEffectState({
    this.enabled = false,
    this.activePresetId = 'flat',
    this.bandGainsDb = const [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    this.bandCenterHz = kDesktopEqFreqsDouble,
    this.minDb = -15.0,
    this.maxDb = 15.0,
    this.bassGainDb = 0.0,
    this.stereoLevel = 0.0,
    this.crossfeed = CrossfeedMode.off,
    this.reverb = ReverbPreset.none,
    this.tubeDriveDb = 0.0,
    this.postGainDb = 0.0,
    this.speed = 1.0,
    this.pitch = 1.0,
    this.loudnessNormalizationEnabled = true,
    this.loudnessTargetLufs = LoudnessConstants.defaultTargetLufs,
    this.customPresets = const [],
    this.jamesDspActive = false,
  });

  final bool enabled;
  final String activePresetId;
  final List<double> bandGainsDb;
  final List<double> bandCenterHz;
  final double minDb;
  final double maxDb;

  /// JamesDSP Dynamic Bass Boost (0.0 .. 15.0 dB)
  final double bassGainDb;

  /// JamesDSP Warped Polyphase Stereo Enhancement (0.0 .. 1.0)
  final double stereoLevel;

  /// JamesDSP BS2B / HRTF 3D surround mode
  final CrossfeedMode crossfeed;

  /// JamesDSP Progenitor2 Studio Reverb preset
  final ReverbPreset reverb;

  /// JamesDSP Vacuum Tube Modeling drive (0.0 .. 12.0 dB)
  final double tubeDriveDb;

  /// JamesDSP Post Gain (0.0 .. +12.0 dB, protected by JLimiter)
  final double postGainDb;

  /// Native Media3 playback speed (0.50 .. 2.00x)
  final double speed;

  /// Native Media3 pitch shifter (0.50 .. 1.50x)
  final double pitch;

  /// Unified loudness normalization (-14 LUFS + anti-clipping headroom limiter)
  final bool loudnessNormalizationEnabled;

  /// Target loudness in LUFS (default -14.0 LUFS)
  final double loudnessTargetLufs;

  final List<EqPreset> customPresets;
  final bool jamesDspActive;

  bool get hasAnyActiveEffect {
    final speedChanged = (speed - 1.0).abs() > 0.005;
    final pitchChanged = (pitch - 1.0).abs() > 0.005;
    if (speedChanged || pitchChanged) return true;
    if (!enabled) return false;
    final hasEq = bandGainsDb.any((g) => g.abs() > 0.05);
    return hasEq ||
        bassGainDb > 0.05 ||
        stereoLevel > 0.01 ||
        crossfeed != CrossfeedMode.off ||
        reverb != ReverbPreset.none ||
        tubeDriveDb > 0.05 ||
        postGainDb.abs() > 0.05;
  }

  List<EqBandInfo> get bands => List.generate(
        math.min(bandGainsDb.length, bandCenterHz.length),
        (i) => EqBandInfo(
          index: i,
          centerHz: bandCenterHz[i],
          gainDb: bandGainsDb[i],
        ),
      );

  /// Interpolates the 10-band UI EQ curve cleanly onto JamesDSP's 15-band frequency axis.
  List<double> toJamesDsp15Bands() {
    final curve = <int, double>{
      for (var i = 0; i < math.min(bandCenterHz.length, bandGainsDb.length); i++)
        bandCenterHz[i].round(): bandGainsDb[i],
    };
    return kJamesDspEqFreqs15
        .map((hz) => interpolateEqGainAtHz(hz, curve).clamp(-15.0, 15.0))
        .toList();
  }

  SoundEffectState copyWith({
    bool? enabled,
    String? activePresetId,
    List<double>? bandGainsDb,
    List<double>? bandCenterHz,
    double? minDb,
    double? maxDb,
    double? bassGainDb,
    double? stereoLevel,
    CrossfeedMode? crossfeed,
    ReverbPreset? reverb,
    double? tubeDriveDb,
    double? postGainDb,
    double? speed,
    double? pitch,
    bool? loudnessNormalizationEnabled,
    double? loudnessTargetLufs,
    List<EqPreset>? customPresets,
    bool? jamesDspActive,
  }) {
    return SoundEffectState(
      enabled: enabled ?? this.enabled,
      activePresetId: activePresetId ?? this.activePresetId,
      bandGainsDb: bandGainsDb ?? this.bandGainsDb,
      bandCenterHz: bandCenterHz ?? this.bandCenterHz,
      minDb: minDb ?? this.minDb,
      maxDb: maxDb ?? this.maxDb,
      bassGainDb: bassGainDb ?? this.bassGainDb,
      stereoLevel: stereoLevel ?? this.stereoLevel,
      crossfeed: crossfeed ?? this.crossfeed,
      reverb: reverb ?? this.reverb,
      tubeDriveDb: tubeDriveDb ?? this.tubeDriveDb,
      postGainDb: postGainDb ?? this.postGainDb,
      speed: speed ?? this.speed,
      pitch: pitch ?? this.pitch,
      loudnessNormalizationEnabled:
          loudnessNormalizationEnabled ?? this.loudnessNormalizationEnabled,
      loudnessTargetLufs: loudnessTargetLufs ?? this.loudnessTargetLufs,
      customPresets: customPresets ?? this.customPresets,
      jamesDspActive: jamesDspActive ?? this.jamesDspActive,
    );
  }

  Map<String, dynamic> toPersistJson() => {
        'enabled': enabled,
        'activePresetId': activePresetId,
        'bandGainsDb': bandGainsDb,
        'bassGainDb': bassGainDb,
        'stereoLevel': stereoLevel,
        'crossfeed': crossfeed.code,
        'reverb': reverb.code,
        'tubeDriveDb': tubeDriveDb,
        'postGainDb': postGainDb,
        'speed': speed,
        'pitch': pitch,
      };
}

/// Manages JamesDSP audio effects across Android's native `libjamesdsp` JNI ExoPlayer pipeline,
/// with automatic Scheme A fallback (`just_audio` `AndroidEqualizer` + `setSpeed`/`setPitch`) if JNI is unavailable.
class SoundEffectController {
  SoundEffectController({
    required this.db,
    AndroidEqualizer? fallbackEqualizer,
  }) : fallbackEqualizer = fallbackEqualizer ?? AndroidEqualizer() {
    _loadPersisted();
  }

  static const String _stateKey = 'jamesdsp_state_v1';
  static const String _customPresetsKey = 'sound_effect_custom_presets_v1';

  final MobileDatabase db;
  final AndroidEqualizer fallbackEqualizer;

  JamesDspPlayerBridge? _jdspBridge;
  AudioPlayer? _fallbackPlayer;
  AndroidEqualizerParameters? _fallbackEqParams;
  LoudnessNormalizationResult _loudnessResult = LoudnessNormalizationResult.unity;
  final LoudnessNormalizer _loudnessNormalizer = const LoudnessNormalizer();

  final StreamController<SoundEffectState> _controller =
      StreamController<SoundEffectState>.broadcast();
  SoundEffectState _state = const SoundEffectState();

  SoundEffectState get state => _state;
  Stream<SoundEffectState> get stream => _controller.stream;

  AudioPipeline buildFallbackAudioPipeline() {
    if (!Platform.isAndroid) return AudioPipeline();
    return AudioPipeline(androidAudioEffects: [fallbackEqualizer]);
  }

  void attachJamesDspBridge(JamesDspPlayerBridge bridge) {
    _jdspBridge = bridge;
    _emit(_state.copyWith(jamesDspActive: true), persist: false);
    unawaited(_applyAll());
    unawaited(_applySpeedAndPitch());
  }

  void attachFallbackPlayer(AudioPlayer player) {
    _fallbackPlayer = player;
    unawaited(_applySpeedAndPitch());
    if (Platform.isAndroid) {
      unawaited(_applyFallbackEq());
    }
  }

  void _emit(SoundEffectState next, {bool persist = true}) {
    _state = next;
    if (!_controller.isClosed) {
      _controller.add(next);
    }
    if (persist) {
      try {
        db.setSetting(_stateKey, jsonEncode(next.toPersistJson()));
      } catch (_) {}
    }
  }

  void _loadPersisted() {
    var customPresets = <EqPreset>[];
    final rawPresets = db.getSetting(_customPresetsKey);
    if (rawPresets != null && rawPresets.isNotEmpty) {
      try {
        final decoded = jsonDecode(rawPresets);
        if (decoded is List) {
          customPresets = decoded
              .whereType<Map>()
              .map((m) => EqPreset.fromJson(Map<String, dynamic>.from(m)))
              .whereType<EqPreset>()
              .toList();
        }
      } catch (_) {}
    }

    final rawLoudness = db.getSetting(LoudnessConstants.enabledSettingKey);
    final loudnessEnabled = rawLoudness == null ? true : rawLoudness != 'false';

    final rawState = db.getSetting(_stateKey);
    if (rawState == null || rawState.isEmpty) {
      _state = SoundEffectState(
        loudnessNormalizationEnabled: loudnessEnabled,
        customPresets: customPresets,
      );
      return;
    }

    try {
      final decoded = jsonDecode(rawState);
      if (decoded is! Map) {
        _state = SoundEffectState(
          loudnessNormalizationEnabled: loudnessEnabled,
          customPresets: customPresets,
        );
        return;
      }
      final rawGains = (decoded['bandGainsDb'] is List)
          ? (decoded['bandGainsDb'] as List)
              .whereType<num>()
              .map((e) => e.toDouble().clamp(-15.0, 15.0))
              .toList()
          : const <double>[];
      final tenGains = rawGains.length == 10 ? rawGains : List<double>.filled(10, 0.0);

      _state = SoundEffectState(
        enabled: decoded['enabled'] == true,
        activePresetId: decoded['activePresetId']?.toString() ?? 'flat',
        bandGainsDb: tenGains,
        bandCenterHz: kDesktopEqFreqsDouble,
        bassGainDb: ((decoded['bassGainDb'] as num?)?.toDouble() ?? 0.0).clamp(0.0, 15.0),
        stereoLevel: ((decoded['stereoLevel'] as num?)?.toDouble() ?? 0.0).clamp(0.0, 1.0),
        crossfeed: CrossfeedMode.fromCode((decoded['crossfeed'] as num?)?.toInt() ?? -1),
        reverb: ReverbPreset.fromCode((decoded['reverb'] as num?)?.toInt() ?? -1),
        tubeDriveDb: ((decoded['tubeDriveDb'] as num?)?.toDouble() ?? 0.0).clamp(0.0, 12.0),
        postGainDb: ((decoded['postGainDb'] as num?)?.toDouble() ?? 0.0).clamp(0.0, 12.0),
        speed: ((decoded['speed'] as num?)?.toDouble() ?? 1.0).clamp(0.5, 2.0),
        pitch: ((decoded['pitch'] as num?)?.toDouble() ?? 1.0).clamp(0.5, 1.5),
        loudnessNormalizationEnabled: loudnessEnabled,
        customPresets: customPresets,
      );
    } catch (_) {
      _state = SoundEffectState(
        loudnessNormalizationEnabled: loudnessEnabled,
        customPresets: customPresets,
      );
    }
  }

  Future<void> _applySpeedAndPitch() async {
    final bridge = _jdspBridge;
    if (bridge != null && bridge.isAvailable) {
      try {
        await bridge.setSpeedAndPitch(_state.speed, _state.pitch);
      } catch (_) {}
      return;
    }
    final p = _fallbackPlayer;
    if (p == null) return;
    try {
      await p.setSpeed(_state.speed);
    } catch (_) {}
    try {
      await p.setPitch(_state.pitch);
    } catch (_) {}
  }

  Future<void> _applyAll() async {
    final bridge = _jdspBridge;
    if (bridge != null && bridge.isAvailable) {
      final hasEq = _state.bandGainsDb.any((g) => g.abs() > 0.05);
      final effectivePostGainDb = _loudnessNormalizer.computeJamesDspPostGainDb(
        userPostGainDb: _state.postGainDb,
        result: _loudnessResult,
      );
      final loudnessBoostActive =
          _state.loudnessNormalizationEnabled && _loudnessResult.gainDb > 0.05;
      try {
        await bridge.applyDsp({
          'enabled': _state.enabled || loudnessBoostActive,
          'eqEnabled': _state.enabled && hasEq,
          'eqGains15': _state.toJamesDsp15Bands(),
          'bassEnabled': _state.enabled && _state.bassGainDb > 0.05,
          'bassGainDb': _state.enabled ? _state.bassGainDb : 0.0,
          'stereoEnabled': _state.enabled && _state.stereoLevel > 0.01,
          'stereoLevel': _state.enabled ? _state.stereoLevel : 0.0,
          'crossfeedEnabled': _state.enabled && _state.crossfeed != CrossfeedMode.off,
          'crossfeedMode': _state.crossfeed.code < 0 ? 0 : _state.crossfeed.code,
          'reverbEnabled': _state.enabled && _state.reverb != ReverbPreset.none,
          'reverbPreset': _state.reverb.code < 0 ? 0 : _state.reverb.code,
          'tubeEnabled': _state.enabled && _state.tubeDriveDb > 0.05,
          'tubeDriveDb': _state.enabled ? _state.tubeDriveDb : 0.0,
          'postGainDb': effectivePostGainDb,
          'convolverEnabled': false,
        });
      } catch (_) {}
      return;
    }
    await _applyFallbackEq();
  }

  Future<void> _applyFallbackEq() async {
    if (!Platform.isAndroid || _fallbackPlayer == null) return;
    try {
      _fallbackEqParams ??= await fallbackEqualizer.parameters.timeout(const Duration(seconds: 2));
      await fallbackEqualizer.setEnabled(_state.enabled);
      final params = _fallbackEqParams;
      if (_state.enabled && params != null) {
        final curve = <int, double>{
          for (var i = 0; i < kDesktopEqFreqs.length && i < _state.bandGainsDb.length; i++)
            kDesktopEqFreqs[i]: _state.bandGainsDb[i],
        };
        for (final band in params.bands) {
          final g = interpolateEqGainAtHz(band.centerFrequency, curve)
              .clamp(params.minDecibels, params.maxDecibels);
          await band.setGain(g);
        }
      }
    } catch (_) {}
  }

  // ---- User Actions ----

  Future<void> setEnabled(bool enabled) async {
    _emit(_state.copyWith(enabled: enabled));
    await _applyAll();
  }

  Future<void> applyEqPreset(EqPreset preset) async {
    final mapped = _state.bandCenterHz
        .map((hz) => interpolateEqGainAtHz(hz, preset.bandsDb).clamp(_state.minDb, _state.maxDb))
        .toList();
    _emit(
      _state.copyWith(
        enabled: true,
        activePresetId: preset.id,
        bandGainsDb: mapped,
      ),
    );
    await _applyAll();
  }

  Future<void> setBandGain(int index, double gainDb) async {
    if (index < 0 || index >= _state.bandGainsDb.length) return;
    final next = List<double>.from(_state.bandGainsDb);
    next[index] = gainDb.clamp(_state.minDb, _state.maxDb);
    _emit(
      _state.copyWith(
        enabled: true,
        activePresetId: 'custom',
        bandGainsDb: next,
      ),
    );
    await _applyAll();
  }

  Future<void> resetEq() async {
    final zeros = List<double>.filled(_state.bandGainsDb.length, 0.0);
    _emit(_state.copyWith(activePresetId: 'flat', bandGainsDb: zeros));
    await _applyAll();
  }

  Future<void> setBassGainDb(double dbVal) async {
    final clamped = dbVal.clamp(0.0, 15.0);
    _emit(_state.copyWith(enabled: clamped > 0.05 ? true : _state.enabled, bassGainDb: clamped));
    await _applyAll();
  }

  Future<void> setStereoLevel(double value) async {
    final clamped = value.clamp(0.0, 1.0);
    _emit(_state.copyWith(enabled: clamped > 0.01 ? true : _state.enabled, stereoLevel: clamped));
    await _applyAll();
  }

  Future<void> setCrossfeed(CrossfeedMode mode) async {
    _emit(
      _state.copyWith(
        enabled: mode != CrossfeedMode.off ? true : _state.enabled,
        crossfeed: mode,
      ),
    );
    await _applyAll();
  }

  Future<void> setReverb(ReverbPreset preset) async {
    _emit(
      _state.copyWith(
        enabled: preset != ReverbPreset.none ? true : _state.enabled,
        reverb: preset,
      ),
    );
    await _applyAll();
  }

  Future<void> setTubeDriveDb(double dbVal) async {
    final clamped = dbVal.clamp(0.0, 12.0);
    _emit(_state.copyWith(enabled: clamped > 0.05 ? true : _state.enabled, tubeDriveDb: clamped));
    await _applyAll();
  }

  Future<void> setPostGainDb(double dbVal) async {
    final clamped = dbVal.clamp(0.0, 12.0);
    _emit(_state.copyWith(enabled: clamped > 0.05 ? true : _state.enabled, postGainDb: clamped));
    await _applyAll();
  }

  Future<void> setSpeed(double speed) async {
    final clamped = double.parse(speed.clamp(0.5, 2.0).toStringAsFixed(2));
    _emit(_state.copyWith(speed: clamped));
    await _applySpeedAndPitch();
  }

  Future<void> setPitch(double pitch) async {
    final clamped = double.parse(pitch.clamp(0.5, 1.5).toStringAsFixed(2));
    _emit(_state.copyWith(pitch: clamped));
    await _applySpeedAndPitch();
  }

  /// Toggles unified -14 LUFS loudness normalization and persists it locally in SQLite.
  Future<void> setLoudnessNormalizationEnabled(bool enabled) async {
    try {
      db.setSetting(LoudnessConstants.enabledSettingKey, enabled ? 'true' : 'false');
    } catch (_) {}
    if (!enabled) {
      _loudnessResult = LoudnessNormalizationResult.unity;
    }
    _emit(_state.copyWith(loudnessNormalizationEnabled: enabled), persist: false);
    await _applyAll();
  }

  /// Updates the active track's loudness normalization result for JamesDSP JLimiter makeup gain.
  Future<void> applyLoudnessNormalizationResult(LoudnessNormalizationResult result) async {
    _loudnessResult = result;
    await _applyAll();
  }

  void saveCustomPreset(String rawName) {
    final name = rawName.trim();
    if (name.isEmpty) return;
    final curve = <int, double>{
      for (var i = 0; i < math.min(_state.bandCenterHz.length, _state.bandGainsDb.length); i++)
        _state.bandCenterHz[i].round(): _state.bandGainsDb[i],
    };
    final preset = EqPreset(
      id: 'user_${DateTime.now().millisecondsSinceEpoch}',
      name: name,
      bandsDb: curve,
      isCustom: true,
    );
    final updated = [..._state.customPresets, preset];
    db.setSetting(_customPresetsKey, jsonEncode(updated.map((e) => e.toJson()).toList()));
    _emit(_state.copyWith(activePresetId: preset.id, customPresets: updated));
  }

  void deleteCustomPreset(String id) {
    final updated = _state.customPresets.where((e) => e.id != id).toList();
    db.setSetting(_customPresetsKey, jsonEncode(updated.map((e) => e.toJson()).toList()));
    _emit(
      _state.copyWith(
        activePresetId: _state.activePresetId == id ? 'custom' : _state.activePresetId,
        customPresets: updated,
      ),
    );
  }

  Future<void> resetAll() async {
    final zeros = List<double>.filled(_state.bandGainsDb.length, 0.0);
    _emit(
      _state.copyWith(
        enabled: false,
        activePresetId: 'flat',
        bandGainsDb: zeros,
        bassGainDb: 0.0,
        stereoLevel: 0.0,
        crossfeed: CrossfeedMode.off,
        reverb: ReverbPreset.none,
        tubeDriveDb: 0.0,
        postGainDb: 0.0,
        speed: 1.0,
        pitch: 1.0,
      ),
    );
    await _applySpeedAndPitch();
    await _applyAll();
  }

  void dispose() {
    _controller.close();
  }
}
