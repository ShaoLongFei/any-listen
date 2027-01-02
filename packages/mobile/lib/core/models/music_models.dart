import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../contracts/generated_constants.dart';
import '../contracts/track_id.dart';
import '../contracts/track_normalizer.dart';
import '../utils/cover_url_utils.dart';

export '../contracts/platform_track_extra.dart';
export '../contracts/track_id.dart';

enum MusicPlatform {
  wy('wy', '网易云'),
  tx('tx', 'QQ 音乐'),
  kg('kg', '酷狗'),
  kw('kw', '酷我'),
  mg('mg', '咪咕');

  const MusicPlatform(this.id, this.label);
  final String id;
  final String label;

  String get shortLabel => ContractConstants.platformLabels[id] ?? label;

  static MusicPlatform fromId(String id) {
    final normalized = id.trim().toLowerCase();
    return MusicPlatform.values.firstWhere(
      (p) => p.id == normalized,
      orElse: () => MusicPlatform.wy,
    );
  }

  static MusicPlatform? tryFromId(String? id) {
    if (id == null) return null;
    final normalized = id.trim().toLowerCase();
    for (final p in MusicPlatform.values) {
      if (p.id == normalized) return p;
    }
    return null;
  }
}

/// Canonical 8-tier audio quality enum backed by `ContractConstants`.
enum AudioQuality {
  k128('128k', '标准 128k'),
  k192('192k', '较高 192k'),
  k320('320k', '极高 320k'),
  wav('wav', '母带 WAV'),
  flac('flac', '无损 FLAC'),
  flac24bit('flac24bit', 'Hi-Res 24bit'),
  dolby('dolby', '杜比全景声'),
  master('master', '臻品母带');

  const AudioQuality(this.wireValue, this.displayLabel);

  final String wireValue;
  final String displayLabel;

  int get rank => ContractConstants.audioQualityRanks[wireValue] ?? (index + 1);
  String get label => ContractConstants.audioQualityLabels[wireValue] ?? wireValue;
  String get badge => ContractConstants.audioQualityBadges[wireValue] ?? wireValue;
  bool get downloadable =>
      ContractConstants.audioQualityDownloadable[wireValue] ?? false;
  String get ext => ContractConstants.audioQualityExts[wireValue] ?? 'mp3';

  List<String> get fallbackOrderWire =>
      ContractConstants.audioQualityFallbackOrders[wireValue] ??
      <String>[wireValue];

  List<AudioQuality> get fallbackOrder => fallbackOrderWire
      .map(fromWire)
      .whereType<AudioQuality>()
      .toList(growable: false);

  static List<AudioQuality> get allOrdered => ContractConstants.audioQualityOrder
      .map(fromWire)
      .whereType<AudioQuality>()
      .toList(growable: false);

  static List<AudioQuality> get descendingOrder =>
      allOrdered.reversed.toList(growable: false);

  static List<AudioQuality> get downloadableTiers =>
      ContractConstants.downloadableQualities
          .map(fromWire)
          .whereType<AudioQuality>()
          .toList(growable: false);

  static AudioQuality? fromWire(String? raw) {
    if (raw == null) return null;
    final normalized = raw.trim().toLowerCase();
    for (final q in AudioQuality.values) {
      if (q.wireValue == normalized) return q;
    }
    return null;
  }

  static AudioQuality fromWireOrDefault(
    String? raw, [
    AudioQuality fallback = AudioQuality.k128,
  ]) {
    return fromWire(raw) ?? fallback;
  }
}

const List<String> kQualityOrder = ContractConstants.audioQualityOrder;

final Map<String, String> kQualityLabels = Map<String, String>.unmodifiable({
  for (final q in AudioQuality.values) q.wireValue: q.displayLabel,
});

enum PlaylistKind {
  system('system'),
  user('user'),
  online('online');

  const PlaylistKind(this.wireValue);
  final String wireValue;

  static PlaylistKind fromWire(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    return switch (normalized) {
      'system' || 'default' => PlaylistKind.system,
      'online' => PlaylistKind.online,
      _ => PlaylistKind.user,
    };
  }
}

enum DownloadCollectionKind {
  user('user'),
  online('online'),
  chart('chart');

  const DownloadCollectionKind(this.wireValue);
  final String wireValue;

  static DownloadCollectionKind fromWire(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    return switch (normalized) {
      'user' => DownloadCollectionKind.user,
      'chart' => DownloadCollectionKind.chart,
      _ => DownloadCollectionKind.online,
    };
  }
}

enum QueueBucket {
  main('main'),
  upNext('up_next');

  const QueueBucket(this.wireValue);
  final String wireValue;

  static QueueBucket fromWire(String? raw) {
    return raw?.trim().toLowerCase() == 'up_next'
        ? QueueBucket.upNext
        : QueueBucket.main;
  }
}

enum QueueOriginKind {
  library('library'),
  onlinePlaylist('online_playlist'),
  chart('chart'),
  search('search'),
  roam('roam'),
  download('download'),
  manual('manual');

  const QueueOriginKind(this.wireValue);
  final String wireValue;

  static QueueOriginKind? tryFromWire(String? raw) {
    if (raw == null) return null;
    final normalized = raw.trim().toLowerCase();
    for (final k in QueueOriginKind.values) {
      if (k.wireValue == normalized) return k;
    }
    return null;
  }
}

