import 'package:flutter/foundation.dart';

/// Strongly-typed platform-specific track reference metadata.
/// Replaces the untyped `Map<String, dynamic> extraMeta` bag on `MusicTrack`.
@immutable
sealed class PlatformTrackExtra {
  const PlatformTrackExtra();

  String get platform;

  Map<String, dynamic> toJson();

  static PlatformTrackExtra fromJson(Map<String, dynamic> json) {
    final platform = (json['platform'] ?? json['source'] ?? '').toString().trim().toLowerCase();
    String? optStr(Object? v) {
      if (v == null) return null;
      final s = v.toString().trim();
      return s.isEmpty ? null : s;
    }

    switch (platform) {
      case 'wy':
        final rawIds = json['artistIds'];
        final artistIds = <String>[
          if (rawIds is List)
            ...rawIds.map((e) => e.toString().trim()).where((s) => s.isNotEmpty),
        ];
        final singleArtist = optStr(json['artistId'] ?? json['wyArtistId']);
        if (singleArtist != null && !artistIds.contains(singleArtist)) {
          artistIds.insert(0, singleArtist);
        }
        return WyTrackExtra(
          songId: optStr(json['songId'] ?? json['musicId']) ?? '',
          albumId: optStr(json['albumId']),
          artistIds: List<String>.unmodifiable(artistIds),
        );
      case 'tx':
        return TxTrackExtra(
          songMid: optStr(json['songMid'] ?? json['musicId']) ?? '',
          songId: optStr(json['songId']),
          mediaMid: optStr(json['mediaMid'] ?? json['strMediaMid']),
          albumMid: optStr(json['albumMid']),
        );
      case 'kg':
        return KgTrackExtra(
          audioId: optStr(json['audioId'] ?? json['musicId']),
          fileHash: optStr(json['fileHash'] ?? json['hash']),
          albumId: optStr(json['albumId']),
          albumAudioId: optStr(json['albumAudioId']),
        );
      case 'kw':
        return KwTrackExtra(
          songId: optStr(json['songId'] ?? json['musicId']) ?? '',
          albumId: optStr(json['albumId']),
        );
      case 'mg':
        return MgTrackExtra(
          songId: optStr(json['songId'] ?? json['musicId']) ?? '',
          copyrightId: optStr(json['copyrightId']),
          albumId: optStr(json['albumId']),
          lrcUrl: optStr(json['lrcUrl']),
          mrcUrl: optStr(json['mrcUrl']),
          trcUrl: optStr(json['trcUrl']),
        );
      default:
        final raw = Map<String, dynamic>.from(json)
          ..remove('platform')
          ..remove('nativeId');
        return UnknownTrackExtra(
          platform: platform,
          nativeId: optStr(json['nativeId'] ?? json['songId'] ?? json['musicId']) ?? '',
          raw: Map<String, dynamic>.unmodifiable(raw),
        );
    }
  }
}

@immutable
final class WyTrackExtra extends PlatformTrackExtra {
  const WyTrackExtra({
    required this.songId,
    this.albumId,
    this.artistIds = const <String>[],
  });

  @override
  String get platform => 'wy';

  final String songId;
  final String? albumId;
  final List<String> artistIds;

  String? get primaryArtistId => artistIds.isNotEmpty ? artistIds.first : null;

  WyTrackExtra copyWith({
    String? songId,
    String? albumId,
    bool clearAlbumId = false,
    List<String>? artistIds,
  }) {
    return WyTrackExtra(
      songId: songId ?? this.songId,
      albumId: clearAlbumId ? null : (albumId ?? this.albumId),
      artistIds: artistIds ?? this.artistIds,
    );
  }

  @override
  Map<String, dynamic> toJson() => <String, dynamic>{
        'platform': platform,
        'songId': songId,
        if (albumId != null && albumId!.isNotEmpty) 'albumId': albumId,
        if (artistIds.isNotEmpty) 'artistIds': artistIds,
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is WyTrackExtra &&
          songId == other.songId &&
          albumId == other.albumId &&
          listEquals(artistIds, other.artistIds);

  @override
  int get hashCode => Object.hash(platform, songId, albumId, Object.hashAll(artistIds));
}

@immutable
final class TxTrackExtra extends PlatformTrackExtra {
  const TxTrackExtra({
    required this.songMid,
    this.songId,
    this.mediaMid,
    this.albumMid,
  });

  @override
  String get platform => 'tx';

  final String songMid;
  final String? songId;
  final String? mediaMid;
  final String? albumMid;

  TxTrackExtra copyWith({
    String? songMid,
    String? songId,
    String? mediaMid,
    String? albumMid,
  }) {
    return TxTrackExtra(
      songMid: songMid ?? this.songMid,
      songId: songId ?? this.songId,
      mediaMid: mediaMid ?? this.mediaMid,
      albumMid: albumMid ?? this.albumMid,
    );
  }

  @override
  Map<String, dynamic> toJson() => <String, dynamic>{
        'platform': platform,
        'songMid': songMid,
        if (songId != null && songId!.isNotEmpty) 'songId': songId,
        if (mediaMid != null && mediaMid!.isNotEmpty) 'mediaMid': mediaMid,
        if (albumMid != null && albumMid!.isNotEmpty) 'albumMid': albumMid,
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is TxTrackExtra &&
          songMid == other.songMid &&
          songId == other.songId &&
          mediaMid == other.mediaMid &&
          albumMid == other.albumMid;

  @override
  int get hashCode => Object.hash(platform, songMid, songId, mediaMid, albumMid);
}

@immutable
final class KgTrackExtra extends PlatformTrackExtra {
  const KgTrackExtra({
    this.audioId,
    this.fileHash,
    this.albumId,
    this.albumAudioId,
  });

