import 'package:flutter/foundation.dart';

import 'generated_constants.dart';
import 'platform_track_extra.dart';

export 'platform_track_extra.dart';

final Set<String> _kKnownPlatformSet = Set<String>.unmodifiable(
  ContractConstants.platforms,
);
final RegExp _kPlatformSegmentRe = RegExp(r'^[a-z0-9][a-z0-9_-]*$');
final RegExp _kWhitespaceOrControlRe = RegExp(r'[\s\u0000-\u001f\u007f]');
final RegExp _kKgHexHashRe = RegExp(r'^[a-f0-9]{8,}$', caseSensitive: false);
final RegExp _kDigitsOnlyRe = RegExp(r'^\d*$');

bool isKnownPlatformId(String value) => _kKnownPlatformSet.contains(value);

@immutable
class ParsedTrackId {
  const ParsedTrackId({
    required this.platform,
    required this.nativeId,
    this.audioId,
    this.fileHash,
  });

  final String platform;
  final String nativeId;
  final String? audioId;
  final String? fileHash;

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is ParsedTrackId &&
          platform == other.platform &&
          nativeId == other.nativeId &&
          audioId == other.audioId &&
          fileHash == other.fileHash;

  @override
  int get hashCode => Object.hash(platform, nativeId, audioId, fileHash);

  @override
  String toString() =>
      'ParsedTrackId(platform: $platform, nativeId: $nativeId, audioId: $audioId, fileHash: $fileHash)';
}

String? _toOptionalString(Object? value) {
  if (value is String) {
    final trimmed = value.trim();
    return trimmed.isNotEmpty ? trimmed : null;
  }
  if (value is num && value.isFinite) {
    return value.toString();
  }
  return null;
}

String stripPlatformPrefixes(String raw, String platform) {
  var current = raw.trim();
  if (current.isEmpty || platform.isEmpty) return current;
  final colonPrefix = '$platform:';
  final underscorePrefix = '${platform}_';
  while (current.isNotEmpty) {
    final lower = current.toLowerCase();
    if (lower.startsWith(colonPrefix)) {
      current = current.substring(colonPrefix.length).trim();
      continue;
    }
    if (lower.startsWith(underscorePrefix)) {
      current = current.substring(underscorePrefix.length).trim();
      continue;
    }
    break;
  }
  return current;
}

String _normalizeKgAudioId(String? raw) {
  final cleaned = stripPlatformPrefixes(raw ?? '', 'kg');
  return cleaned == '0' ? '' : cleaned;
}

String _normalizeKgHash(String? raw) {
  var cleaned = (raw ?? '').trim();
  if (cleaned.toLowerCase().startsWith('hash:')) {
    cleaned = cleaned.substring(5).trim();
  }
  return cleaned;
}

({String audioId, String fileHash}) _parseKgRemainder(String remainder) {
  final trimmed = stripPlatformPrefixes(remainder, 'kg');
  if (trimmed.isEmpty) return (audioId: '', fileHash: '');

  final lower = trimmed.toLowerCase();
  if (lower.startsWith('hash:')) {
    return (audioId: '', fileHash: _normalizeKgHash(trimmed.substring(5)));
  }

  final colonIdx = trimmed.indexOf(':');
  if (colonIdx != -1) {
    final left = _normalizeKgAudioId(trimmed.substring(0, colonIdx));
    final right = _normalizeKgHash(trimmed.substring(colonIdx + 1));
    return (audioId: left, fileHash: right);
  }

  final underscoreIdx = trimmed.indexOf('_');
  if (underscoreIdx != -1) {
    final leftRaw = trimmed.substring(0, underscoreIdx).trim();
    final rightRaw = trimmed.substring(underscoreIdx + 1).trim();
    if (rightRaw.isNotEmpty &&
        (_kDigitsOnlyRe.hasMatch(leftRaw) || _kKgHexHashRe.hasMatch(rightRaw))) {
      return (
        audioId: _normalizeKgAudioId(leftRaw),
        fileHash: _normalizeKgHash(rightRaw),
      );
    }
  }

  return (audioId: _normalizeKgAudioId(trimmed), fileHash: '');
}

String _formatKgTrackId(String? audioIdRaw, String? fileHashRaw) {
  var audioId = _normalizeKgAudioId(audioIdRaw);
  var fileHash = _normalizeKgHash(fileHashRaw);

  if (fileHash.isEmpty &&
      audioId.isNotEmpty &&
      (audioId.contains(':') || audioId.contains('_'))) {
    final parsed = _parseKgRemainder(audioId);
    audioId = parsed.audioId;
    fileHash = parsed.fileHash;
  }

  if (audioId.isNotEmpty && fileHash.isNotEmpty) {
    return 'kg:$audioId:$fileHash';
  }
  if (fileHash.isNotEmpty) {
    return 'kg:hash:$fileHash';
  }
  if (audioId.isNotEmpty) {
    return 'kg:$audioId';
  }
  throw ArgumentError('Cannot build kg TrackId: missing both audioId and fileHash');
}