enum ResolveStage {
  idle('idle'),
  resolving('resolving'),
  resolvingPrimary('resolving_primary'),
  resolvingAlternatives('resolving_alternatives'),
  buffering('buffering'),
  ready('ready'),
  error('error');

  const ResolveStage(this.wireValue);
  final String wireValue;

  bool get isResolving =>
      this == ResolveStage.resolving ||
      this == ResolveStage.resolvingPrimary ||
      this == ResolveStage.resolvingAlternatives;

  static ResolveStage fromWire(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    for (final s in ResolveStage.values) {
      if (s.wireValue == normalized) return s;
    }
    return ResolveStage.idle;
  }
}

enum EngineProcessingState {
  idle('idle'),
  loading('loading'),
  buffering('buffering'),
  ready('ready'),
  completed('completed');

  const EngineProcessingState(this.wireValue);
  final String wireValue;

  static EngineProcessingState fromWire(String? raw) {
    final normalized = raw?.trim().toLowerCase() ?? '';
    for (final s in EngineProcessingState.values) {
      if (s.wireValue == normalized) return s;
    }
    return EngineProcessingState.idle;
  }
}

/// Typed per-quality stream metadata (replaces untyped `Map<String, dynamic>`).
@immutable
class TrackQualityMeta {
  const TrackQualityMeta({
    this.sizeStr,
    this.sizeBytes,
    this.hash,
  });

  final String? sizeStr;
  final int? sizeBytes;
  final String? hash;

  Map<String, dynamic> toJson() => <String, dynamic>{
        if (sizeStr != null && sizeStr!.isNotEmpty) 'sizeStr': sizeStr,
        if (sizeBytes != null && sizeBytes! > 0) 'sizeBytes': sizeBytes,
        if (hash != null && hash!.isNotEmpty) 'hash': hash,
      };

  Map<String, dynamic> toLxJson() => <String, dynamic>{
        if (sizeStr != null && sizeStr!.isNotEmpty) 'size': sizeStr,
        if (hash != null && hash!.isNotEmpty) 'hash': hash,
      };

