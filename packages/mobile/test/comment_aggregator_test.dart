import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/comments/comment_aggregator.dart';
import 'package:any_listen_mobile/core/models/music_models.dart';
import 'package:any_listen_mobile/features/player_sheet/hot_comments_view.dart';
import 'package:any_listen_mobile/theme/journal_theme.dart';

class _StubCommentAggregator extends CommentAggregator {
  _StubCommentAggregator(this._result)
      : super(catalog: CatalogEngine(bundleCode: ''));

  final AggregatedCommentsResult _result;

  @override
  AggregatedCommentsResult? peekCached(MusicTrack track) => null;

  @override
  Future<AggregatedCommentsResult> fetchAggregatedHotComments(
    MusicTrack track, {
    bool forceRefresh = false,
  }) async {
    return _result;
  }
}

void main() {
  test('mergePlatformHotComments caps per-platform at 20, deduplicates, sorts by likes desc, and slices Top 50', () {
    List<MusicCommentItem> makeList(String source, int count, int baseLikes) {
      return List.generate(
        count,
        (i) => MusicCommentItem(
          id: 'id_$i',
          source: source,
          text: '$source 评论第 $i 条',
          userName: '用户$i',
          likedCount: baseLikes - i * 10,
        ),
      );
    }

    // Platform wy has 25 items; index 20..24 must be excluded by per-platform Top 20 cap
    // even if someone gave them high likes, while index 0..19 are taken.
    final wyList = [
      ...makeList('wy', 20, 5000),
      const MusicCommentItem(
        id: 'wy_overflow',
        source: 'wy',
        text: '超出前20不该进入聚合',
        userName: '溢出用户',
        likedCount: 999999,
      ),
      // Duplicate comment present on both tx and wy; tx has higher likes -> tx wins
    ];
    final txList = [
      const MusicCommentItem(
        id: 'dup_tx',
        source: 'tx',
        text: '  wy 评论第 0 条  ',
        userName: 'QQ乐迷',
        likedCount: 8888,
      ),
      ...makeList('tx', 20, 4000),
    ];
    final kgList = makeList('kg', 20, 3000);
    final kwList = makeList('kw', 20, 2000);

    final merged = mergePlatformHotComments(
      [
        PlatformCommentBatch(source: 'wy', list: wyList),
        PlatformCommentBatch(source: 'tx', list: txList),
        PlatformCommentBatch(source: 'kg', list: kgList),
        PlatformCommentBatch(source: 'kw', list: kwList),
      ],
      primarySource: 'wy',
    );

    // Total must be capped at 50
    expect(merged.length, 50);

    // Overflow item beyond per-platform 20 must NOT be present
    expect(merged.any((c) => c.text.contains('超出前20')), isFalse);

    // Duplicate text kept the higher-liked tx copy and appeared only once
    final dupMatches = merged.where((c) => c.text == 'wy 评论第 0 条').toList();
    expect(dupMatches.length, 1);
    expect(dupMatches.first.source, 'tx');
    expect(dupMatches.first.likedCount, 8888);

    // Sorted strictly non-increasing by likedCount
    for (var i = 1; i < merged.length; i++) {
      expect(merged[i - 1].likedCount, greaterThanOrEqualTo(merged[i].likedCount));
    }
  });

  test('matchBestTrackCandidate filters live/instrumental mismatches and matches canonical song', () {
    const target = MusicTrack(
      id: 'wy_1',
      name: '天黑',
      singer: '阿杜',
      source: 'wy',
      musicId: '1',
      interval: '04:22',
      albumName: '天黑',
    );

    const candidates = [
      MusicTrack(
        id: 'tx_live',
        name: '天黑 (Live)',
        singer: '阿杜',
        source: 'tx',
        musicId: 'live',
        interval: '04:23',
      ),
      MusicTrack(
        id: 'tx_wrong_len',
        name: '天黑',
        singer: '阿杜',
        source: 'tx',
        musicId: 'short',
        interval: '02:10',
      ),
      MusicTrack(
        id: 'tx_exact',
        name: '天黑',
        singer: '阿杜',
        source: 'tx',
        musicId: 'exact',
        interval: '04:21',
        albumName: '天黑',
      ),
    ];

    final matched = matchBestTrackCandidate(target, candidates);
    expect(matched?.musicId, 'exact');
  });

  testWidgets('HotCommentsView renders aggregated Top 50 list with platform badges and likes', (tester) async {
    const track = MusicTrack(
      id: 'wy_186016',
      name: '晴天',
      singer: '周杰伦',
      source: 'wy',
      musicId: '186016',
    );
    final stub = _StubCommentAggregator(
      AggregatedCommentsResult(
        list: const [
          MusicCommentItem(
            id: 'wy:1',
            source: 'wy',
            text: '从前从前有个人爱你很久',
            userName: '叶惠美',
            likedCount: 125000,
            location: '浙江',
          ),
          MusicCommentItem(
            id: 'tx:2',
            source: 'tx',
            text: '刮风这天我试过握着你手',
            userName: '七里香',
            likedCount: 48200,
            location: '广东',
          ),
        ],
        platformCounts: const {'wy': 20, 'tx': 20},
        fetchedAtMs: DateTime.now().millisecondsSinceEpoch,
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: JournalTheme.light(),
        home: Scaffold(
          body: SizedBox(
            width: 390,
            height: 520,
            child: HotCommentsView(track: track, aggregator: stub),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('全平台热评 · Top 2'), findsOneWidget);
    expect(find.text('从前从前有个人爱你很久'), findsOneWidget);
    expect(find.text('刮风这天我试过握着你手'), findsOneWidget);
    expect(find.text('12.5万'), findsOneWidget);
    expect(find.text('4.8万'), findsOneWidget);
    expect(find.text('网易云'), findsOneWidget);
    expect(find.text('QQ 音乐'), findsOneWidget);
  });
}