/// Builds a canonical `TrackId` from a typed [PlatformTrackExtra].
String buildTrackId(PlatformTrackExtra ref) {
  switch (ref) {
    case WyTrackExtra(:final songId):
      final cleaned = stripPlatformPrefixes(songId, 'wy');
      if (cleaned.isEmpty) {
        throw ArgumentError('Cannot build wy TrackId: songId is empty');
      }
      return 'wy:$cleaned';
    case TxTrackExtra(:final songMid, :final songId):
      final mid = stripPlatformPrefixes(songMid, 'tx');
      final primary = mid.isNotEmpty ? mid : stripPlatformPrefixes(songId ?? '', 'tx');
      if (primary.isEmpty) {
        throw ArgumentError('Cannot build tx TrackId: songMid is empty');
      }
      return 'tx:$primary';
    case KgTrackExtra(:final audioId, :final fileHash):
      return _formatKgTrackId(audioId, fileHash);
    case KwTrackExtra(:final songId):
      final cleaned = stripPlatformPrefixes(songId, 'kw');
      if (cleaned.isEmpty) {
        throw ArgumentError('Cannot build kw TrackId: songId is empty');
      }
      return 'kw:$cleaned';
    case MgTrackExtra(:final songId):
      final cleaned = stripPlatformPrefixes(songId, 'mg');
      if (cleaned.isEmpty) {
        throw ArgumentError('Cannot build mg TrackId: songId is empty');
      }
      return 'mg:$cleaned';
    case UnknownTrackExtra(:final platform, :final nativeId):
      return canonicalizeTrackId(nativeId, platformHint: platform);
  }
}

/// Canonicalizes a raw/legacy track identifier into canonical `TrackId` format.
String canonicalizeTrackId(String rawId, {String? platformHint}) {
  final trimmed = rawId.trim();
  if (trimmed.isEmpty) {
    throw ArgumentError('Cannot canonicalize empty TrackId');
  }

  var platform = (platformHint ?? '').trim().toLowerCase();
  var remainder = trimmed;

  if (platform.isEmpty) {
    final colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0) {
      final prefix = trimmed.substring(0, colonIdx).toLowerCase();
      if (_kPlatformSegmentRe.hasMatch(prefix)) {
        platform = prefix;
        remainder = trimmed.substring(colonIdx + 1);
      }
    }
  }

  if (platform.isEmpty) {
    final underscoreIdx = trimmed.indexOf('_');
    if (underscoreIdx > 0) {
      final prefix = trimmed.substring(0, underscoreIdx).toLowerCase();
      if (isKnownPlatformId(prefix)) {
        platform = prefix;
        remainder = trimmed.substring(underscoreIdx + 1);
      }
    }
  }

  if (platform.isEmpty) {
    throw ArgumentError('Cannot infer platform for TrackId: "$rawId"');
  }
  if (!_kPlatformSegmentRe.hasMatch(platform)) {
    throw ArgumentError('Invalid platform identifier: "$platform"');
  }

  if (platform == 'kg') {
    final parsed = _parseKgRemainder(remainder);
    return _formatKgTrackId(parsed.audioId, parsed.fileHash);
  }

  final nativeId = stripPlatformPrefixes(remainder, platform);
  if (nativeId.isEmpty) {
    throw ArgumentError(
      'Cannot canonicalize $platform TrackId: native identifier is empty',
    );
  }
  return '$platform:$nativeId';
}