  static TrackQualityMeta fromJson(Object? raw) {
    if (raw is! Map) return const TrackQualityMeta();
    final sizeStr =
        (raw['sizeStr'] ?? raw['size'])?.toString().trim();
    final rawBytes = raw['sizeBytes'];
    final sizeBytes = rawBytes is num
        ? rawBytes.toInt()
        : (rawBytes is String ? int.tryParse(rawBytes.trim()) : null);
    final hash = raw['hash']?.toString().trim();
    return TrackQualityMeta(
      sizeStr: (sizeStr != null && sizeStr.isNotEmpty) ? sizeStr : null,
      sizeBytes: (sizeBytes != null && sizeBytes > 0) ? sizeBytes : null,
      hash: (hash != null && hash.isNotEmpty) ? hash : null,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is TrackQualityMeta &&
          sizeStr == other.sizeStr &&
          sizeBytes == other.sizeBytes &&
          hash == other.hash;

  @override
  int get hashCode => Object.hash(sizeStr, sizeBytes, hash);
}

bool _inferPreviewFlag(Map<String, dynamic> meta) {
  return meta['isPreview'] == true ||
      meta['preview'] == true ||
      meta['isTrial'] == true ||
      meta['trial'] == true ||
      meta['pay'] == 'preview';
}

int? _optInt(Object? raw) {
  if (raw is int) return raw;
  if (raw is num) return raw.toInt();
  if (raw is String) return int.tryParse(raw.trim());
  return null;
}

Map<AudioQuality, TrackQualityMeta> _parseQualitiesMap(Object? raw) {
  if (raw is! Map) return const <AudioQuality, TrackQualityMeta>{};
  final out = <AudioQuality, TrackQualityMeta>{};
  for (final entry in raw.entries) {
    final q = AudioQuality.fromWire(entry.key.toString());
    if (q != null) {
      out[q] = TrackQualityMeta.fromJson(entry.value);
    }
  }
  return Map<AudioQuality, TrackQualityMeta>.unmodifiable(out);
}

String _canonicalizeConstructorId({
  required String id,
  required String source,
  required String musicId,
  required PlatformTrackExtra extra,
}) {
  final trimmedId = id.trim();
  final trimmedSource = source.trim().toLowerCase();
  if (trimmedSource.isEmpty) return trimmedId;
  try {
    return buildTrackId(extra);
  } catch (_) {
    try {
      return buildTrackIdFromRaw(
        source: trimmedSource,
        id: trimmedId,
        musicId: musicId,
      );
    } catch (_) {
      return trimmedId;
    }
  }
}

@immutable
class MusicTrack implements TrackIdConvertible {
  factory MusicTrack({
    required String id,
    required String name,
    required String singer,
    required String source,
    required String musicId,
    int? durationMs,
    String? interval,
    String albumName = '',
    String albumId = '',
    String? picUrl,
    Map<AudioQuality, TrackQualityMeta>? qualities,
    PlatformTrackExtra? platformExtra,
    bool isPreview = false,
    int? year,
    int? trackNo,
    int? discNo,
  }) {
    final resolvedExtra = platformExtra ??
        extractPlatformTrackExtra(
          source: source,
          id: id,
          musicId: musicId,
          albumId: albumId,
        );
    final canonicalId = _canonicalizeConstructorId(
      id: id,
      source: source,
      musicId: musicId,
      extra: resolvedExtra,
    );
    return MusicTrack._(
      id: canonicalId,
      name: name,
      singer: singer,
      source: source,
      musicId: musicId,
      durationMs: durationMs ?? TrackNormalizer.parseIntervalToMs(interval),
      albumName: albumName,
      albumId: albumId,
      picUrl: picUrl,
      qualities: qualities == null
          ? const <AudioQuality, TrackQualityMeta>{}
          : Map<AudioQuality, TrackQualityMeta>.unmodifiable(qualities),
      platformExtra: resolvedExtra,
      isPreview: isPreview,
      year: year,
      trackNo: trackNo,
      discNo: discNo,
    );
  }

  const MusicTrack._({
    required this.id,
    required this.name,
    required this.singer,
    required this.source,
    required this.musicId,
    required this.durationMs,
    required this.albumName,
    required this.albumId,
    required this.picUrl,
    required this.qualities,
    required this.platformExtra,
    required this.isPreview,
    required this.year,
    required this.trackNo,
    required this.discNo,
  });

  @override
  final String id;
  final String name;
  final String singer;
  @override
  final String source;
  @override
  final String musicId;
  final int? durationMs;
  final String albumName;
  final String albumId;
  final String? picUrl;
  final Map<AudioQuality, TrackQualityMeta> qualities;
  @override
  final PlatformTrackExtra platformExtra;
  final bool isPreview;
  final int? year;
  final int? trackNo;
  final int? discNo;

  MusicPlatform get platform => MusicPlatform.fromId(source);

  /// Formatted `MM:SS` (or `HH:MM:SS`) duration derived from [durationMs].
  String? get interval => TrackNormalizer.formatDurationMs(durationMs);

  /// Canonical TrackId (e.g. `wy:186016`, `kg:12345:HASH`).
  String get trackKey {
    try {
      return buildTrackIdFromTrack(this);
    } catch (_) {
      return id;
    }
  }

  /// Highest available quality declared in [qualities], or `null` if unknown.
  AudioQuality? get bestQuality {
    for (final q in AudioQuality.descendingOrder) {
      if (qualities.containsKey(q)) return q;
    }
    return null;
  }

  Map<String, dynamic> toMetaMap() {
    final map = <String, dynamic>{
      'source': source,
      'musicId': musicId,
      'albumName': albumName,
      'albumId': albumId,
      if (picUrl != null) 'picUrl': picUrl,
      if (year != null) 'year': year,
      if (trackNo != null) 'trackNo': trackNo,
      if (discNo != null) 'discNo': discNo,
      if (isPreview) 'isPreview': true,
      'qualitys': {
        for (final e in qualities.entries) e.key.wireValue: e.value.toJson(),
      },
    };
    switch (platformExtra) {
      case WyTrackExtra(:final artistIds):
        if (artistIds.isNotEmpty) {
          map['wyArtistId'] = artistIds.first;
          map['artistIds'] = artistIds;
        }
      case TxTrackExtra(:final songMid, :final songId, :final mediaMid, :final albumMid):
        if (songMid.isNotEmpty) map['songMid'] = songMid;
        if (songId != null) map['songId'] = songId;
        if (mediaMid != null) map['strMediaMid'] = mediaMid;
        if (albumMid != null) map['albumMid'] = albumMid;
      case KgTrackExtra(:final fileHash, :final albumAudioId):
        if (fileHash != null) map['hash'] = fileHash;
        if (albumAudioId != null) map['albumAudioId'] = albumAudioId;
      case KwTrackExtra():
        break;
      case MgTrackExtra(:final copyrightId, :final lrcUrl, :final mrcUrl, :final trcUrl):
        if (copyrightId != null) map['copyrightId'] = copyrightId;
        if (lrcUrl != null) map['lrcUrl'] = lrcUrl;
        if (mrcUrl != null) map['mrcUrl'] = mrcUrl;
        if (trcUrl != null) map['trcUrl'] = trcUrl;
      case UnknownTrackExtra(:final raw):
        map.addAll(raw);
    }
    return map;
  }

  Map<String, dynamic> toJson() {
    return <String, dynamic>{
      'id': id,
      'name': name,
      'singer': singer,
      'interval': interval,
      if (durationMs != null) 'durationMs': durationMs,
      'meta': toMetaMap(),
    };
  }

  /// Converts to LX Music info format expected by LX source scripts (`toLXMusicInfo`).
  Map<String, dynamic> toLxMusicInfo() {
    final types = <String, dynamic>{
      for (final entry in qualities.entries)
        entry.key.wireValue: entry.value.toLxJson(),
    };

    final map = <String, dynamic>{
      'name': name,
      'singer': singer,
      'source': source,
      'songmid': musicId,
      'interval': interval,
      'albumName': albumName,
      'albumId': albumId,
      'typeUrl': <String, dynamic>{},
      'types': types,
    };

    switch (platformExtra) {
      case KgTrackExtra(:final fileHash):
        map['hash'] = fileHash;
        if (musicId.isEmpty && fileHash != null && fileHash.isNotEmpty) {
          map['songmid'] = fileHash;
        }
      case TxTrackExtra(:final mediaMid, :final albumMid, :final songId):
        map['strMediaMid'] = mediaMid;
        map['albumMid'] = albumMid;
        map['songId'] = songId;
      case MgTrackExtra(:final copyrightId, :final lrcUrl, :final mrcUrl, :final trcUrl):
        map['copyrightId'] = copyrightId;
        map['lrcUrl'] = lrcUrl;
        map['mrcUrl'] = mrcUrl;
        map['trcUrl'] = trcUrl;
      case WyTrackExtra():
      case KwTrackExtra():
      case UnknownTrackExtra():
        break;
    }
    return map;
  }

  MusicTrack copyWith({
    String? id,
    String? name,
    String? singer,
    String? source,
    String? musicId,
    int? durationMs,
    bool clearDuration = false,
    String? albumName,
    String? albumId,
    String? picUrl,
    bool clearPicUrl = false,
    Map<AudioQuality, TrackQualityMeta>? qualities,
    PlatformTrackExtra? platformExtra,
    bool? isPreview,
    int? year,
    int? trackNo,
    int? discNo,
  }) {
    return MusicTrack(
      id: id ?? this.id,
      name: name ?? this.name,
      singer: singer ?? this.singer,
      source: source ?? this.source,
      musicId: musicId ?? this.musicId,
      durationMs: clearDuration ? null : (durationMs ?? this.durationMs),
      albumName: albumName ?? this.albumName,
      albumId: albumId ?? this.albumId,
      picUrl: clearPicUrl ? null : (picUrl ?? this.picUrl),
      qualities: qualities ?? this.qualities,
      platformExtra: platformExtra ?? this.platformExtra,
      isPreview: isPreview ?? this.isPreview,
      year: year ?? this.year,
      trackNo: trackNo ?? this.trackNo,
      discNo: discNo ?? this.discNo,
    );
  }

  static MusicTrack fromCatalogJson(
    Map<String, dynamic> json,
    String fallbackSource,
  ) {
    final rawMeta = (json['meta'] is Map)
        ? Map<String, dynamic>.from(json['meta'] as Map)
        : <String, dynamic>{};
    final source = (rawMeta['source']?.toString().trim().isNotEmpty == true)
        ? rawMeta['source'].toString().trim().toLowerCase()
        : fallbackSource.trim().toLowerCase();

    final qualities = _parseQualitiesMap(rawMeta['qualitys'] ?? rawMeta['qualities']);
    final rawId = json['id']?.toString().trim() ?? '';
    final rawMusicId = (rawMeta['musicId'] ??
            json['musicId'] ??
            json['songmid'] ??
            json['songMid'] ??
            json['songId'] ??
            '')
        .toString()
        .trim();
    final albumId = rawMeta['albumId']?.toString().trim() ?? '';

    final extra = extractPlatformTrackExtra(
      source: source,
      id: rawId,
      musicId: rawMusicId,
      albumId: albumId,
      meta: rawMeta,
    );

    String canonicalId;
    try {
      canonicalId = buildTrackIdFromRaw(
        source: source,
        id: rawId,
        musicId: rawMusicId,
        songMid: rawMeta['songMid'] ?? json['songmid'] ?? json['songMid'],
        songId: rawMeta['songId'] ?? json['songId'],
        hash: rawMeta['hash'] ?? rawMeta['fileHash'] ?? json['hash'],
      );
    } catch (_) {
      canonicalId = rawId.isNotEmpty
          ? rawId
          : (rawMusicId.isNotEmpty ? '$source:$rawMusicId' : '');
    }

    final resolvedMusicId = switch (extra) {
      WyTrackExtra(:final songId) when songId.isNotEmpty => songId,
      TxTrackExtra(:final songMid) when songMid.isNotEmpty => songMid,
      KgTrackExtra(:final audioId) =>
        (audioId != null && audioId.isNotEmpty) ? audioId : '',
      KwTrackExtra(:final songId) when songId.isNotEmpty => songId,
      MgTrackExtra(:final songId) when songId.isNotEmpty => songId,
      _ => rawMusicId.isNotEmpty ? rawMusicId : canonicalId,
    };

    final rawDurationMs = _optInt(json['durationMs']);
    final intervalRaw = json['interval']?.toString();
    final durationMs = (rawDurationMs != null && rawDurationMs > 0)
        ? rawDurationMs
        : TrackNormalizer.parseIntervalToMs(intervalRaw);

    return MusicTrack(
      id: canonicalId,
      name: json['name']?.toString() ?? '',
      singer: json['singer']?.toString() ?? '',
      source: source,
      musicId: resolvedMusicId,
      durationMs: durationMs,
      albumName: rawMeta['albumName']?.toString() ?? '',
      albumId: albumId,
      picUrl: rawMeta['picUrl']?.toString(),
      qualities: qualities,
      platformExtra: extra,
      isPreview: _inferPreviewFlag(rawMeta),
      year: _optInt(rawMeta['year']),
      trackNo: _optInt(rawMeta['trackNo']),
      discNo: _optInt(rawMeta['discNo']),
    );
  }

  /// Hydrates a [MusicTrack] from a row in the normalized `tracks` SQLite table.
  static MusicTrack fromTrackRow(Map<String, Object?> row) {
    final trackKey = row['track_key'].toString();
    final platform = row['platform'].toString();
    Map<String, dynamic> refMap = const <String, dynamic>{};
    try {
      final decoded = jsonDecode(row['platform_ref_json']?.toString() ?? '{}');
      if (decoded is Map) refMap = Map<String, dynamic>.from(decoded);
    } catch (_) {}

    final extra = PlatformTrackExtra.fromJson({
      ...refMap,
      'platform': platform,
    });

    Map<AudioQuality, TrackQualityMeta> qualities =
        const <AudioQuality, TrackQualityMeta>{};
    try {
      final decoded = jsonDecode(row['qualities_json']?.toString() ?? '{}');
      qualities = _parseQualitiesMap(decoded);
    } catch (_) {}

    final parsedId = parseTrackId(trackKey);
    final musicId = switch (extra) {
      WyTrackExtra(:final songId) when songId.isNotEmpty => songId,
      TxTrackExtra(:final songMid) when songMid.isNotEmpty => songMid,
      KgTrackExtra(:final audioId) =>
        (audioId != null && audioId.isNotEmpty) ? audioId : '',
      KwTrackExtra(:final songId) when songId.isNotEmpty => songId,
      MgTrackExtra(:final songId) when songId.isNotEmpty => songId,
      UnknownTrackExtra(:final nativeId) when nativeId.isNotEmpty => nativeId,
      _ => parsedId?.nativeId ?? trackKey,
    };

    final albumId = switch (extra) {
      WyTrackExtra(:final albumId) => albumId ?? '',
      TxTrackExtra(:final albumMid) => albumMid ?? '',
      KgTrackExtra(:final albumId) => albumId ?? '',
      KwTrackExtra(:final albumId) => albumId ?? '',
      MgTrackExtra(:final albumId) => albumId ?? '',
      UnknownTrackExtra() => '',
    };

    return MusicTrack(
      id: trackKey,
      name: row['name']?.toString() ?? '',
      singer: row['singer']?.toString() ?? '',
      source: platform,
      musicId: musicId,
      durationMs: _optInt(row['duration_ms']),
      albumName: row['album_name']?.toString() ?? '',
      albumId: albumId,
      picUrl: row['cover_url']?.toString(),
      qualities: qualities,
      platformExtra: extra,
      isPreview: ((row['is_preview'] as num?)?.toInt() ?? 0) != 0,
      year: _optInt(row['year']),
      trackNo: _optInt(row['track_no']),
      discNo: _optInt(row['disc_no']),
    );
  }

  @override
  bool operator ==(Object other) {
    if (identical(this, other)) return true;
    return other is MusicTrack &&
        id == other.id &&
        name == other.name &&
        singer == other.singer &&
        source == other.source &&
        musicId == other.musicId &&
        durationMs == other.durationMs &&
        albumName == other.albumName &&
        albumId == other.albumId &&
        picUrl == other.picUrl &&
        mapEquals(qualities, other.qualities) &&
        platformExtra == other.platformExtra &&
        isPreview == other.isPreview &&
        year == other.year &&
        trackNo == other.trackNo &&
        discNo == other.discNo;
  }

  @override
  int get hashCode => Object.hash(
        id,
        name,
        singer,
        source,
        musicId,
        durationMs,
        albumName,
        albumId,
        picUrl,
        Object.hashAllUnordered(
          qualities.entries.map((e) => Object.hash(e.key, e.value)),
        ),
        platformExtra,
        isPreview,
        year,
        trackNo,
        discNo,
      );
}

@immutable
class UserPlaylist {
  const UserPlaylist({
    required this.id,
    required this.name,
    required this.kind,
    required this.sortOrder,
    this.trackCount = 0,
    this.description = '',
    this.coverUrl,
  });

  final String id;
  final String name;
  final PlaylistKind kind;
  final double sortOrder;
  final int trackCount;
  final String description;
  final String? coverUrl;

  String get type => kind.wireValue;
  int get position => sortOrder.round();

  bool get isBuiltIn =>
      kind == PlaylistKind.system ||
      id == 'default' ||
      id == 'love' ||
      id == 'last_played';

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is UserPlaylist &&
          id == other.id &&
          name == other.name &&
          kind == other.kind &&
          sortOrder == other.sortOrder &&
          trackCount == other.trackCount &&
          description == other.description &&
          coverUrl == other.coverUrl;

  @override
  int get hashCode =>
      Object.hash(id, name, kind, sortOrder, trackCount, description, coverUrl);
}

@immutable
class ChartBoard {
  const ChartBoard({
    required this.id,
    required this.name,
    required this.source,
    this.pic,
  });

  final String id;
  final String name;
  final String source;
  final String? pic;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'name': name,
        'source': source,
        if (pic != null) 'pic': pic,
      };

  static ChartBoard fromJson(Map<String, dynamic> j) => ChartBoard(
        id: j['id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        source: j['source']?.toString() ?? 'kg',
        pic: j['pic']?.toString(),
      );

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is ChartBoard &&
          id == other.id &&
          name == other.name &&
          source == other.source &&
          pic == other.pic;

  @override
  int get hashCode => Object.hash(id, name, source, pic);
}

@immutable
class SonglistSummary {
  const SonglistSummary({
    required this.id,
    required this.name,
    required this.source,
    this.author,
    this.img,
    this.playCount,
    this.desc,
    this.total,
  });

  final String id;
  final String name;
  final String source;
  final String? author;
  final String? img;
  final String? playCount;
  final String? desc;
  final int? total;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'name': name,
        'source': source,
        if (author != null) 'author': author,
        if (img != null) 'img': img,
        if (playCount != null) 'playCount': playCount,
        if (desc != null) 'desc': desc,
        if (total != null) 'total': total,
      };

  static SonglistSummary fromJson(Map<String, dynamic> j) => SonglistSummary(
        id: j['id']?.toString() ?? '',
        name: j['name']?.toString() ?? '',
        source: j['source']?.toString() ?? 'kg',
        author: j['author']?.toString(),
        img: j['img']?.toString(),
        playCount: j['playCount']?.toString(),
        desc: j['desc']?.toString(),
        total: j['total'] is num ? (j['total'] as num).toInt() : null,
      );

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is SonglistSummary &&
          id == other.id &&
          name == other.name &&
          source == other.source &&
          author == other.author &&
          img == other.img &&
          playCount == other.playCount &&
          desc == other.desc &&
          total == other.total;

  @override
  int get hashCode =>
      Object.hash(id, name, source, author, img, playCount, desc, total);
}

/// Named catalog DTOs replacing deep anonymous records in `CatalogEngine`.
@immutable
class SonglistSortOption {
  const SonglistSortOption({required this.id, required this.name});

