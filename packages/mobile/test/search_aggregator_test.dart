import 'package:flutter_test/flutter_test.dart';

import 'package:koda_mobile/core/catalog/search_aggregator.dart';
import 'package:koda_mobile/core/contracts/track_normalizer.dart';
import 'package:koda_mobile/core/models/music_models.dart';

MusicTrack _makeTrack({
  required String id,
  required String name,
  required String singer,
  required String source,
  String? interval = '04:29',
  String albumName = '叶惠美',
  String? picUrl = 'https://example.com/cover.jpg',
  Map<String, Map<String, dynamic>> qualities = const {
    '320k': {'sizeStr': '10.2MB'},
  },
  Map<String, dynamic> extraMeta = const {},
}) {
  final parsedQualities = <AudioQuality, TrackQualityMeta>{
    for (final e in qualities.entries)
      if (AudioQuality.fromWire(e.key) != null)
        AudioQuality.fromWire(e.key)!: TrackQualityMeta.fromJson(e.value),
  };
  final isPreview = extraMeta['isPreview'] == true ||
      extraMeta['preview'] == true ||
      extraMeta['isTrial'] == true ||
      extraMeta['trial'] == true ||
      extraMeta['pay'] == 'preview';
  final year = extraMeta['year'] is num ? (extraMeta['year'] as num).toInt() : null;
  return MusicTrack(
    id: id,
    name: name,
    singer: singer,
    source: source,
    musicId: id,
    interval: interval,
    albumName: albumName,
    picUrl: picUrl,
    qualities: parsedQualities,
    platformExtra: extraMeta.isNotEmpty
        ? UnknownTrackExtra(platform: source, nativeId: id, raw: extraMeta)
        : null,
    isPreview: isPreview,
    year: year,
  );
}

