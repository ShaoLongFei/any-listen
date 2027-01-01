import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:koda_mobile/core/comments/comment_aggregator.dart';
import 'package:koda_mobile/core/contracts/generated_constants.dart';
import 'package:koda_mobile/core/contracts/track_normalizer.dart';
import 'package:koda_mobile/core/download/download_models.dart';
import 'package:koda_mobile/core/models/music_models.dart';
import 'package:koda_mobile/core/roam/roam_engine.dart';
import 'package:koda_mobile/core/roam/roam_models.dart';
import 'package:koda_mobile/core/sources/source_racer.dart';
import 'package:koda_mobile/core/sources/source_scorer.dart';
import 'package:flutter_test/flutter_test.dart';

Directory _findRepoRoot() {
  var dir = Directory.current.absolute;
  while (true) {
    final marker = File(
      '${dir.path}${Platform.pathSeparator}pnpm-workspace.yaml',
    );
    if (marker.existsSync()) {
      return dir;
    }
    final parent = dir.parent;
    if (parent.path == dir.path) {
      throw StateError(
        'Could not locate repository root (pnpm-workspace.yaml) '
        'walking upward from ${Directory.current.path}',
      );
    }
    dir = parent;
  }
}

Map<String, dynamic> _loadContractJson(String relativePath) {
  final root = _findRepoRoot();
  final file = File(
    '${root.path}${Platform.pathSeparator}${relativePath.replaceAll('/', Platform.pathSeparator)}',
  );
  return jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
}

const Map<RoamRouteKind, String> _kRoamRouteKeys = <RoamRouteKind, String>{
  RoamRouteKind.cooccur: 'cooccur',
  RoamRouteKind.simiSong: 'simi_song',
  RoamRouteKind.familiar: 'familiar',
  RoamRouteKind.artistDeep: 'artist_deep',
  RoamRouteKind.tagExplore: 'tag_explore',
  RoamRouteKind.coldStart: 'cold_start',
};

