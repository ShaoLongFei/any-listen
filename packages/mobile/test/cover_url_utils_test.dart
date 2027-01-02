import 'package:koda_mobile/core/utils/cover_url_utils.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('CoverUrlUtils', () {
    test('filters empty, placeholder, and known broken CDN URLs', () {
      const invalidUrls = <String?>[
        null,
        '',
        '   ',
        'no_pic',
        'nopic',
        'undefined',
        'null',
        'https://y.gtimg.cn/music/photo_new/T001R500x500M000.jpg',
        'https://y.gtimg.cn/music/photo_new/T002R500x500M0000.jpg',
        'https://y.gtimg.cn/music/photo_new/T002R300x300M000.jpg?max_age=2592000',
        'http://imge.kugou.com/stdmusic/400/',
        'https://img4.kuwo.cn/star/albumcover/500/',
        'https://cdn.example.com/covers/undefined/cover.jpg',
        'https://cdn.example.com/covers/null.jpg',
      ];

      for (final url in invalidUrls) {
        expect(
          CoverUrlUtils.isKnownInvalidUrl(url),
          isTrue,
          reason: 'Expected invalid: $url',
        );
        expect(
          CoverUrlUtils.normalizeUrl(url),
          isNull,
          reason: 'Expected null normalized URL: $url',
        );
      }
    });

    test('normalizes placeholders, upgrades scheme, and adds NetEase param', () {
      expect(
        CoverUrlUtils.normalizeUrl(
          'http://imge.kugou.com/stdmusic/{size}/20230101/test.jpg',
        ),
        'https://imge.kugou.com/stdmusic/400/20230101/test.jpg',
      );
      expect(
        CoverUrlUtils.normalizeUrl('//p1.music.126.net/a/b.jpg'),
        'https://p1.music.126.net/a/b.jpg?param=400y400',
      );
    });

    test('generates degraded CDN variants and preserves fallback priority order', () {
      final variants = CoverUrlUtils.buildUrlVariants(
        'http://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg',
      );
      expect(variants, <String>[
        'https://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg',
        'https://y.gtimg.cn/music/photo_new/T002R300x300M000001abc.jpg',
        'https://y.gtimg.cn/music/photo_new/T002R150x150M000001abc.jpg',
        'http://y.gtimg.cn/music/photo_new/T002R500x500M000001abc.jpg',
      ]);

      final candidates = CoverUrlUtils.collectCandidateUrls(
        'https://y.gtimg.cn/music/photo_new/T002R500x500M000.jpg',
        <String?>[
          'https://y.gtimg.cn/music/photo_new/T002R500x500M000001valid.jpg',
          'https://p1.music.126.net/abc/123.jpg',
        ],
      );
      expect(
        candidates.first,
        'https://y.gtimg.cn/music/photo_new/T002R500x500M000001valid.jpg',
      );
      expect(
        candidates[1],
        'https://p1.music.126.net/abc/123.jpg?param=400y400',
      );
      expect(
        candidates,
        contains('https://p1.music.126.net/abc/123.jpg'),
      );
      expect(
        candidates,
        contains('https://y.gtimg.cn/music/photo_new/T002R300x300M000001valid.jpg'),
      );
    });

    test('headersForUrl injects CDN anti-hotlink Referer', () {
      expect(
        CoverUrlUtils.headersForUrl('https://p1.music.126.net/a.jpg')['Referer'],
        'https://music.163.com/',
      );
      expect(
        CoverUrlUtils.headersForUrl('https://y.gtimg.cn/a.jpg')['Referer'],
        'https://y.qq.com/',
      );
      expect(
        CoverUrlUtils.headersForUrl('https://imge.kugou.com/a.jpg')['Referer'],
        'https://www.kugou.com/',
      );
    });
  });
}