  final String id;
  final String name;

  Map<String, dynamic> toJson() => <String, dynamic>{'id': id, 'name': name};

  static SonglistSortOption? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final id = raw['id']?.toString() ?? '';
    final name = raw['name']?.toString() ?? '';
    if (id.isEmpty || name.isEmpty) return null;
    return SonglistSortOption(id: id, name: name);
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is SonglistSortOption && id == other.id && name == other.name;

  @override
  int get hashCode => Object.hash(id, name);
}

@immutable
class SonglistTagItem {
  const SonglistTagItem({required this.id, required this.name});

  final String id;
  final String name;

  Map<String, dynamic> toJson() => <String, dynamic>{'id': id, 'name': name};

  static SonglistTagItem? fromJson(Object? raw) {
    if (raw is! Map) return null;
    final id = raw['id']?.toString() ?? '';
    final name = raw['name']?.toString() ?? '';
    if (id.isEmpty || name.isEmpty) return null;
    return SonglistTagItem(id: id, name: name);
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is SonglistTagItem && id == other.id && name == other.name;

  @override
  int get hashCode => Object.hash(id, name);
}

@immutable
class SonglistTagGroup {
  const SonglistTagGroup({required this.name, required this.list});

  final String name;
  final List<SonglistTagItem> list;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'name': name,
        'list': list.map((t) => t.toJson()).toList(),
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is SonglistTagGroup &&
          name == other.name &&
          listEquals(list, other.list);