  @override
  String get platform => 'kg';

  final String? audioId;
  final String? fileHash;
  final String? albumId;
  final String? albumAudioId;

  KgTrackExtra copyWith({
    String? audioId,
    String? fileHash,
    String? albumId,
    String? albumAudioId,
  }) {
    return KgTrackExtra(
      audioId: audioId ?? this.audioId,
      fileHash: fileHash ?? this.fileHash,
      albumId: albumId ?? this.albumId,
      albumAudioId: albumAudioId ?? this.albumAudioId,
    );
  }

  @override
  Map<String, dynamic> toJson() => <String, dynamic>{
        'platform': platform,
        if (audioId != null && audioId!.isNotEmpty) 'audioId': audioId,
        if (fileHash != null && fileHash!.isNotEmpty) 'fileHash': fileHash,
        if (albumId != null && albumId!.isNotEmpty) 'albumId': albumId,
        if (albumAudioId != null && albumAudioId!.isNotEmpty)
          'albumAudioId': albumAudioId,
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is KgTrackExtra &&
          audioId == other.audioId &&
          fileHash == other.fileHash &&
          albumId == other.albumId &&
          albumAudioId == other.albumAudioId;

  @override
  int get hashCode => Object.hash(platform, audioId, fileHash, albumId, albumAudioId);
}

@immutable
final class KwTrackExtra extends PlatformTrackExtra {
  const KwTrackExtra({
    required this.songId,
    this.albumId,
  });

  @override
  String get platform => 'kw';

  final String songId;
  final String? albumId;

  KwTrackExtra copyWith({
    String? songId,
    String? albumId,
  }) {
    return KwTrackExtra(
      songId: songId ?? this.songId,
      albumId: albumId ?? this.albumId,
    );
  }

  @override
  Map<String, dynamic> toJson() => <String, dynamic>{
        'platform': platform,
        'songId': songId,
        if (albumId != null && albumId!.isNotEmpty) 'albumId': albumId,
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is KwTrackExtra && songId == other.songId && albumId == other.albumId;

  @override
  int get hashCode => Object.hash(platform, songId, albumId);
}

@immutable
final class MgTrackExtra extends PlatformTrackExtra {
  const MgTrackExtra({
    required this.songId,
    this.copyrightId,
    this.albumId,
    this.lrcUrl,
    this.mrcUrl,
    this.trcUrl,
  });

  @override
  String get platform => 'mg';

  final String songId;
  final String? copyrightId;
  final String? albumId;
  final String? lrcUrl;
  final String? mrcUrl;
  final String? trcUrl;

  MgTrackExtra copyWith({
    String? songId,
    String? copyrightId,
    String? albumId,
    String? lrcUrl,
    String? mrcUrl,
    String? trcUrl,
  }) {
    return MgTrackExtra(
      songId: songId ?? this.songId,
      copyrightId: copyrightId ?? this.copyrightId,
      albumId: albumId ?? this.albumId,
      lrcUrl: lrcUrl ?? this.lrcUrl,
      mrcUrl: mrcUrl ?? this.mrcUrl,
      trcUrl: trcUrl ?? this.trcUrl,
    );
  }

  @override
  Map<String, dynamic> toJson() => <String, dynamic>{
        'platform': platform,
        'songId': songId,
        if (copyrightId != null && copyrightId!.isNotEmpty)
          'copyrightId': copyrightId,
        if (albumId != null && albumId!.isNotEmpty) 'albumId': albumId,
        if (lrcUrl != null && lrcUrl!.isNotEmpty) 'lrcUrl': lrcUrl,
        if (mrcUrl != null && mrcUrl!.isNotEmpty) 'mrcUrl': mrcUrl,
        if (trcUrl != null && trcUrl!.isNotEmpty) 'trcUrl': trcUrl,
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is MgTrackExtra &&
          songId == other.songId &&
          copyrightId == other.copyrightId &&
          albumId == other.albumId &&
          lrcUrl == other.lrcUrl &&
          mrcUrl == other.mrcUrl &&
          trcUrl == other.trcUrl;

  @override
  int get hashCode =>
      Object.hash(platform, songId, copyrightId, albumId, lrcUrl, mrcUrl, trcUrl);
}

@immutable
final class UnknownTrackExtra extends PlatformTrackExtra {
  const UnknownTrackExtra({
    required this.platform,
    required this.nativeId,
    this.raw = const <String, dynamic>{},
  });

  @override
  final String platform;
  final String nativeId;
  final Map<String, dynamic> raw;

  @override
  Map<String, dynamic> toJson() => <String, dynamic>{
        ...raw,
        'platform': platform,
        'nativeId': nativeId,
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is UnknownTrackExtra &&
          platform == other.platform &&
          nativeId == other.nativeId &&
          mapEquals(raw, other.raw);

  @override
  int get hashCode => Object.hash(platform, nativeId, Object.hashAllUnordered(raw.keys));
}