void main() {
  group('Contract repo root discovery', () {
    test('_findRepoRoot locates packages/shared/contracts/constants.json', () {
      final root = _findRepoRoot();
      final constantsFile = File(
        '${root.path}${Platform.pathSeparator}packages${Platform.pathSeparator}'
        'shared${Platform.pathSeparator}contracts${Platform.pathSeparator}constants.json',
      );
      expect(constantsFile.existsSync(), isTrue);
    });
  });

  group('constants.json parity', () {
    test('every ContractConstants field matches constants.json', () {
      final constants = _loadContractJson(
        'packages/shared/contracts/constants.json',
      );
      expect(constants['schemaVersion'], 1);

      final audio = constants['audioValidation'] as Map<String, dynamic>;
      expect(
        ContractConstants.minTrackDurationSec,
        audio['minTrackDurationSec'],
      );
      expect(
        ContractConstants.defaultMinBytesPerSec,
        audio['defaultMinBytesPerSec'],
      );
      expect(
        ContractConstants.platformMinBytesPerSec,
        (audio['platformMinBytesPerSec'] as Map<String, dynamic>).map(
          (k, v) => MapEntry(k, (v as num).toInt()),
        ),
      );
      expect(
        ContractConstants.allowedExactMimes,
        List<String>.from(audio['allowedExactMimes'] as List<dynamic>),
      );
      expect(
        ContractConstants.fallbackTailMoovBytes,
        audio['fallbackTailMoovBytes'],
      );
      expect(ContractConstants.maxTailMoovBytes, audio['maxTailMoovBytes']);

      final scoring = constants['sourceScoring'] as Map<String, dynamic>;
      expect(ContractConstants.sourceHalfLifeMs, scoring['halfLifeMs']);
      expect(
        ContractConstants.sourceRecentHalfLifeMs,
        scoring['recentHalfLifeMs'],
      );
      expect(
        ContractConstants.sourceExplorationWeight,
        (scoring['explorationWeight'] as num).toDouble(),
      );
      expect(
        ContractConstants.sourceExplorationSampleLimit,
        scoring['explorationSampleLimit'],
      );
      expect(ContractConstants.sourceBaseCooldownMs, scoring['baseCooldownMs']);
      expect(ContractConstants.sourceMaxCooldownMs, scoring['maxCooldownMs']);
      expect(
        ContractConstants.sourceLatencyTargetMs,
        scoring['latencyTargetMs'],
      );
      expect(
        ContractConstants.sourceLatencyPercentile,
        (scoring['latencyPercentile'] as num).toDouble(),
      );
      expect(
        ContractConstants.sourceBackoffMultipliers,
        (scoring['backoffMultipliers'] as List<dynamic>)
            .map((e) => (e as num).toInt())
            .toList(),
      );
      expect(
        ContractConstants.sourceConsecutiveFailureDecay,
        (scoring['consecutiveFailureDecay'] as num).toDouble(),
      );
      expect(
        ContractConstants.sourceConsecutiveFailureCap,
        scoring['consecutiveFailureCap'],
      );
      expect(
        ContractConstants.sourceFastBlendMinAttempts,
        (scoring['fastBlendMinAttempts'] as num).toDouble(),
      );
      expect(
        ContractConstants.sourceFastBlendMaxWeight,
        (scoring['fastBlendMaxWeight'] as num).toDouble(),
      );
      expect(
        ContractConstants.sourceFastBlendFullAttempts,
        (scoring['fastBlendFullAttempts'] as num).toDouble(),
      );

      final comments = constants['commentAggregation'] as Map<String, dynamic>;
      expect(
        ContractConstants.perPlatformHotCommentLimit,
        comments['perPlatformHotLimit'],
      );
      expect(
        ContractConstants.aggregatedHotCommentLimit,
        comments['aggregatedHotLimit'],
      );
      expect(
        ContractConstants.platformCommentTimeoutMs,
        comments['platformCommentTimeoutMs'],
      );

      final roam = constants['roam'] as Map<String, dynamic>;
      expect(
        ContractConstants.roamDecayDefaultHalfLifeDays,
        roam['decayDefaultHalfLifeDays'],
      );
      expect(
        ContractConstants.roamDecayFallbackWeight,
        (roam['decayFallbackWeight'] as num).toDouble(),
      );
      final expectedQuotas = (roam['routeQuotas'] as Map<String, dynamic>).map(
        (modeKey, routeMap) => MapEntry(
          modeKey,
          (routeMap as Map<String, dynamic>).map(
            (routeKey, weight) =>
                MapEntry(routeKey, (weight as num).toDouble()),
          ),
        ),
      );
      expect(ContractConstants.roamRouteQuotas, expectedQuotas);

      final download = constants['downloadQuality'] as Map<String, dynamic>;
      expect(
        ContractConstants.downloadableQualities,
        List<String>.from(download['downloadableQualities'] as List<dynamic>),
      );
      expect(
        ContractConstants.downloadFallbackOrderDesc,
        List<String>.from(download['fallbackOrderDesc'] as List<dynamic>),
      );

      expect(ContractConstants.dbSchemaVersion, constants['dbSchemaVersion']);
      expect(
        ContractConstants.platforms,
        List<String>.from(constants['platforms'] as List<dynamic>),
      );
      expect(
        ContractConstants.platformLabels,
        (constants['platformLabels'] as Map<String, dynamic>).map(
          (k, v) => MapEntry(k, v.toString()),
        ),
      );
      expect(
        ContractConstants.loopModes,
        List<String>.from(constants['loopModes'] as List<dynamic>),
      );
      expect(
        ContractConstants.downloadTaskStatuses,
        List<String>.from(constants['downloadTaskStatuses'] as List<dynamic>),
      );
      expect(
        ContractConstants.queueBuckets,
        List<String>.from(constants['queueBuckets'] as List<dynamic>),
      );
      expect(
        ContractConstants.queueOriginKinds,
        List<String>.from(constants['queueOriginKinds'] as List<dynamic>),
      );

      final audioQualities = constants['audioQualities'] as Map<String, dynamic>;
      final order = List<String>.from(audioQualities['order'] as List<dynamic>);
      expect(ContractConstants.audioQualityOrder, order);
      final tiers = audioQualities['tiers'] as Map<String, dynamic>;
      expect(AudioQuality.values.length, tiers.length);
      for (final entry in tiers.entries) {
        final q = entry.value as Map<String, dynamic>;
        final parsed = AudioQuality.fromWire(entry.key);
        expect(parsed, isNotNull, reason: 'audioQualities: ${entry.key}');
        expect(parsed!.wireValue, entry.key);
        expect(parsed.rank, q['rank']);
        expect(parsed.label, q['label']);
        expect(parsed.badge, q['badge']);
        expect(parsed.downloadable, q['downloadable']);
        expect(parsed.ext, q['ext']);
        expect(
          parsed.fallbackOrderWire,
          List<String>.from(q['fallbackOrder'] as List<dynamic>),
        );
      }
    });
  });

  group('Domain 1: audio-validation.json', () {
    test('matches all golden fixture cases', () {
      final fixture = _loadContractJson(
        'packages/shared/contracts/fixtures/audio-validation.json',
      );
      expect(fixture['schemaVersion'], 1);
      expect(fixture['domain'], 'audio-validation');

      final detectSection = fixture['detectMediaType'] as Map<String, dynamic>;
      for (final raw in detectSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final bytes = base64Decode(c['base64'] as String);
        expect(
          AudioStreamValidator.detectMediaType(bytes),
          c['expected'],
          reason: 'detectMediaType: ${c['name']}',
        );
      }

      final intervalSection =
          fixture['parseIntervalSeconds'] as Map<String, dynamic>;
      for (final raw in intervalSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          AudioStreamValidator.parseIntervalSeconds(c['input'] as String?),
          c['expected'],
          reason: 'parseIntervalSeconds: ${c['name']}',
        );
      }

      final minBytesSection =
          fixture['minExpectedAudioBytes'] as Map<String, dynamic>;
      for (final raw in minBytesSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          AudioStreamValidator.minExpectedAudioBytes(
            c['interval'] as String?,
            platform: c['platform'] as String?,
          ),
          c['expected'],
          reason: 'minExpectedAudioBytes: ${c['name']}',
        );
      }

      final mimeSection = fixture['isAllowedMime'] as Map<String, dynamic>;
      for (final raw in mimeSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          AudioStreamValidator.isAllowedMime(c['input'] as String?),
          c['expected'],
          reason: 'isAllowedMime: ${c['name']}',
        );
      }

      final moovSection =
          fixture['detectTailMoovRange'] as Map<String, dynamic>;
      for (final raw in moovSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final bytes = base64Decode(c['base64'] as String);
        final totalBytes = (c['totalBytes'] as num).toInt();
        final maxTailBytes = (c['maxTailBytes'] as num?)?.toInt();
        final actual = maxTailBytes == null
            ? AudioStreamValidator.detectTailMoovRange(bytes, totalBytes)
            : AudioStreamValidator.detectTailMoovRange(
                bytes,
                totalBytes,
                maxTailBytes: maxTailBytes,
              );
        final normalized = actual == null ? null : <int>[actual.$1, actual.$2];
        final expected = (c['expected'] as List<dynamic>?)
            ?.map((e) => (e as num).toInt())
            .toList();
        expect(
          normalized,
          expected,
          reason: 'detectTailMoovRange: ${c['name']}',
        );
      }
    });
  });

  group('Domain 2: source-scoring.json', () {
    test('matches all golden fixture cases', () {
      final fixture = _loadContractJson(
        'packages/shared/contracts/fixtures/source-scoring.json',
      );
      expect(fixture['schemaVersion'], 1);
      expect(fixture['domain'], 'source-scoring');

      final backoffSection = fixture['backoffCooldown'] as Map<String, dynamic>;
      for (final raw in backoffSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final failures = (c['consecutiveFailures'] as num).toInt();
        final baseMs = (c['baseCooldownMs'] as num?)?.toInt();
        final maxMs = (c['maxCooldownMs'] as num?)?.toInt();
        final actual = (baseMs != null && maxMs != null)
            ? SourceScorer.computeBackoffCooldownMs(
                failures,
                baseCooldownMs: baseMs,
                maxCooldownMs: maxMs,
              )
            : SourceScorer.computeBackoffCooldownMs(failures);
        expect(
          actual,
          (c['expectedMs'] as num).toInt(),
          reason: 'backoffCooldown: ${c['name']}',
        );
      }

      final scoreSection = fixture['scoreStats'] as Map<String, dynamic>;
      final tolerance = (scoreSection['tolerance'] as num).toDouble();
      final scorer = SourceScorer(random: Random(0));
      for (final raw in scoreSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final nowMs = (c['nowMs'] as num).toInt();
        final rawStats = c['stats'] as Map<String, dynamic>?;
        final stats = rawStats == null ? null : SourceStats.fromJson(rawStats);
        expect(
          scorer.scoreStats(stats, nowMs: nowMs),
          closeTo((c['expectedScore'] as num).toDouble(), tolerance),
          reason: 'scoreStats: ${c['name']}',
        );
      }

      final selectionSection =
          fixture['candidateSelection'] as Map<String, dynamic>;
      for (final raw in selectionSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final selectionScorer = SourceScorer(random: Random(0));
        final nowMs = (c['nowMs'] as num).toInt();
        final platform = c['platform'] as String;
        final quality = c['quality'] as String;
        final limit = (c['limit'] as num).toInt();
        final urgent = c['urgent'] as bool;
        final allowCooldownEscape = c['allowCooldownEscape'] as bool;

        final candidateIds = <String>[];
        for (final rawCand in c['candidates'] as List<dynamic>) {
          final cand = rawCand as Map<String, dynamic>;
          final id = cand['id'] as String;
          candidateIds.add(id);
          selectionScorer.seedStatsForTest(
            id,
            platform,
            quality,
            SourceStats.fromJson(cand['stats'] as Map<String, dynamic>),
          );
        }

        final selected = selectionScorer.selectCandidates(
          candidateSourceIds: candidateIds,
          platform: platform,
          quality: quality,
          limit: limit,
          urgent: urgent,
          allowCooldownEscape: allowCooldownEscape,
          nowMs: nowMs,
        );
        expect(
          selected.map((s) => s.sourceId).toList(),
          List<String>.from(c['expectedIds'] as List<dynamic>),
          reason: 'candidateSelection: ${c['name']}',
        );
      }
    });
  });

  group('Domain 3: comment-aggregation.json', () {
    test('matches all golden fixture cases', () {
      final fixture = _loadContractJson(
        'packages/shared/contracts/fixtures/comment-aggregation.json',
      );
      expect(fixture['schemaVersion'], 1);
      expect(fixture['domain'], 'comment-aggregation');

      for (final raw in fixture['mergeCases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final batches = <PlatformCommentBatch>[];
        for (final rawBatch in c['batches'] as List<dynamic>) {
          final b = rawBatch as Map<String, dynamic>;
          final source = b['source'] as String;
          final items = <MusicCommentItem>[];
          for (final rawItem in b['list'] as List<dynamic>) {
            final item = rawItem as Map<String, dynamic>;
            items.add(
              MusicCommentItem(
                id: item['id'] as String,
                source: source,
                text: item['text'] as String,
                userName: 'tester',
                likedCount: (item['likedCount'] as num).toInt(),
                timeMs: (item['time'] as num).toInt(),
              ),
            );
          }
          batches.add(PlatformCommentBatch(source: source, list: items));
        }

        final merged = mergePlatformHotComments(
          batches,
          primarySource: c['primarySource'] as String,
          perPlatformLimit: (c['perPlatformLimit'] as num).toInt(),
          maxTotal: (c['maxTotal'] as num).toInt(),
        );
        final actual = merged
            .map(
              (item) => <String, dynamic>{
                'id': item.id,
                'text': item.text,
                'likedCount': item.likedCount,
              },
            )
            .toList();
        final expected = (c['expected'] as List<dynamic>).map((e) {
          final m = e as Map<String, dynamic>;
          return <String, dynamic>{
            'id': m['id'] as String,
            'text': m['text'] as String,
            'likedCount': (m['likedCount'] as num).toInt(),
          };
        }).toList();
        expect(actual, expected, reason: 'mergeCases: ${c['name']}');
      }
    });
  });

  group('Domain 4: roam-normalize.json', () {
    test('matches all golden fixture cases', () {
      final fixture = _loadContractJson(
        'packages/shared/contracts/fixtures/roam-normalize.json',
      );
      expect(fixture['schemaVersion'], 1);
      expect(fixture['domain'], 'roam-normalize');

      final textSection = fixture['normalizeText'] as Map<String, dynamic>;
      for (final raw in textSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          TrackNormalizer.normalizeText(c['input'] as String?),
          c['expected'],
          reason: 'TrackNormalizer.normalizeText: ${c['name']}',
        );
        expect(
          RoamNormalize.normalizeText(c['input'] as String?),
          c['expected'],
          reason: 'normalizeText: ${c['name']}',
        );
      }

      final titleSection = fixture['normalizeTitle'] as Map<String, dynamic>;
      for (final raw in titleSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          TrackNormalizer.normalizeTitle(c['input'] as String?),
          c['expected'],
          reason: 'TrackNormalizer.normalizeTitle: ${c['name']}',
        );
        expect(
          RoamNormalize.normalizeTitle(c['input'] as String?),
          c['expected'],
          reason: 'normalizeTitle: ${c['name']}',
        );
      }

      final splitSection = fixture['splitArtists'] as Map<String, dynamic>;
      for (final raw in splitSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          TrackNormalizer.splitArtists(c['input'] as String?),
          List<String>.from(c['expected'] as List<dynamic>),
          reason: 'TrackNormalizer.splitArtists: ${c['name']}',
        );
        expect(
          RoamNormalize.splitArtists(c['input'] as String?),
          List<String>.from(c['expected'] as List<dynamic>),
          reason: 'splitArtists: ${c['name']}',
        );
      }

      final primarySection = fixture['primaryArtist'] as Map<String, dynamic>;
      for (final raw in primarySection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          TrackNormalizer.primaryArtist(c['input'] as String?),
          c['expected'],
          reason: 'TrackNormalizer.primaryArtist: ${c['name']}',
        );
        expect(
          RoamNormalize.primaryArtist(c['input'] as String?),
          c['expected'],
          reason: 'primaryArtist: ${c['name']}',
        );
      }

      final fpSection = fixture['trackFingerprint'] as Map<String, dynamic>;
      for (final raw in fpSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          TrackNormalizer.trackFingerprint(
            c['trackName'] as String?,
            c['singer'] as String?,
          ),
          c['expected'],
          reason: 'TrackNormalizer.trackFingerprint: ${c['name']}',
        );
        expect(
          RoamNormalize.trackFingerprint(
            c['trackName'] as String?,
            c['singer'] as String?,
          ),
          c['expected'],
          reason: 'trackFingerprint: ${c['name']}',
        );
      }

      final noiseSection = fixture['isNoiseTrack'] as Map<String, dynamic>;
      for (final raw in noiseSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final seedNames = List<String>.from(c['seedNames'] as List<dynamic>);
        expect(
          TrackNormalizer.isNoiseTrack(c['input'] as String?, seedNames),
          c['expected'],
          reason: 'TrackNormalizer.isNoiseTrack: ${c['name']}',
        );
        expect(
          RoamNormalize.isNoiseTrack(c['input'] as String?, seedNames),
          c['expected'],
          reason: 'isNoiseTrack: ${c['name']}',
        );
      }

      final decaySection = fixture['decayWeight'] as Map<String, dynamic>;
      final tolerance = (decaySection['tolerance'] as num).toDouble();
      for (final raw in decaySection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final tsMs = (c['tsMs'] as num).toInt();
        final nowMs = (c['nowMs'] as num).toInt();
        final halfLifeDays = (c['halfLifeDays'] as num?)?.toDouble();
        final actual = halfLifeDays == null
            ? RoamNormalize.decayWeight(tsMs, nowMs)
            : RoamNormalize.decayWeight(
                tsMs,
                nowMs,
                halfLifeDays: halfLifeDays,
              );
        expect(
          actual,
          closeTo((c['expectedWeight'] as num).toDouble(), tolerance),
          reason: 'decayWeight: ${c['name']}',
        );
      }

      final quotaSection = fixture['routeQuotas'] as Map<String, dynamic>;
      final expectedQuotas = (quotaSection['expected'] as Map<String, dynamic>)
          .map(
            (modeKey, routeMap) => MapEntry(
              modeKey,
              (routeMap as Map<String, dynamic>).map(
                (routeKey, weight) =>
                    MapEntry(routeKey, (weight as num).toDouble()),
              ),
            ),
          );
      final actualQuotas = <String, Map<String, double>>{
        for (final entry in kRoamRouteQuotas.entries)
          entry.key.id: <String, double>{
            for (final routeEntry in entry.value.entries)
              _kRoamRouteKeys[routeEntry.key]!: routeEntry.value,
          },
      };
      expect(actualQuotas, expectedQuotas, reason: 'routeQuotas');
    });
  });

  group('Domain 5: download-quality.json', () {
    test('matches all golden fixture cases', () {
      final fixture = _loadContractJson(
        'packages/shared/contracts/fixtures/download-quality.json',
      );
      expect(fixture['schemaVersion'], 1);
      expect(fixture['domain'], 'download-quality');

      final chainSection = fixture['fallbackChain'] as Map<String, dynamic>;
      for (final raw in chainSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        expect(
          downloadQualityFallbackChain(c['requested'] as String),
          List<String>.from(c['expected'] as List<dynamic>),
          reason: 'fallbackChain: ${c['name']}',
        );
      }

      final keySection = fixture['trackKey'] as Map<String, dynamic>;
      for (final raw in keySection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final track = MusicTrack(
          id: c['id'] as String,
          name: '',
          singer: '',
          source: c['source'] as String,
          musicId: c['musicId'] as String,
        );
        expect(
          buildTrackKey(track),
          c['expected'],
          reason: 'trackKey: ${c['name']}',
        );
      }
    });
  });

  group('Domain 6: track-id.json', () {
    test('matches all golden fixture cases for buildTrackId, canonicalizeTrackId, parseTrackId', () {
      final fixture = _loadContractJson(
        'packages/shared/contracts/fixtures/track-id.json',
      );
      expect(fixture['schemaVersion'], 1);
      expect(fixture['domain'], 'track-id');

      final fromInfoSection = fixture['fromMusicInfo'] as Map<String, dynamic>;
      for (final raw in fromInfoSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final expected = c['expected'] as String;
        final meta = <String, dynamic>{
          if (c['songMid'] != null) 'songMid': c['songMid'],
          if (c['songId'] != null) 'songId': c['songId'],
          if (c['hash'] != null) 'hash': c['hash'],
        };
        final built = buildTrackIdFromRaw(
          source: c['source'] as String,
          id: c['id'] as String?,
          musicId: c['musicId'] as String?,
          songMid: c['songMid'] as String?,
          songId: c['songId'] as String?,
          hash: c['hash'] as String?,
        );
        expect(built, expected, reason: 'fromMusicInfo: ${c['name']}');
        expect(
          isCanonicalTrackId(built),
          isTrue,
          reason: 'isCanonicalTrackId(built): ${c['name']}',
        );
        expect(
          canonicalizeTrackId(built),
          expected,
          reason: 'idempotence: ${c['name']}',
        );

        // Also verify extractPlatformTrackExtra -> buildTrackId & MusicTrack.fromCatalogJson match 100%.
        final extra = extractPlatformTrackExtra(
          source: c['source'] as String,
          id: c['id'] as String?,
          musicId: c['musicId'] as String?,
          meta: meta,
        );
        expect(
          buildTrackId(extra),
          expected,
          reason: 'buildTrackId(extra): ${c['name']}',
        );
        final track = MusicTrack.fromCatalogJson(
          <String, dynamic>{
            'id': c['id'] ?? '',
            'source': c['source'],
            'musicId': c['musicId'] ?? '',
            'name': 'Song',
            'singer': 'Artist',
            'meta': meta,
          },
          c['source'] as String,
        );
        expect(
          buildTrackIdFromTrack(track),
          expected,
          reason: 'buildTrackIdFromTrack: ${c['name']}',
        );
        expect(
          track.id,
          expected,
          reason: 'MusicTrack.fromCatalogJson canonical id: ${c['name']}',
        );
      }

      final canonSection = fixture['canonicalize'] as Map<String, dynamic>;
      for (final raw in canonSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final expected = c['expected'] as String;
        final actual = canonicalizeTrackId(
          c['rawId'] as String,
          platformHint: c['platformHint'] as String?,
        );
        expect(actual, expected, reason: 'canonicalize: ${c['name']}');
        expect(
          canonicalizeTrackId(actual, platformHint: c['platformHint'] as String?),
          expected,
          reason: 'canonicalize idempotent: ${c['name']}',
        );
      }

      final parseSection = fixture['parse'] as Map<String, dynamic>;
      for (final raw in parseSection['cases'] as List<dynamic>) {
        final c = raw as Map<String, dynamic>;
        final input = c['input'] as String;
        final valid = c['valid'] as bool;
        final parsed = parseTrackId(input);
        expect(
          isCanonicalTrackId(input),
          valid,
          reason: 'isCanonicalTrackId: ${c['name']}',
        );
        if (!valid) {
          expect(parsed, isNull, reason: 'parse(invalid): ${c['name']}');
        } else {
          expect(parsed, isNotNull, reason: 'parse(valid): ${c['name']}');
          expect(parsed!.platform, c['platform'], reason: 'platform: ${c['name']}');
          expect(parsed.nativeId, c['nativeId'], reason: 'nativeId: ${c['name']}');
          if (c.containsKey('audioId')) {
            expect(parsed.audioId, c['audioId'], reason: 'audioId: ${c['name']}');
          }
          if (c.containsKey('fileHash')) {
            expect(parsed.fileHash, c['fileHash'], reason: 'fileHash: ${c['name']}');
          }
        }
      }
    });
  });

  group('P2.3 drift regressions', () {
    test(
      'Drift #1: familiar roam route quotas align with ContractConstants',
      () {
        expect(
          kRoamRouteQuotas[RoamMode.familiar]![RoamRouteKind.simiSong],
          0.05,
        );
        expect(
          kRoamRouteQuotas[RoamMode.familiar]![RoamRouteKind.tagExplore],
          0.05,
        );
      },
    );

    test('Drift #2: platform comment timeout is 6000ms', () {
      expect(kPlatformCommentTimeout, const Duration(milliseconds: 6000));
    });

    test(
      'Drift #3: RoamNormalize folds fullwidth ASCII/space and ellipsis',
      () {
        expect(RoamNormalize.normalizeText('ＡＢＣ　１２３…'), 'abc123');
        expect(RoamNormalize.normalizeTitle('晴天（Ｌｉｖｅ）…'), '晴天');
        expect(RoamNormalize.isNoiseTrack('晴天 ＤＪ版'), isTrue);
        expect(RoamNormalize.isNoiseTrack('晴天 ＤＪ版', ['晴天 DJ版']), isFalse);
        expect(
          RoamNormalize.decayWeight(0, 1000),
          ContractConstants.roamDecayFallbackWeight,
        );
      },
    );

    test(
      'AudioStreamValidator.isAllowedMime treats empty parsed MIME as allowed',
      () {
        expect(AudioStreamValidator.isAllowedMime('; charset=utf-8'), isTrue);
        expect(
          AudioStreamValidator.isAllowedMime('audio/mpeg; charset=utf-8'),
          isTrue,
        );
        expect(AudioStreamValidator.isAllowedMime('text/html'), isFalse);
      },
    );

    test('SourceScorer.computeBackoffCooldownMs matches backoff schedule', () {
      expect(SourceScorer.computeBackoffCooldownMs(0), 30000);
      expect(SourceScorer.computeBackoffCooldownMs(1), 30000);
      expect(SourceScorer.computeBackoffCooldownMs(2), 120000);
      expect(SourceScorer.computeBackoffCooldownMs(3), 600000);
      expect(SourceScorer.computeBackoffCooldownMs(4), 1800000);
      expect(SourceScorer.computeBackoffCooldownMs(5), 7200000);
      expect(SourceScorer.computeBackoffCooldownMs(99), 7200000);
    });

    test(
      'SourceScorer.seedStatsForTest injects stats for scoring and selection',
      () {
        final scorer = SourceScorer();
        const now = 1_700_000_000_000;
        scorer.seedStatsForTest(
          'fast_src',
          'wy',
          '320k',
          SourceStats(
            attempts: 10,
            successes: 10,
            latencySamples: 10,
            latencyTotalMs: 2000,
            latencySamplesMs: List<int>.filled(10, 200),
            lastAttemptAt: now,
            lastStatsAt: now,
          ),
        );
        scorer.seedStatsForTest(
          'slow_src',
          'wy',
          '320k',
          SourceStats(
            attempts: 10,
            successes: 2,
            failures: 8,
            consecutiveFailures: 3,
            latencySamples: 2,
            latencyTotalMs: 12000,
            latencySamplesMs: const [6000, 6000],
            lastAttemptAt: now,
            lastStatsAt: now,
          ),
        );

        final fastScore = scorer.scoreStats(
          scorer.getStats('fast_src', 'wy', '320k'),
          nowMs: now,
        );
        final slowScore = scorer.scoreStats(
          scorer.getStats('slow_src', 'wy', '320k'),
          nowMs: now,
        );
        expect(fastScore, greaterThan(slowScore));

        final selected = scorer.selectCandidates(
          candidateSourceIds: const ['slow_src', 'fast_src'],
          platform: 'wy',
          quality: '320k',
          limit: 2,
          nowMs: now,
        );
        expect(selected.first.sourceId, 'fast_src');
      },
    );

    test('download qualities stay aligned with ContractConstants while preserving extended fallbacks', () {
      expect(kDownloadableQualities, ContractConstants.downloadableQualities);
      expect(downloadQualityFallbackChain('192k'), ['192k', '128k']);
      expect(downloadQualityFallbackChain('wav'), ['wav', '320k', '128k']);
      expect(downloadQualityFallbackChain('dolby'), [
        'dolby',
        'flac24bit',
        'flac',
        '320k',
        '128k',
      ]);
      expect(downloadQualityFallbackChain('master'), [
        'master',
        'flac24bit',
        'flac',
        '320k',
        '128k',
      ]);
    });
  });
}