/// Parses a strictly canonical `TrackId`. Returns `null` if invalid or non-canonical.
ParsedTrackId? parseTrackId(String trackId) {
  if (trackId.isEmpty || _kWhitespaceOrControlRe.hasMatch(trackId)) {
    return null;
  }
  final colonIdx = trackId.indexOf(':');
  if (colonIdx <= 0 || colonIdx == trackId.length - 1) return null;

  final platform = trackId.substring(0, colonIdx);
  final rest = trackId.substring(colonIdx + 1);
  if (!_kPlatformSegmentRe.hasMatch(platform) || rest.isEmpty) return null;

  final lowerRest = rest.toLowerCase();
  if (lowerRest.startsWith('$platform:') || lowerRest.startsWith('${platform}_')) {
    return null;
  }

  if (platform == 'kg') {
    if (rest.startsWith('hash:')) {
      final fileHash = rest.substring(5);
      if (fileHash.isEmpty || fileHash.contains(':')) return null;
      return ParsedTrackId(platform: platform, nativeId: rest, fileHash: fileHash);
    }
    final secondColon = rest.indexOf(':');
    if (secondColon != -1) {
      final audioId = rest.substring(0, secondColon);
      final fileHash = rest.substring(secondColon + 1);
      if (audioId.isEmpty ||
          audioId == '0' ||
          fileHash.isEmpty ||
          fileHash.contains(':')) {
        return null;
      }
      return ParsedTrackId(
        platform: platform,
        nativeId: rest,
        audioId: audioId,
        fileHash: fileHash,
      );
    }
    if (rest == '0') return null;
    return ParsedTrackId(platform: platform, nativeId: rest, audioId: rest);
  }

  return ParsedTrackId(platform: platform, nativeId: rest);
}

/// Returns true iff [value] is already a strictly canonical `TrackId`.
bool isCanonicalTrackId(String value) {
  final parsed = parseTrackId(value);
  if (parsed == null) return false;
  try {
    return canonicalizeTrackId(value, platformHint: parsed.platform) == value;
  } catch (_) {
    return false;
  }
}

/// Builds a canonical `TrackId` from raw track/catalog fields (100% parity with
/// `packages/shared/common/trackId.ts` `buildTrackIdFromMusicInfo`).
String buildTrackIdFromRaw({
  String? source,
  String? id,
  Object? musicId,
  Object? songMid,
  Object? songId,
  Object? hash,
}) {
  final platform = (source ?? '').trim().toLowerCase();
  final rawMusicId = _toOptionalString(musicId);
  final rawId = _toOptionalString(id);

  if (platform == 'kg') {
    var audioId = _normalizeKgAudioId(rawMusicId);
    var fileHash = _normalizeKgHash(_toOptionalString(hash));

    if ((audioId.isEmpty || fileHash.isEmpty) && rawId != null) {
      final parsedFromId = _parseKgRemainder(rawId);
      if (audioId.isEmpty && parsedFromId.audioId.isNotEmpty) {
        audioId = parsedFromId.audioId;
      }
      if (fileHash.isEmpty && parsedFromId.fileHash.isNotEmpty) {
        fileHash = parsedFromId.fileHash;
      }
    }

    if (audioId.isNotEmpty || fileHash.isNotEmpty) {
      return _formatKgTrackId(audioId, fileHash);
    }
    if (rawId != null) {
      return canonicalizeTrackId(rawId, platformHint: 'kg');
    }
    throw ArgumentError(
      'Cannot build kg TrackId from raw fields: missing audioId, hash, and id',
    );
  }

  if (platform == 'tx') {
    final candidate =
        _toOptionalString(songMid) ?? rawMusicId ?? rawId ?? _toOptionalString(songId);
    if (candidate == null) {
      throw ArgumentError(
        'Cannot build tx TrackId from raw fields: missing songMid, musicId, and id',
      );
    }
    return canonicalizeTrackId(candidate, platformHint: 'tx');
  }

  if (platform.isNotEmpty) {
    final candidate = rawMusicId ?? rawId;
    if (candidate == null) {
      throw ArgumentError(
        'Cannot build $platform TrackId from raw fields: missing musicId and id',
      );
    }
    return canonicalizeTrackId(candidate, platformHint: platform);
  }

  if (rawId != null) {
    return canonicalizeTrackId(rawId);
  }
  throw ArgumentError('Cannot build TrackId from raw fields: missing source and id');
}

