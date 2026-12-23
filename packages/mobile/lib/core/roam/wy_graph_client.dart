import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../catalog/catalog_engine.dart';
import '../js_runtime/host_crypto.dart';
import '../models/music_models.dart';
import 'roam_models.dart';

/// Direct NetEase music graph client ported from
/// `packages/shared/app/modules/roam/wyGraphClient.ts`.
class WyGraphClient {
  WyGraphClient({
    required this.catalog,
    Dio? dio,
  }) : _dio = dio ??
            Dio(
              BaseOptions(
                connectTimeout: const Duration(milliseconds: 6500),
                receiveTimeout: const Duration(milliseconds: 6500),
                validateStatus: (_) => true,
              ),
            );

  static const String _weapiPresetKey = '0CoJUm6Qyw8W8jud';
  static const String _weapiIv = '0102030405060708';
  static const String _weapiPublicKey = '''-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB
-----END PUBLIC KEY-----''';
  static const String _base62 =
      'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

  final CatalogEngine catalog;
  final Dio _dio;
  final Random _rng = Random.secure();

  // Lightweight in-memory TTL caches
  final Map<String, ({String wySongId, String? wyArtistId})> _wyMappingCache = {};
  final Map<String, List<({String id, String name, int trackCount})>> _simiPlaylistCache = {};
  final Map<String, ({String id, String name, List<String> trackIds, List<String> tags})>
      _playlistIdsCache = {};
  final Map<String, List<MusicTrack>> _simiSongsCache = {};
  final Map<String, List<MusicTrack>> _artistTopCache = {};

  String encryptWeapiPayload(Map<String, dynamic> payload) {
    final text = jsonEncode(payload);
    final secretBytes = Uint8List(16);
    for (var i = 0; i < 16; i++) {
      secretBytes[i] = _base62.codeUnitAt(_rng.nextInt(_base62.length));
    }
    final firstPass = HostCrypto.aesEncrypt(
      'CBC_128_PKCS7Padding',
      text,
      _weapiPresetKey,
      _weapiIv,
    );
    final params = HostCrypto.aesEncrypt(
      'CBC_128_PKCS7Padding',
      firstPass,
      secretBytes,
      _weapiIv,
    );
    final reversed = Uint8List.fromList(secretBytes.reversed.toList());
    final rsaB64 = HostCrypto.rsaEncrypt('RSA_NO_PADDING', reversed, _weapiPublicKey);
    final encSecKey = HostCrypto.encodeBytes(base64.decode(rsaB64), 'hex');

    return 'params=${Uri.encodeQueryComponent(params)}&encSecKey=${Uri.encodeQueryComponent(encSecKey)}';
  }