void main() {
  test('normalization handles fullwidth, punctuation, featured artists, and version tags identically to TS', () {
    expect(TrackNormalizer.normalizeText('  Jay Chou — 晴天！ '), 'jaychou晴天');
    expect(TrackNormalizer.normalizeText('Ｊａｙ　Ｃｈｏｕ'), 'jaychou');
    expect(TrackNormalizer.primaryArtist('周杰伦 / 梁心颐'), '周杰伦');
    expect(TrackNormalizer.primaryArtist('周杰伦 feat. 费玉清'), '周杰伦');
    expect(TrackNormalizer.normalizeTitle('晴天 (完整版)'), '晴天');
    expect(TrackNormalizer.normalizeTitle('晴天 (电影《不能说的秘密》插曲)'), '晴天');
    expect(TrackNormalizer.normalizeTitle('晴天 (Live)'), '晴天');
    expect(TrackNormalizer.normalizeTitle('晴天 - Live版'), '晴天');
    expect(TrackNormalizer.normalizeTitle('Stay Alive'), 'stayalive');

    expect(TrackNormalizer.extractVersionTags('Stay Alive'), isEmpty);
    expect(TrackNormalizer.extractVersionTags('晴天 (Live)'), ['live']);
    expect(TrackNormalizer.extractVersionTags('晴天 - 现场版'), ['live']);
    expect(TrackNormalizer.extractVersionTags('晴天 (Acoustic)'), ['acoustic']);
    expect(TrackNormalizer.extractVersionTags('晴天 (不插电版)'), ['acoustic']);
    expect(TrackNormalizer.extractVersionTags('晴天 (电影原声带)'), isEmpty);
    expect(TrackNormalizer.extractVersionTags('晴天 (DJ阿远版)'), ['dj']);
    expect(TrackNormalizer.extractVersionTags('晴天 (Club Remix)'), ['remix']);
    expect(TrackNormalizer.extractVersionTags('晴天 (伴奏)'), ['instrumental']);
    expect(TrackNormalizer.extractVersionTags('晴天 (Instrumental)'), ['instrumental']);
  });

  test('duration parsing and ±5s compatibility window work deterministically', () {
    expect(TrackNormalizer.parseDurationSec('04:29'), 269);
    expect(TrackNormalizer.parseDurationSec('1:02:03'), 3723);
    expect(TrackNormalizer.parseDurationSec('invalid'), isNull);
    expect(TrackNormalizer.parseDurationSec(null), isNull);

    expect(TrackNormalizer.isDurationCompatible(269, 274), isTrue);
    expect(TrackNormalizer.isDurationCompatible(269, 275), isFalse);
    expect(TrackNormalizer.isDurationCompatible(269, null), isTrue);
    expect(TrackNormalizer.isDurationCompatible(null, 269), isTrue);
    expect(TrackNormalizer.isDurationCompatible(null, null), isTrue);
  });

  test('merges same song across platforms within ±5s and picks best lossless non-preview canonical', () {
    final wyTrack = _makeTrack(
      id: 'wy_1',
      name: '晴天',
      singer: '周杰伦',
      source: 'wy',
      interval: '04:29',
      qualities: const {
        '320k': {'sizeStr': '10MB'},
        '128k': {'sizeStr': '4MB'},
      },
    );
    final txTrack = _makeTrack(
      id: 'tx_1',
      name: '晴天 (完整版)',
      singer: '周杰伦',
      source: 'tx',
      interval: '04:31',
      qualities: const {
        'flac24bit': {'sizeStr': '68MB'},
        'flac': {'sizeStr': '32MB'},
        '320k': {'sizeStr': '10MB'},
      },
    );
    final kgTrack = _makeTrack(
      id: 'kg_1',
      name: '晴天',
      singer: '周杰伦',
      source: 'kg',
      interval: null,
      qualities: const {
        'flac': {'sizeStr': '30MB'},
      },
    );

    final groups = aggregateSearchResults([
      PlatformSearchBatch(source: 'wy', list: [wyTrack]),
      PlatformSearchBatch(source: 'tx', list: [txTrack]),
      PlatformSearchBatch(source: 'kg', list: [kgTrack]),
    ]);

    expect(groups.length, 1);
    final group = groups.first;
    expect(group.canonical.id, 'tx:1');
    expect(group.bestQuality, 'flac24bit');
    expect(group.platforms, ['tx', 'kg', 'wy']);
    expect(group.variants.map((v) => v.id).toList(), ['tx:1', 'kg:1', 'wy:1']);
    expect(formatQualityBadge(group.bestQuality), 'Hi-Res');
    expect(getPlatformShortLabel('tx'), 'QQ');
    expect(getPlatformShortLabel('wy'), '网易');
  });

  test('does NOT wrongly merge Live, Acoustic, DJ, Remix, Instrumental, or out-of-window durations', () {
    final studio = _makeTrack(id: 'wy_s', name: '晴天', singer: '周杰伦', source: 'wy', interval: '04:29');
    final liveWy = _makeTrack(id: 'wy_l', name: '晴天 (Live)', singer: '周杰伦', source: 'wy', interval: '04:30');
    final liveTx = _makeTrack(id: 'tx_l', name: '晴天 - 现场版', singer: '周杰伦', source: 'tx', interval: '04:32');
    final acoustic = _makeTrack(id: 'tx_a', name: '晴天 (Acoustic)', singer: '周杰伦', source: 'tx', interval: '04:29');
    final dj = _makeTrack(id: 'kg_d', name: '晴天 (DJ版)', singer: '周杰伦', source: 'kg', interval: '04:29');
    final remix = _makeTrack(id: 'kw_r', name: '晴天 (Remix)', singer: '周杰伦', source: 'kw', interval: '04:29');
    final inst = _makeTrack(id: 'mg_i', name: '晴天 (伴奏)', singer: '周杰伦', source: 'mg', interval: '04:29');
    final longer = _makeTrack(id: 'tx_long', name: '晴天', singer: '周杰伦', source: 'tx', interval: '04:40');

    final groups = aggregateSearchResults([
      PlatformSearchBatch(source: 'wy', list: [studio, liveWy]),
      PlatformSearchBatch(source: 'tx', list: [liveTx, acoustic, longer]),
      PlatformSearchBatch(source: 'kg', list: [dj]),
      PlatformSearchBatch(source: 'kw', list: [remix]),
      PlatformSearchBatch(source: 'mg', list: [inst]),
    ]);

    expect(groups.length, 7);

    final liveGroup = groups.firstWhere((g) => g.versionTags.contains('live'));
    expect(liveGroup.variants.length, 2);
    expect(liveGroup.platforms, ['wy', 'tx']);

    final studioGroups = groups.where((g) => g.versionTags.isEmpty).toList();
    expect(studioGroups.length, 2);
  });

  test('prefers non-preview and more complete metadata when selecting canonical variant', () {
    final previewFlac = _makeTrack(
      id: 'wy_prev',
      name: '七里香',
      singer: '周杰伦',
      source: 'wy',
      interval: '04:59',
      qualities: const {
        'flac24bit': {'sizeStr': '70MB'},
      },
      extraMeta: const {'isPreview': true},
    );
    final fullSparse = _makeTrack(
      id: 'kg_sparse',
      name: '七里香',
      singer: '周杰伦',
      source: 'kg',
      interval: '04:59',
      albumName: '',
      picUrl: null,
      qualities: const {
        '320k': {'sizeStr': '11MB'},
      },
    );
    final fullRich = _makeTrack(
      id: 'tx_rich',
      name: '七里香',
      singer: '周杰伦',
      source: 'tx',
      interval: '04:59',
      albumName: '七里香',
      picUrl: 'https://example.com/qlx.jpg',
      qualities: const {
        '320k': {'sizeStr': '11MB'},
        '128k': {'sizeStr': '4.5MB'},
      },
      extraMeta: const {'year': 2004},
    );

    expect(isLikelyPreviewTrack(previewFlac), isTrue);
    expect(isLikelyPreviewTrack(fullRich), isFalse);

    final groups = aggregateSearchResults([
      PlatformSearchBatch(source: 'wy', list: [previewFlac]),
      PlatformSearchBatch(source: 'kg', list: [fullSparse]),
      PlatformSearchBatch(source: 'tx', list: [fullRich]),
    ]);

    expect(groups.length, 1);
    expect(groups.first.canonical.id, 'tx:rich');
    expect(groups.first.bestQuality, 'flac24bit');
    expect(groups.first.variants.map((v) => v.id).toList(), ['tx:rich', 'kg:sparse', 'wy:prev']);
  });

  test('preserves relevance ranking order with multi-platform consensus boost', () {
    final onlyOneTop = _makeTrack(id: 'kw_only', name: '冷门单曲', singer: '歌手A', source: 'kw', interval: '03:30');
    final consensusWy = _makeTrack(id: 'wy_hit', name: '稻香', singer: '周杰伦', source: 'wy', interval: '03:43');
    final consensusTx = _makeTrack(id: 'tx_hit', name: '稻香', singer: '周杰伦', source: 'tx', interval: '03:43');
    final consensusKg = _makeTrack(id: 'kg_hit', name: '稻香', singer: '周杰伦', source: 'kg', interval: '03:44');
    final rank1Wy = _makeTrack(id: 'wy_r1', name: '夜曲', singer: '周杰伦', source: 'wy', interval: '03:46');
    final rank1Tx = _makeTrack(id: 'tx_r1', name: '夜曲', singer: '周杰伦', source: 'tx', interval: '03:46');
    final tailWy = _makeTrack(id: 'wy_tail', name: '尾曲', singer: '歌手B', source: 'wy', interval: '04:00');

    final groups = aggregateSearchResults([
      PlatformSearchBatch(source: 'kw', list: [onlyOneTop]),
      PlatformSearchBatch(source: 'wy', list: [rank1Wy, consensusWy, tailWy]),
      PlatformSearchBatch(source: 'tx', list: [rank1Tx, consensusTx]),
      PlatformSearchBatch(source: 'kg', list: [consensusKg]),
    ]);

    expect(groups.map((g) => g.canonical.name).toList(), ['稻香', '夜曲', '冷门单曲', '尾曲']);
  });

  test('prevents non-transitive duration chaining and deduplicates duplicate track IDs', () {
    final t1 = _makeTrack(id: 'wy_1', name: '晴天', singer: '周杰伦', source: 'wy', interval: '03:20');
    final t1Dup = _makeTrack(id: 'wy_1', name: '晴天', singer: '周杰伦', source: 'wy', interval: '03:20');
    final t2 = _makeTrack(id: 'tx_2', name: '晴天', singer: '周杰伦', source: 'tx', interval: '03:24');
    final t3 = _makeTrack(id: 'kg_3', name: '晴天', singer: '周杰伦', source: 'kg', interval: '03:28');

    final groups = aggregateTrackList([t1, t1Dup, t2, t3]);
    expect(groups.length, 2);
    expect(groups[0].variants.map((v) => v.id).toList(), ['wy:1', 'tx:2']);
    expect(groups[1].variants.map((v) => v.id).toList(), ['kg:3']);
  });

  test('quality ordering and file-meta fallback match TS implementation', () {
    expect(getQualityRank('master'), greaterThan(getQualityRank('dolby')));
    expect(getQualityRank('dolby'), greaterThan(getQualityRank('flac24bit')));
    expect(getQualityRank('flac24bit'), greaterThan(getQualityRank('flac')));
    expect(getQualityRank('flac'), greaterThan(getQualityRank('wav')));
    expect(getQualityRank('wav'), greaterThan(getQualityRank('320k')));
    expect(getQualityRank('320k'), greaterThan(getQualityRank('192k')));
    expect(getQualityRank('192k'), greaterThan(getQualityRank('128k')));

    final fallback = _makeTrack(
      id: 'e2e_1',
      name: 'E2E Horizon Signal',
      singer: 'E2E Artist',
      source: 'e2e',
      qualities: const {},
      extraMeta: const {'ext': 'flac', 'bitrateLabel': '24bit'},
    );
    expect(getTrackBestQuality(fallback), 'flac24bit');
  });
}