  @override
  int get hashCode => Object.hash(name, Object.hashAll(list));
}

@immutable
class SonglistTagCatalog {
  const SonglistTagCatalog({
    this.hotTags = const <SonglistTagItem>[],
    this.groups = const <SonglistTagGroup>[],
  });

  static const SonglistTagCatalog empty = SonglistTagCatalog();

  final List<SonglistTagItem> hotTags;
  final List<SonglistTagGroup> groups;

  bool get isEmpty => hotTags.isEmpty && groups.isEmpty;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'hotTags': hotTags.map((t) => t.toJson()).toList(),
        'tags': groups.map((g) => g.toJson()).toList(),
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is SonglistTagCatalog &&
          listEquals(hotTags, other.hotTags) &&
          listEquals(groups, other.groups);

  @override
  int get hashCode => Object.hash(Object.hashAll(hotTags), Object.hashAll(groups));
}

@immutable
class LyricWord {
  const LyricWord({
    required this.offsetMs,
    required this.durationMs,
    required this.text,
  });

  /// Start offset relative to the parent [LyricLine.time], in milliseconds.
  final int offsetMs;
  final int durationMs;
  final String text;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is LyricWord &&
          offsetMs == other.offsetMs &&
          durationMs == other.durationMs &&
          text == other.text;