  Future<Map<String, dynamic>?> postWeapi(String path, Map<String, dynamic> payload) async {
    try {
      final resp = await _dio.post<String>(
        'https://music.163.com$path',
        data: encryptWeapiPayload(payload),
        options: Options(
          contentType: 'application/x-www-form-urlencoded',
          responseType: ResponseType.plain,
          headers: const {
            'User-Agent':
                'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            'Referer': 'https://music.163.com/',
          },
        ),
      );
      if (resp.statusCode != 200 || resp.data == null) return null;
      final decoded = jsonDecode(resp.data!);
      if (decoded is Map && decoded['code'] == 200) {
        return Map<String, dynamic>.from(decoded);
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  static MusicTrack? normalizeWySong(
    Map<String, dynamic> item, [
    Map<String, dynamic>? privilege,
  ]) {
    if (item['id'] == null || item['name'] == null) return null;
    final idStr = item['id'].toString();
    final rawArtists = (item['ar'] ?? item['artists']) as List? ?? const [];
    final artistNames = rawArtists
        .whereType<Map>()
        .map((a) => a['name']?.toString().trim() ?? '')
        .where((s) => s.isNotEmpty)
        .toList();
    final firstArtistId = rawArtists.isNotEmpty && rawArtists.first is Map
        ? (rawArtists.first as Map)['id']?.toString()
        : null;
    final album = (item['al'] ?? item['album']) is Map
        ? Map<String, dynamic>.from((item['al'] ?? item['album']) as Map)
        : <String, dynamic>{};

    String? pic = (album['picUrl'] ?? album['blurPicUrl'])?.toString();
    if (pic != null && pic.startsWith('http://')) {
      pic = 'https://${pic.substring(7)}';
    }

    final qualitys = <String, Map<String, dynamic>>{'128k': {}};
    final maxbr = (privilege?['maxbr'] as num?)?.toInt() ?? 320000;
    if (privilege?['maxBrLevel'] == 'hires') qualitys['flac24bit'] = {};
    if (maxbr >= 999000) qualitys['flac'] = {};
    if (maxbr >= 320000) qualitys['320k'] = {};

    return MusicTrack(
      id: 'wy_$idStr',
      name: item['name'].toString(),
      singer: artistNames.isNotEmpty ? artistNames.join('、') : '未知歌手',
      source: 'wy',
      musicId: idStr,
      interval: RoamNormalize.formatDurationMs((item['dt'] ?? item['duration']) as num?),
      albumName: album['name']?.toString() ?? '',
      albumId: album['id']?.toString() ?? '',
      picUrl: pic,
      qualitys: qualitys,
      extraMeta: {
        if (firstArtistId != null) 'wyArtistId': firstArtistId,
      },
    );
  }

  Future<({String wySongId, String? wyArtistId})?> resolveWySong(MusicTrack track) async {
    if (!track.isLocal && track.source == 'wy' && track.musicId.isNotEmpty) {
      final artistId = track.extraMeta['wyArtistId']?.toString();
      return (wySongId: track.musicId, wyArtistId: artistId);
    }

    final fp = RoamNormalize.trackFingerprint(track.name, track.singer);
    final cached = _wyMappingCache[fp];
    if (cached != null) return cached;

    final keyword = '${track.name} ${track.singer}'.trim();
    if (keyword.isEmpty) return null;
    try {
      final list = await catalog.searchMusic(source: 'wy', query: keyword, limit: 6);
      if (list.isEmpty) return null;
      final targetTitle = RoamNormalize.normalizeTitle(track.name);
      final targetArtist = RoamNormalize.primaryArtist(track.singer);
      final match = list.where(
            (i) =>
                RoamNormalize.normalizeTitle(i.name) == targetTitle &&
                RoamNormalize.primaryArtist(i.singer) == targetArtist,
          ).firstOrNull ??
          list.where((i) => RoamNormalize.normalizeTitle(i.name) == targetTitle).firstOrNull ??
          list.first;
      if (match.musicId.isEmpty) return null;
      final resolved = (
        wySongId: match.musicId,
        wyArtistId: match.extraMeta['wyArtistId']?.toString(),
      );
      _wyMappingCache[fp] = resolved;
      return resolved;
    } catch (_) {
      return null;
    }
  }

  Future<List<({String id, String name, int trackCount})>> getSimiPlaylists(String wySongId) async {
    final cached = _simiPlaylistCache[wySongId];
    if (cached != null) return cached;

    final body = await postWeapi('/weapi/discovery/simiPlaylist', {
      'songid': int.tryParse(wySongId) ?? wySongId,
      'limit': 5,
      'offset': 0,
    });
    final raw = body?['playlists'] as List? ?? const [];
    final list = raw
        .whereType<Map>()
        .where((p) => p['id'] != null)
        .map(
          (p) => (
            id: p['id'].toString(),
            name: p['name']?.toString() ?? '',
            trackCount: (p['trackCount'] as num?)?.toInt() ?? 0,
          ),
        )
        .toList();
    if (list.isNotEmpty) _simiPlaylistCache[wySongId] = list;
    return list;
  }

  Future<({String id, String name, List<String> trackIds, List<String> tags})?>
      getPlaylistTrackIds(String playlistId) async {
    final cached = _playlistIdsCache[playlistId];
    if (cached != null) return cached;

    final body = await postWeapi('/weapi/v3/playlist/detail', {
      'id': int.tryParse(playlistId) ?? playlistId,
      'n': 1000,
      's': 0,
    });
    final pl = body?['playlist'];
    if (pl is! Map) return null;
    final rawIds = (pl['trackIds'] ?? pl['tracks']) as List? ?? const [];
    final trackIds = rawIds
        .whereType<Map>()
        .map((t) => t['id']?.toString() ?? '')
        .where((s) => s.isNotEmpty)
        .take(300)
        .toList();
    final tags = (pl['tags'] as List? ?? const [])
        .map((t) => t.toString())
        .where((s) => s.isNotEmpty)
        .toList();
    final result = (
      id: playlistId,
      name: pl['name']?.toString() ?? '',
      trackIds: trackIds,
      tags: tags,
    );
    if (trackIds.isNotEmpty) _playlistIdsCache[playlistId] = result;
    return result;
  }

  Future<List<MusicTrack>> getSongsDetailBatch(List<String> wySongIds) async {
    final numericIds = wySongIds
        .map(int.tryParse)
        .whereType<int>()
        .where((n) => n > 0)
        .toSet()
        .take(36)
        .toList();
    if (numericIds.isEmpty) return const [];

    final body = await postWeapi('/weapi/v3/song/detail', {
      'c': '[${numericIds.map((id) => '{"id":$id}').join(',')}]',
      'ids': '[${numericIds.join(',')}]',
    });
    final songs = body?['songs'] as List? ?? const [];
    final privileges = body?['privileges'] as List? ?? const [];
    final privMap = <String, Map<String, dynamic>>{};
    for (final p in privileges.whereType<Map>()) {
      if (p['id'] != null) privMap[p['id'].toString()] = Map<String, dynamic>.from(p);
    }

    final result = <MusicTrack>[];
    for (final s in songs.whereType<Map>()) {
      final map = Map<String, dynamic>.from(s);
      final track = normalizeWySong(map, privMap[map['id']?.toString()]);
      if (track != null) result.add(track);
    }
    return result;
  }

  Future<List<MusicTrack>> getSimiSongs(String wySongId) async {
    final cached = _simiSongsCache[wySongId];
    if (cached != null) return cached;

    final body = await postWeapi('/weapi/v1/discovery/simiSong', {
      'songid': int.tryParse(wySongId) ?? wySongId,
      'limit': 10,
      'offset': 0,
    });
    final raw = body?['songs'] as List? ?? const [];
    final list = raw
        .whereType<Map>()
        .map((m) => normalizeWySong(Map<String, dynamic>.from(m)))
        .whereType<MusicTrack>()
        .toList();
    if (list.isNotEmpty) _simiSongsCache[wySongId] = list;
    return list;
  }

  Future<List<MusicTrack>> getArtistTopSongs(String wyArtistId) async {
    final cached = _artistTopCache[wyArtistId];
    if (cached != null) return cached;

    final body = await postWeapi('/weapi/v1/artist/${Uri.encodeComponent(wyArtistId)}', {});
    final raw = body?['hotSongs'] as List? ?? const [];
    final list = raw
        .whereType<Map>()
        .map((m) {
          final map = Map<String, dynamic>.from(m);
          final priv = map['privilege'] is Map
              ? Map<String, dynamic>.from(map['privilege'] as Map)
              : null;
          return normalizeWySong(map, priv);
        })
        .whereType<MusicTrack>()
        .toList();
    if (list.isNotEmpty) _artistTopCache[wyArtistId] = list;
    return list;
  }

  Future<({List<MusicTrack> tracks, String? playlistId})> getTagDiscoveryTracks(String tag) async {
    for (final source in const ['wy', 'tx', 'kg']) {
      try {
        final playlists = await catalog.getSonglists(
          source: source,
          sortId: CatalogEngine.defaultSortIdSync(source),
          tagId: tag,
          page: 1,
          limit: 12,
        );
        if (playlists.isEmpty) continue;
        final picked = playlists[_rng.nextInt(min(playlists.length, 6))];
        final (_, tracks) = await catalog.getSonglistDetail(source: source, id: picked.id);
        if (tracks.isNotEmpty) {
          return (tracks: tracks.take(40).toList(), playlistId: '$source:${picked.id}');
        }
      } catch (_) {}
    }
    return (tracks: const <MusicTrack>[], playlistId: null);
  }
}
