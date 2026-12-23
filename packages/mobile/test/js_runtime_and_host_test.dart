import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:any_listen_mobile/core/catalog/catalog_engine.dart';
import 'package:any_listen_mobile/core/js_runtime/host_crypto.dart';
import 'package:any_listen_mobile/core/js_runtime/host_iconv.dart';
import 'package:any_listen_mobile/core/js_runtime/host_zlib.dart';
import 'package:any_listen_mobile/core/sources/lx_source_sandbox.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('HostCrypto / HostZlib / HostIconv Node.js golden parity', () {
    test('hashes match Node crypto outputs byte-for-byte', () {
      expect(HostCrypto.md5('any-listen'), '4d3bbc925e3b69b0dee443de41f0dfb7');
      expect(
        HostCrypto.sha256('any-listen'),
        '27bd24b123a22bff2d3076f192fc7bbb6935802047aa6ae76b41ee668957d49d',
      );
      expect(HostCrypto.randomBytes(16).length, 16);
    });

    test('AES-128-CBC and AES-128-ECB match Node hostFuncs.ts golden vectors', () {
      const key = '0CoJUm6Qyw8W8jud';
      const iv = '0102030405060708';
      const plain = '{"id":"12345","name":"唱片月刊"}';

      final encCbc = HostCrypto.aesEncrypt('CBC_128_PKCS7Padding', plain, key, iv);
      expect(
        encCbc,
        'InR2lNOdcqIaxmwS1KnTpv1ZtoU2s3kdG9XHKTcDEoQJ/fz8n0y+ntUi1MyPKiWV',
      );
      final decCbc = HostCrypto.aesDecrypt(
        'CBC_128_PKCS7Padding',
        base64.decode(encCbc),
        key,
        iv,
        encoding: 'utf-8',
      );
      expect(decCbc, plain);

      final encEcb = HostCrypto.aesEncrypt('ECB_128_NoPadding', plain, key, '');
      expect(
        encEcb,
        'JxL+zW5p6YInRmhcSHrBEJeqfb2nWph8HMgK53/HBn/fis0VDGAZMAu1xUfMAOa9',
      );
      final decEcb = HostCrypto.aesDecrypt(
        'ECB_128_NoPadding',
        base64.decode(encEcb),
        key,
        '',
        encoding: 'utf-8',
      );
      expect(decEcb, plain);
    });

    test('RSA_NO_PADDING matches Node hostFuncs.ts golden vector', () {
      const pubPem = '''-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCnt1DCJIOe11OYe1b8Uog78FTT
dNS0xmZDmMpXcDCui/0c1H+Z/bdCgFFfz9CM7dSIUULNm8CUZB7q7mVV9CaOm8Vl
7UZBcvitJKA0AW8CWLPZycFX06gtr5uOYqFfLfKrBk2tPX2ez9xDKXI8yp+3K1oQ
g6FSztDErodewECvuwIDAQAB
-----END PUBLIC KEY-----''';
      const privPem = '''-----BEGIN PRIVATE KEY-----
MIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAwggJcAgEAAoGBAKe3UMIkg57XU5h7
VvxSiDvwVNN01LTGZkOYyldwMK6L/RzUf5n9t0KAUV/P0Izt1IhRQs2bwJRkHuru
ZVX0Jo6bxWXtRkFy+K0koDQBbwJYs9nJwVfTqC2vm45ioV8t8qsGTa09fZ7P3EMp
cjzKn7crWhCDoVLO0MSuh17AQK+7AgMBAAECgYEAgYwJp0yJFmKAweFTmWcusA29
l/BAdLpjN4eHk+6my8x54JELVykxKv7u3DEriBAVAI60KRlLsdN8Rj+KqtACDxlz
5eyqUzQAieirIy/CgonL14tngK3sDnF1YDJ30m8z/PdPHPltaCtqCMzWnyDWaAZa
OHjsHvd1PyhH6ecIQ6ECQQDURFpOIWsInTnTdqZLuLW6hH96+/8lrKkBNRzYJaFL
z7qHbdgFEXtOcWn9Xvz+YB7kXr1OYX7PVpVFTo0Jq0GzAkEAykUz9EN5XQSXIBAT
oItvE0uN7y0tmzJdmj5XsJ0dLIjEpOIOe/FYL6c/xq73oDQZy620Y642/2fIzhhp
lTyF2QJAH+3QL6RzNy5/PkHAre8w1seLbXJuZLpeCaJ1nkW6x26NvkVVkx2YEKqa
qNQa9iB7RRrDGwErVADQH0a7jFLIZQJAJ6AtEHJTiVSH4sEjhzUpuob3tF6Oa7QP
QFNsTG5LM9lLZN3gZomedB940Ayg+GKclxldmJWdsqV7YlzH+nOT6QJAVeC9Gy2p
M4zd1Vt1yvxWD21RlxOvsIDYCUEI0elPPPiSYQeumt979w4p78t2iSdSvtw8VpBr
DrBIX7R6oSsU1g==
-----END PRIVATE KEY-----''';

      final encrypted = HostCrypto.rsaEncrypt('RSA_NO_PADDING', 'hello-wy-rsa', pubPem);
      expect(
        encrypted,
        'FfAT/cYoIZXAHbE/GiYhYxnVfIep0STeG9Ap2fViAPwK2/UxBtRkenbNXvKQ8doyAlp6f0w+Ij585bRh8SzKrVE6lpA6D1Go2OYb5O557t0hAAQ4VhrvkfFZdkXjDk7Jch2hc09PhseNGmAAp9tO8nwYGR7iO1L2HbdG8odRF6Y=',
      );
      final decrypted = HostCrypto.rsaDecrypt(
        'RSA_NO_PADDING',
        base64.decode(encrypted),
        privPem,
        encoding: 'utf-8',
      );
      expect(decrypted.endsWith('hello-wy-rsa'), isTrue);
    });

    test('zlib deflate/inflate and gzip/gunzip round-trip', () {
      const sample = 'Any Listen B1 唱片月刊 歌词压缩测试 1234567890';
      final deflated = HostZlib.deflate(sample, encoding: 'base64') as String;
      expect(HostZlib.inflate(deflated, encoding: 'utf-8'), sample);

      final gzipped = HostZlib.gzip(sample, encoding: 'base64') as String;
      expect(HostZlib.gunzip(gzipped, encoding: 'utf-8'), sample);
    });

    test('iconv GBK encode/decode round-trip', () {
      const chinese = '唱片月刊测试歌曲';
      final gbkBytes = HostIconv.encode(chinese, 'gbk');
      expect(gbkBytes, isA<Uint8List>());
      expect(HostIconv.decode(gbkBytes, 'gbk'), chinese);
    });
  });

  group('QuickJS real bundled engine verification', () {
    test('CatalogEngine boots real providerBundle.js and registers all actions', () async {
      final bundleFile = File('assets/engine/providerBundle.js');
      expect(bundleFile.existsSync(), isTrue);

      final engine = CatalogEngine(bundleCode: bundleFile.readAsStringSync());
      addTearDown(engine.dispose);

      await engine.init();
      expect(engine.formatI18nForTest('count_ten_thousand', {'num': 12.3}), '12.3 万');
      expect(engine.formatI18nForTest('count_billion', {'num': 2.5}), '2.5 亿');
      final actions = engine.registeredActionNames();
      expect(
        actions,
        containsAll([
          'musicSearch',
          'musicPic',
          'musicLyric',
          'songlist',
          'songlistDetail',
          'topSongs',
          'topSongsDetail',
          'hotSearch',
          'tipSearch',
        ]),
      );
    });

    test('LxSourcePool verifies SHA-256 and boots real bundled LX source scripts', () async {
      final pool = LxSourcePool(
        loadAsset: (rel) async => File('assets/engine/$rel').readAsStringSync(),
      );
      addTearDown(pool.dispose);

      await pool.init(onlySourceIds: ['huibq', 'juhe', 'flower']);
      expect(pool.loadedSourceIds, isNotEmpty);
      expect(pool.capabilitiesBySource, isNotEmpty);
    });

    test('LxSourcePool rejects tampered script failing SHA-256', () async {
      final warnings = <String>[];
      final pool = LxSourcePool(
        loadAsset: (rel) async {
          if (rel == 'scripts/huibq.js') return '// tampered script';
          return File('assets/engine/$rel').readAsStringSync();
        },
        onLog: (level, msg) {
          if (level == 'warn') warnings.add(msg);
        },
      );
      addTearDown(pool.dispose);

      await pool.init(onlySourceIds: ['huibq']);
      expect(pool.loadedSourceIds, isEmpty);
      expect(warnings.any((w) => w.contains('SHA-256 mismatch')), isTrue);
    });
  });
}