  @override
  int get hashCode => Object.hash(offsetMs, durationMs, text);
}

@immutable
class LyricLine {
  const LyricLine({
    required this.time,
    required this.text,
    this.translation,
    this.romanization,
    this.words = const <LyricWord>[],
  });

  final Duration time;
  final String text;
  final String? translation;
  final String? romanization;
  final List<LyricWord> words;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is LyricLine &&
          time == other.time &&
          text == other.text &&
          translation == other.translation &&
          romanization == other.romanization &&
          listEquals(words, other.words);

  @override
  int get hashCode =>
      Object.hash(time, text, translation, romanization, Object.hashAll(words));
}

@immutable
class LyricData {
  const LyricData({
    required this.lyric,
    this.tlyric,
    this.rlyric,
    this.awlyric,
    this.lines = const <LyricLine>[],
  });

  final String lyric;
  final String? tlyric;
  final String? rlyric;
  final String? awlyric;
  final List<LyricLine> lines;

  static final RegExp _timeExp = RegExp(r'\[(\d{1,3}):(\d{2})(?:[.:](\d+))?\]');
  static final RegExp _offsetExp =
      RegExp(r'\[offset:\s*([+-]?\d+)\s*\]', caseSensitive: false);
  static final RegExp _inlineWordTagExp =
      RegExp(r'<\d{1,3}:\d{2}(?:[.:]\d+)?>|<\d+,\d+(?:,\d+)?>');
  static final RegExp _awWordExp = RegExp(r'<(\d+),(\d+)(?:,\d+)?>([^<]*)');

  static int? _extractOffsetMs(String? text) {
    if (text == null || text.isEmpty) return null;
    final m = _offsetExp.firstMatch(text);
    if (m == null) return null;
    return int.tryParse(m.group(1)!);
  }

  static String _cleanLyricText(String rawLine) {
    return rawLine
        .replaceAll(_timeExp, '')
        .replaceAll(_inlineWordTagExp, '')
        .trim();
  }

