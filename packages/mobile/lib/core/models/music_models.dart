import 'dart:convert';

enum MusicPlatform {
  wy('wy', '网易云'),
  tx('tx', 'QQ 音乐'),
  kg('kg', '酷狗'),
  kw('kw', '酷我'),
  mg('mg', '咪咕');

  const MusicPlatform(this.id, this.label);
  final String id;
  final String label;

  static MusicPlatform fromId(String id) {
    return MusicPlatform.values.firstWhere(
      (p) => p.id == id,
      orElse: () => MusicPlatform.wy,
    );
  }
}

const List<String> kQualityOrder = [
  '128k',
  '192k',
  '320k',
  'wav',
  'flac',
  'flac24bit',
  'dolby',
  'master',
];

const Map<String, String> kQualityLabels = {
  '128k': '标准 128k',
  '192k': '较高 192k',
  '320k': '极高 320k',
  'flac': '无损 FLAC',
  'flac24bit': 'Hi-Res 24bit',
  'wav': '母带 WAV',
  'dolby': '杜比全景声',
  'master': '臻品母带',
};

class MusicTrack {
  const MusicTrack({
    required this.id,
    required this.name,
    required this.singer,
    required this.source,
    required this.musicId,
    this.interval,
    this.albumName = '',
    this.albumId = '',
    this.picUrl,
    this.qualitys = const {},
    this.extraMeta = const {},
  });

  final String id;
  final String name;
  final String singer;
  final String source;
  final String musicId;
  final String? interval;
  final String albumName;
  final String albumId;
  final String? picUrl;
  final Map<String, Map<String, dynamic>> qualitys;
  final Map<String, dynamic> extraMeta;

  Map<String, dynamic> toMetaMap() {
    return {
      ...extraMeta,
      'source': source,
      'musicId': musicId,
      'albumName': albumName,
      'albumId': albumId,
      if (picUrl != null) 'picUrl': picUrl,
      'qualitys': qualitys,
    };
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'name': name,
      'singer': singer,
      'interval': interval,
      'meta': toMetaMap(),
    };
  }

  /// Converts to LX Music info format expected by LX source scripts (`toLXMusicInfo`).
  Map<String, dynamic> toLxMusicInfo() {
    final types = <String, dynamic>{};
    for (final entry in qualitys.entries) {
      final copy = Map<String, dynamic>.from(entry.value);
      final sizeStr = copy.remove('sizeStr');
      if (sizeStr != null) {
        copy['size'] = sizeStr;
      }
      types[entry.key] = copy;
    }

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

    switch (source) {
      case 'kg':
        map['hash'] = extraMeta['hash'];
        break;
      case 'tx':
        map['strMediaMid'] = extraMeta['strMediaMid'];
        map['albumMid'] = extraMeta['albumMid'];
        map['songId'] = extraMeta['songId'];
        break;
      case 'mg':
        map['copyrightId'] = extraMeta['copyrightId'];
        map['lrcUrl'] = extraMeta['lrcUrl'];
        map['mrcUrl'] = extraMeta['mrcUrl'];
        map['trcUrl'] = extraMeta['trcUrl'];
        break;
    }
    return map;
  }

  MusicTrack copyWith({
    String? picUrl,
    Map<String, Map<String, dynamic>>? qualitys,
  }) {
    return MusicTrack(
      id: id,
      name: name,
      singer: singer,
      source: source,
      musicId: musicId,
      interval: interval,
      albumName: albumName,
      albumId: albumId,
      picUrl: picUrl ?? this.picUrl,
      qualitys: qualitys ?? this.qualitys,
      extraMeta: extraMeta,
    );
  }

  static MusicTrack fromCatalogJson(Map<String, dynamic> json, String fallbackSource) {
    final rawMeta = (json['meta'] is Map)
        ? Map<String, dynamic>.from(json['meta'] as Map)
        : <String, dynamic>{};
    final source = (rawMeta['source']?.toString().isNotEmpty == true)
        ? rawMeta['source'].toString()
        : fallbackSource;
    final rawQualitys = rawMeta['qualitys'];
    final qualitys = <String, Map<String, dynamic>>{};
    if (rawQualitys is Map) {
      for (final entry in rawQualitys.entries) {
        final key = entry.key.toString();
        if (kQualityOrder.contains(key)) {
          qualitys[key] = entry.value is Map
              ? Map<String, dynamic>.from(entry.value as Map)
              : <String, dynamic>{};
        }
      }
    }

    final extra = Map<String, dynamic>.from(rawMeta)
      ..remove('source')
      ..remove('musicId')
      ..remove('albumName')
      ..remove('albumId')
      ..remove('picUrl')
      ..remove('qualitys');

    final intervalRaw = json['interval']?.toString();
    final interval = (intervalRaw != null && intervalRaw.contains(':')) ? intervalRaw : null;

    return MusicTrack(
      id: json['id']?.toString() ?? '${source}_${rawMeta['musicId'] ?? ''}',
      name: json['name']?.toString() ?? '',
      singer: json['singer']?.toString() ?? '',
      source: source,
      musicId: rawMeta['musicId']?.toString() ?? json['id']?.toString() ?? '',
      interval: interval,
      albumName: rawMeta['albumName']?.toString() ?? '',
      albumId: rawMeta['albumId']?.toString() ?? '',
      picUrl: rawMeta['picUrl']?.toString(),
      qualitys: qualitys,
      extraMeta: extra,
    );
  }

  static MusicTrack fromDbRow(Map<String, Object?> row) {
    final metaStr = row['meta']?.toString() ?? '{}';
    final meta = jsonDecode(metaStr) as Map<String, dynamic>;
    return fromCatalogJson({
      'id': row['id'],
      'name': row['name'],
      'singer': row['singer'],
      'interval': row['interval'],
      'meta': meta,
    }, meta['source']?.toString() ?? 'wy');
  }
}