/// Builds a [PlatformTrackExtra] from raw catalog JSON / legacy fields.
PlatformTrackExtra extractPlatformTrackExtra({
  required String source,
  String? id,
  Object? musicId,
  Object? albumId,
  Map<String, dynamic> meta = const <String, dynamic>{},
}) {
  final platform = source.trim().toLowerCase();
  final rawMusicId = _toOptionalString(musicId ?? meta['musicId']);
  final rawId = _toOptionalString(id);
  final optAlbumId = _toOptionalString(albumId ?? meta['albumId']);

  switch (platform) {
    case 'wy':
      final songId = stripPlatformPrefixes(rawMusicId ?? rawId ?? '', 'wy');
      final artistIds = <String>[];
      final rawArtistIds = meta['artistIds'];
      if (rawArtistIds is List) {
        for (final item in rawArtistIds) {
          final s = _toOptionalString(item);
          if (s != null && !artistIds.contains(s)) artistIds.add(s);
        }
      }
      final wyArtistId = _toOptionalString(meta['wyArtistId'] ?? meta['artistId']);
      if (wyArtistId != null && !artistIds.contains(wyArtistId)) {
        artistIds.insert(0, wyArtistId);
      }
      return WyTrackExtra(
        songId: songId,
        albumId: optAlbumId,
        artistIds: List<String>.unmodifiable(artistIds),
      );
    case 'tx':
      final songMid = stripPlatformPrefixes(
        _toOptionalString(meta['songMid']) ??
            rawMusicId ??
            rawId ??
            _toOptionalString(meta['songId']) ??
            '',
        'tx',
      );
      return TxTrackExtra(
        songMid: songMid,
        songId: _toOptionalString(meta['songId']),
        mediaMid: _toOptionalString(meta['strMediaMid'] ?? meta['mediaMid']),
        albumMid: _toOptionalString(meta['albumMid']),
      );
    case 'kg':
      var audioId = _normalizeKgAudioId(rawMusicId);
      var fileHash = _normalizeKgHash(_toOptionalString(meta['hash'] ?? meta['fileHash']));
      if ((audioId.isEmpty || fileHash.isEmpty) && rawId != null) {
        final parsed = _parseKgRemainder(rawId);
        if (audioId.isEmpty && parsed.audioId.isNotEmpty) audioId = parsed.audioId;
        if (fileHash.isEmpty && parsed.fileHash.isNotEmpty) fileHash = parsed.fileHash;
      }
      return KgTrackExtra(
        audioId: audioId.isNotEmpty ? audioId : null,
        fileHash: fileHash.isNotEmpty ? fileHash : null,
        albumId: optAlbumId,
        albumAudioId: _toOptionalString(meta['albumAudioId']),
      );
    case 'kw':
      final songId = stripPlatformPrefixes(rawMusicId ?? rawId ?? '', 'kw');
      return KwTrackExtra(
        songId: songId,
        albumId: optAlbumId,
      );
    case 'mg':
      final songId = stripPlatformPrefixes(rawMusicId ?? rawId ?? '', 'mg');
      return MgTrackExtra(
        songId: songId,
        copyrightId: _toOptionalString(meta['copyrightId']),
        albumId: optAlbumId,
        lrcUrl: _toOptionalString(meta['lrcUrl']),
        mrcUrl: _toOptionalString(meta['mrcUrl']),
        trcUrl: _toOptionalString(meta['trcUrl']),
      );
    default:
      final nativeId = stripPlatformPrefixes(rawMusicId ?? rawId ?? '', platform);
      return UnknownTrackExtra(
        platform: platform,
        nativeId: nativeId,
        raw: Map<String, dynamic>.unmodifiable(meta),
      );
  }
}

/// Minimal structural interface allowing `buildTrackIdFromTrack` to work with
/// `MusicTrack` without introducing a circular import.
abstract interface class TrackIdConvertible {
  String get id;
  String get source;
  String get musicId;
  PlatformTrackExtra get platformExtra;
}

/// Builds a canonical `TrackId` from any [TrackIdConvertible] (such as `MusicTrack`).
String buildTrackIdFromTrack(TrackIdConvertible track) {
  final extra = track.platformExtra;
  switch (extra) {
    case TxTrackExtra(:final songMid, :final songId):
      return buildTrackIdFromRaw(
        source: track.source,
        id: track.id,
        musicId: track.musicId,
        songMid: songMid.isNotEmpty ? songMid : null,
        songId: songId,
      );
    case KgTrackExtra(:final audioId, :final fileHash):
      return buildTrackIdFromRaw(
        source: track.source,
        id: track.id,
        musicId: audioId ?? (fileHash != null && fileHash.isNotEmpty ? '' : track.musicId),
        hash: fileHash,
      );
    case WyTrackExtra(:final songId):
      return buildTrackIdFromRaw(
        source: track.source,
        id: track.id,
        musicId: songId.isNotEmpty ? songId : track.musicId,
      );
    case KwTrackExtra(:final songId):
      return buildTrackIdFromRaw(
        source: track.source,
        id: track.id,
        musicId: songId.isNotEmpty ? songId : track.musicId,
      );
    case MgTrackExtra(:final songId):
      return buildTrackIdFromRaw(
        source: track.source,
        id: track.id,
        musicId: songId.isNotEmpty ? songId : track.musicId,
      );
    case UnknownTrackExtra():
      return buildTrackIdFromRaw(
        source: track.source,
        id: track.id,
        musicId: track.musicId,
      );
  }
}