  static List<LyricWord> _parseAwWords(String body) {
    final matches = _awWordExp.allMatches(body).toList();
    if (matches.isEmpty) return const <LyricWord>[];
    final words = <LyricWord>[];
    for (final m in matches) {
      final offset = int.tryParse(m.group(1)!) ?? 0;
      final dur = int.tryParse(m.group(2)!) ?? 0;
      final txt = m.group(3) ?? '';
      if (txt.isEmpty) continue;
      words.add(LyricWord(offsetMs: offset, durationMs: dur, text: txt));
    }
    return words.isEmpty
        ? const <LyricWord>[]
        : List<LyricWord>.unmodifiable(words);
  }

  static List<LyricLine> parseLrc(
    String raw, [
    String? tRaw,
    String? rRaw,
    String? awRaw,
  ]) {
    final mainOffsetMs = _extractOffsetMs(raw) ?? 0;

    List<({int ms, String text})> parseAux(String? aux, int fallbackOffsetMs) {
      if (aux == null || aux.trim().isEmpty) return const [];
      // Respect the auxiliary track's own [offset:] tag when present; only fall back
      // to the main track's offset when the auxiliary track declares none.
      final auxOffsetMs = _extractOffsetMs(aux) ?? fallbackOffsetMs;
      final list = <({int ms, String text})>[];
      for (final line in aux.split(RegExp(r'\r?\n'))) {
        final matches = _timeExp.allMatches(line).toList();
        if (matches.isEmpty) continue;
        final text = _cleanLyricText(line);
        // Filter NetEase '//' empty-translation placeholder markers.
        if (text.isEmpty || text == '//') continue;
        for (final m in matches) {
          final ms = (_matchToMs(m) + auxOffsetMs).clamp(0, 86400000);
          list.add((ms: ms, text: text));
        }
      }
      list.sort((a, b) => a.ms.compareTo(b.ms));
      return list;
    }

    List<({int ms, List<LyricWord> words, String text})> parseAw(String? aw) {
      if (aw == null || aw.trim().isEmpty) return const [];
      final awOffsetMs = _extractOffsetMs(aw) ?? mainOffsetMs;
      final list = <({int ms, List<LyricWord> words, String text})>[];
      for (final line in aw.split(RegExp(r'\r?\n'))) {
        final matches = _timeExp.allMatches(line).toList();
        if (matches.isEmpty) continue;
        final body = line.replaceAll(_timeExp, '').trim();
        final words = _parseAwWords(body);
        final text = _cleanLyricText(line);
        if (text.isEmpty) continue;
        for (final m in matches) {
          final ms = (_matchToMs(m) + awOffsetMs).clamp(0, 86400000);
          list.add((ms: ms, words: words, text: text));
        }
      }
      list.sort((a, b) => a.ms.compareTo(b.ms));
      return list;
    }

    String? findNearest(
      List<({int ms, String text})> entries,
      int targetMs, {
      int toleranceMs = 300,
    }) {
      if (entries.isEmpty) return null;
      var lo = 0;
      var hi = entries.length - 1;
      while (lo < hi) {
        final mid = (lo + hi) >> 1;
        if (entries[mid].ms < targetMs) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      String? best;
      var bestDist = toleranceMs + 1;
      for (final idx in [lo - 1, lo, lo + 1]) {
        if (idx < 0 || idx >= entries.length) continue;
        final dist = (entries[idx].ms - targetMs).abs();
        if (dist < bestDist) {
          bestDist = dist;
          best = entries[idx].text;
        }
      }
      return best;
    }

    List<LyricWord> findNearestWords(
      List<({int ms, List<LyricWord> words, String text})> entries,
      int targetMs, {
      int toleranceMs = 300,
    }) {
      if (entries.isEmpty) return const <LyricWord>[];
      var lo = 0;
      var hi = entries.length - 1;
      while (lo < hi) {
        final mid = (lo + hi) >> 1;
        if (entries[mid].ms < targetMs) {
          lo = mid + 1;
        } else {
          hi = mid;
        }
      }
      List<LyricWord> best = const <LyricWord>[];
      var bestDist = toleranceMs + 1;
      for (final idx in [lo - 1, lo, lo + 1]) {
        if (idx < 0 || idx >= entries.length) continue;
        final dist = (entries[idx].ms - targetMs).abs();
        if (dist < bestDist && entries[idx].words.isNotEmpty) {
          bestDist = dist;
          best = entries[idx].words;
        }
      }
      return best;
    }

    final translations = parseAux(tRaw, mainOffsetMs);
    final romanizations = parseAux(rRaw, mainOffsetMs);
    final awEntries = parseAw(awRaw);

    final result = <LyricLine>[];
    for (final line in raw.split(RegExp(r'\r?\n'))) {
      final matches = _timeExp.allMatches(line).toList();
      if (matches.isEmpty) continue;
      final body = line.replaceAll(_timeExp, '').trim();
      final inlineWords = _parseAwWords(body);
      final text = _cleanLyricText(line);
      if (text.isEmpty) continue;
      for (final m in matches) {
        final ms = (_matchToMs(m) + mainOffsetMs).clamp(0, 86400000);
        final words = inlineWords.isNotEmpty
            ? inlineWords
            : findNearestWords(awEntries, ms);
        result.add(
          LyricLine(
            time: Duration(milliseconds: ms),
            text: text,
            translation: findNearest(translations, ms),
            romanization: findNearest(romanizations, ms),
            words: words,
          ),
        );
      }
    }

    // If primary `lyric` contained no synced timestamps (or was empty) but `awlyric`
    // has valid synced lines, build lines from `awlyric`.
    if (result.isEmpty && awEntries.isNotEmpty) {
      for (final entry in awEntries) {
        result.add(
          LyricLine(
            time: Duration(milliseconds: entry.ms),
            text: entry.text,
            translation: findNearest(translations, entry.ms),
            romanization: findNearest(romanizations, entry.ms),
            words: entry.words,
          ),
        );
      }
    }

    result.sort((a, b) => a.time.compareTo(b.time));
    return List<LyricLine>.unmodifiable(result);
  }

  static int _matchToMs(RegExpMatch m) {
    final min = int.parse(m.group(1)!);
    final sec = int.parse(m.group(2)!);
    final fracStr = m.group(3) ?? '0';
    final ms = fracStr.length == 1
        ? int.parse(fracStr) * 100
        : fracStr.length == 2
            ? int.parse(fracStr) * 10
            : int.parse(fracStr.substring(0, 3));
    return min * 60000 + sec * 1000 + ms;
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is LyricData &&
          lyric == other.lyric &&
          tlyric == other.tlyric &&
          rlyric == other.rlyric &&
          awlyric == other.awlyric &&
          listEquals(lines, other.lines);

  @override
  int get hashCode => Object.hash(lyric, tlyric, rlyric, awlyric, Object.hashAll(lines));
}

enum PlaybackLoopMode { listLoop, singleLoop, shuffle }

@immutable
class PlaybackResolveStatus {
  const PlaybackResolveStatus({
    this.stage = ResolveStage.idle,
    this.sourceName,
    this.quality,
    this.fromCache = false,
    this.error,
  });

  final ResolveStage stage;
  final String? sourceName;
  final String? quality;
  final bool fromCache;
  final String? error;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is PlaybackResolveStatus &&
          stage == other.stage &&
          sourceName == other.sourceName &&
          quality == other.quality &&
          fromCache == other.fromCache &&
          error == other.error;

  @override
  int get hashCode => Object.hash(stage, sourceName, quality, fromCache, error);
}

@immutable
class MusicCommentItem {
  const MusicCommentItem({
    required this.id,
    required this.source,
    required this.text,
    required this.userName,
    this.avatar,
    this.userId,
    this.timeMs,
    this.location,
    this.likedCount = 0,
    this.images = const <String>[],
    this.replies = const <MusicCommentItem>[],
  });

  final String id;
  final String source;
  final String text;
  final String userName;
  final String? avatar;
  final String? userId;
  final int? timeMs;
  final String? location;
  final int likedCount;
  final List<String> images;
  final List<MusicCommentItem> replies;

  MusicCommentItem copyWith({
    String? id,
    String? source,
    String? text,
    int? likedCount,
  }) {
    return MusicCommentItem(
      id: id ?? this.id,
      source: source ?? this.source,
      text: text ?? this.text,
      userName: userName,
      avatar: avatar,
      userId: userId,
      timeMs: timeMs,
      location: location,
      likedCount: likedCount ?? this.likedCount,
      images: images,
      replies: replies,
    );
  }

  static MusicCommentItem? fromCatalogJson(
    Map<String, dynamic> json,
    String source,
  ) {
    final text = json['text']?.toString().trim() ?? '';
    if (text.isEmpty) return null;

    final rawTime = _optInt(json['time']);
    final timeMs = (rawTime != null && rawTime > 0)
        ? (rawTime < 100000000000 ? rawTime * 1000 : rawTime)
        : null;
    final liked = _optInt(json['likedCount']) ?? 0;
    final safeLiked = liked < 0 ? 0 : liked;

    final rawImages = json['images'];
    final images = rawImages is List
        ? rawImages
            .map((e) => e?.toString().trim() ?? '')
            .where((u) => u.startsWith('http'))
            .toList()
        : const <String>[];

    final rawReplies = json['reply'];
    final replies = <MusicCommentItem>[];
    if (rawReplies is List) {
      for (final r in rawReplies) {
        if (r is Map) {
          final parsed = fromCatalogJson(Map<String, dynamic>.from(r), source);
          if (parsed != null) replies.add(parsed);
        }
      }
    }

    final avatarRaw = json['avatar']?.toString().trim();
    final normalizedAvatar = CoverUrlUtils.normalizeUrl(avatarRaw, thumbnailSize: 120);
    final locationRaw = json['location']?.toString().trim();
    final userNameRaw = json['userName']?.toString().trim();

    return MusicCommentItem(
      id: json['id']?.toString().trim() ?? '',
      source: source,
      text: text,
      userName:
          (userNameRaw != null && userNameRaw.isNotEmpty) ? userNameRaw : '匿名乐迷',
      avatar: normalizedAvatar,
      userId: json['userId']?.toString(),
      timeMs: timeMs,
      location:
          (locationRaw != null && locationRaw.isNotEmpty) ? locationRaw : null,
      likedCount: safeLiked,
      images: images,
      replies: replies,
    );
  }
}

@immutable
class AggregatedCommentsResult {
  const AggregatedCommentsResult({
    required this.list,
    required this.platformCounts,
    required this.fetchedAtMs,
  });

  final List<MusicCommentItem> list;
  final Map<String, int> platformCounts;
  final int fetchedAtMs;
}