class UserPlaylist {
  const UserPlaylist({
    required this.id,
    required this.name,
    required this.type,
    required this.position,
    this.trackCount = 0,
  });

  final String id;
  final String name;
  final String type;
  final int position;
  final int trackCount;

  bool get isBuiltIn => id == 'default' || id == 'love' || id == 'last_played';
}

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

  Map<String, dynamic> toJson() => {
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
}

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

  Map<String, dynamic> toJson() => {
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
}

class LyricLine {
  const LyricLine({
    required this.time,
    required this.text,
    this.translation,
    this.romanization,
  });

  final Duration time;
  final String text;
  final String? translation;
  final String? romanization;
}

class LyricData {
  const LyricData({
    required this.lyric,
    this.tlyric,
    this.rlyric,
    this.lines = const [],
  });

  final String lyric;
  final String? tlyric;
  final String? rlyric;
  final List<LyricLine> lines;

  static List<LyricLine> parseLrc(String raw, [String? tRaw, String? rRaw]) {
    final timeExp = RegExp(r'\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]');
    final offsetMatch = RegExp(r'\[offset:\s*([+-]?\d+)\s*\]', caseSensitive: false).firstMatch(raw);
    final offsetMs = offsetMatch != null ? (int.tryParse(offsetMatch.group(1)!) ?? 0) : 0;

    List<({int ms, String text})> parseAux(String? aux) {
      if (aux == null || aux.trim().isEmpty) return const [];
      final list = <({int ms, String text})>[];
      for (final line in aux.split(RegExp(r'\r?\n'))) {
        final matches = timeExp.allMatches(line).toList();
        if (matches.isEmpty) continue;
        final text = line.replaceAll(timeExp, '').trim();
        if (text.isEmpty) continue;
        for (final m in matches) {
          final ms = (_matchToMs(m) + offsetMs).clamp(0, 86400000);
          list.add((ms: ms, text: text));
        }
      }
      list.sort((a, b) => a.ms.compareTo(b.ms));
      return list;
    }

    String? findNearest(List<({int ms, String text})> entries, int targetMs, {int toleranceMs = 300}) {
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

    final translations = parseAux(tRaw);
    final romanizations = parseAux(rRaw);

    final result = <LyricLine>[];
    for (final line in raw.split(RegExp(r'\r?\n'))) {
      final matches = timeExp.allMatches(line).toList();
      if (matches.isEmpty) continue;
      final text = line.replaceAll(timeExp, '').trim();
      if (text.isEmpty) continue;
      for (final m in matches) {
        final ms = (_matchToMs(m) + offsetMs).clamp(0, 86400000);
        result.add(
          LyricLine(
            time: Duration(milliseconds: ms),
            text: text,
            translation: findNearest(translations, ms),
            romanization: findNearest(romanizations, ms),
          ),
        );
      }
    }
    result.sort((a, b) => a.time.compareTo(b.time));
    return result;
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
}

enum PlaybackLoopMode { listLoop, singleLoop, shuffle }

class PlaybackResolveStatus {
  const PlaybackResolveStatus({
    this.stage = 'idle',
    this.sourceName,
    this.quality,
    this.fromCache = false,
    this.error,
  });

  /// idle | resolving | buffering | ready | error
  final String stage;
  final String? sourceName;
  final String? quality;
  final bool fromCache;
  final String? error;
}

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
    this.images = const [],
    this.replies = const [],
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

    int? parseInt(dynamic raw) {
      if (raw is int) return raw;
      if (raw is num) return raw.toInt();
      if (raw is String) return int.tryParse(raw.trim());
      return null;
    }

    final rawTime = parseInt(json['time']);
    final timeMs = (rawTime != null && rawTime > 0)
        ? (rawTime < 100000000000 ? rawTime * 1000 : rawTime)
        : null;
    final liked = (parseInt(json['likedCount']) ?? 0);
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
    final locationRaw = json['location']?.toString().trim();
    final userNameRaw = json['userName']?.toString().trim();

    return MusicCommentItem(
      id: json['id']?.toString().trim() ?? '',
      source: source,
      text: text,
      userName: (userNameRaw != null && userNameRaw.isNotEmpty) ? userNameRaw : '匿名乐迷',
      avatar: (avatarRaw != null && avatarRaw.startsWith('http')) ? avatarRaw : null,
      userId: json['userId']?.toString(),
      timeMs: timeMs,
      location: (locationRaw != null && locationRaw.isNotEmpty) ? locationRaw : null,
      likedCount: safeLiked,
      images: images,
      replies: replies,
    );
  }
}

class AggregatedCommentsResult {
  const AggregatedCommentsResult({
    required this.list,
    required this.platformCounts,
    required this.fetchedAtMs,
  });

  final List<MusicCommentItem> list;
  /// Map of platform id (`wy`, `tx`, `kg`, `kw`, `mg`) -> count of raw hot comments fetched (up to 20).
  final Map<String, int> platformCounts;
  final int fetchedAtMs;
}
