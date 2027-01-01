#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const currentFilePath = fileURLToPath(import.meta.url)
const defaultRootDir = path.resolve(path.dirname(currentFilePath), '../../..')

const CONSTANTS_REL = 'packages/shared/contracts/constants.json'
const TS_OUTPUT_REL = 'packages/shared/common/generatedConstants.ts'
const DART_OUTPUT_REL = 'packages/mobile/lib/core/contracts/generated_constants.dart'
const GENERATED_HEADER = '// GENERATED FROM packages/shared/contracts/constants.json — DO NOT EDIT DIRECTLY'

const escapeSingleQuoted = (value) =>
  String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r/g, '\\r').replace(/\n/g, '\\n')

const quoteTsString = (value) => `'${escapeSingleQuoted(value)}'`

const formatTsKey = (key) => (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : quoteTsString(key))

const formatDartDouble = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`Expected finite number for Dart double, got: ${String(value)}`)
  }
  return Number.isInteger(value) ? `${value}.0` : String(value)
}

const formatDartInt = (value) => {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new TypeError(`Expected integer for Dart int, got: ${String(value)}`)
  }
  return String(value)
}

const formatDartBool = (value) => {
  if (typeof value !== 'boolean') {
    throw new TypeError(`Expected boolean for Dart bool, got: ${String(value)}`)
  }
  return value ? 'true' : 'false'
}

const formatTsStringList = (items) => `[${items.map(quoteTsString).join(', ')}]`

const formatDartStringListInline = (items) =>
  `<String>[${items.map((item) => `'${escapeSingleQuoted(item)}'`).join(', ')}]`

const formatTsObjectInline = (obj) =>
  `{ ${Object.entries(obj)
    .map(([key, value]) => `${formatTsKey(key)}: ${value}`)
    .join(', ')} }`

const assertSpec = (spec) => {
  if (!spec || typeof spec !== 'object' || spec.schemaVersion !== 1) {
    throw new Error(`Unsupported constants.json schemaVersion: ${String(spec?.schemaVersion)}`)
  }
  if (!Number.isInteger(spec.dbSchemaVersion) || spec.dbSchemaVersion < 1) {
    throw new Error(`Invalid constants.json dbSchemaVersion: ${String(spec?.dbSchemaVersion)}`)
  }
  for (const listKey of ['platforms', 'loopModes', 'downloadTaskStatuses', 'queueBuckets', 'queueOriginKinds']) {
    if (!Array.isArray(spec[listKey]) || spec[listKey].length === 0) {
      throw new Error(`Missing or empty required list in constants.json: ${listKey}`)
    }
  }
  for (const section of [
    'platformLabels',
    'audioQualities',
    'audioValidation',
    'sourceScoring',
    'commentAggregation',
    'roam',
    'downloadQuality',
  ]) {
    if (!spec[section] || typeof spec[section] !== 'object') {
      throw new Error(`Missing required section in constants.json: ${section}`)
    }
  }
  if (!Array.isArray(spec.audioQualities.order) || !spec.audioQualities.tiers || typeof spec.audioQualities.tiers !== 'object') {
    throw new Error('Invalid audioQualities section in constants.json')
  }
}

export function renderTsConstants(spec) {
  assertSpec(spec)
  const {
    dbSchemaVersion,
    platforms,
    platformLabels,
    audioQualities,
    loopModes,
    downloadTaskStatuses,
    queueBuckets,
    queueOriginKinds,
    audioValidation,
    sourceScoring,
    commentAggregation,
    roam,
    downloadQuality,
  } = spec

  const platformLabelLines = Object.entries(platformLabels).map(
    ([key, value]) => `    ${formatTsKey(key)}: ${quoteTsString(value)},`
  )
  const qualityTierLines = audioQualities.order.map((tierKey) => {
    const tier = audioQualities.tiers[tierKey]
    return [
      `      ${formatTsKey(tierKey)}: {`,
      `        rank: ${tier.rank},`,
      `        label: ${quoteTsString(tier.label)},`,
      `        badge: ${quoteTsString(tier.badge)},`,
      `        downloadable: ${String(Boolean(tier.downloadable))},`,
      `        ext: ${quoteTsString(tier.ext)},`,
      `        fallbackOrder: ${formatTsStringList(tier.fallbackOrder)},`,
      '      },',
    ].join('\n')
  })
  const platformMinBytesLines = Object.entries(audioValidation.platformMinBytesPerSec).map(
    ([key, value]) => `      ${formatTsKey(key)}: ${value},`
  )
  const routeQuotaLines = Object.entries(roam.routeQuotas).map(
    ([mode, quotas]) => `      ${formatTsKey(mode)}: ${formatTsObjectInline(quotas)},`
  )

  return [
    GENERATED_HEADER,
    '',
    'export const CONTRACT_CONSTANTS = {',
    `  schemaVersion: ${spec.schemaVersion},`,
    `  dbSchemaVersion: ${dbSchemaVersion},`,
    `  platforms: ${formatTsStringList(platforms)},`,
    '  platformLabels: {',
    ...platformLabelLines,
    '  },',
    '  audioQualities: {',
    `    order: ${formatTsStringList(audioQualities.order)},`,
    '    tiers: {',
    ...qualityTierLines,
    '    },',
    '  },',
    `  loopModes: ${formatTsStringList(loopModes)},`,
    `  downloadTaskStatuses: ${formatTsStringList(downloadTaskStatuses)},`,
    `  queueBuckets: ${formatTsStringList(queueBuckets)},`,
    `  queueOriginKinds: ${formatTsStringList(queueOriginKinds)},`,
    '  audioValidation: {',
    `    minTrackDurationSec: ${audioValidation.minTrackDurationSec},`,
    `    defaultMinBytesPerSec: ${audioValidation.defaultMinBytesPerSec},`,
    '    platformMinBytesPerSec: {',
    ...platformMinBytesLines,
    '    },',
    `    allowedExactMimes: ${formatTsStringList(audioValidation.allowedExactMimes)},`,
    `    fallbackTailMoovBytes: ${audioValidation.fallbackTailMoovBytes},`,
    `    maxTailMoovBytes: ${audioValidation.maxTailMoovBytes},`,
    '  },',
    '  sourceScoring: {',
    `    halfLifeMs: ${sourceScoring.halfLifeMs},`,
    `    recentHalfLifeMs: ${sourceScoring.recentHalfLifeMs},`,
    `    explorationWeight: ${sourceScoring.explorationWeight},`,
    `    explorationSampleLimit: ${sourceScoring.explorationSampleLimit},`,
    `    baseCooldownMs: ${sourceScoring.baseCooldownMs},`,
    `    maxCooldownMs: ${sourceScoring.maxCooldownMs},`,
    `    latencyTargetMs: ${sourceScoring.latencyTargetMs},`,
    `    latencyPercentile: ${sourceScoring.latencyPercentile},`,
    `    backoffMultipliers: [${sourceScoring.backoffMultipliers.join(', ')}],`,
    `    consecutiveFailureDecay: ${sourceScoring.consecutiveFailureDecay},`,
    `    consecutiveFailureCap: ${sourceScoring.consecutiveFailureCap},`,
    `    fastBlendMinAttempts: ${sourceScoring.fastBlendMinAttempts},`,
    `    fastBlendMaxWeight: ${sourceScoring.fastBlendMaxWeight},`,
    `    fastBlendFullAttempts: ${sourceScoring.fastBlendFullAttempts},`,
    '  },',
    '  commentAggregation: {',
    `    perPlatformHotLimit: ${commentAggregation.perPlatformHotLimit},`,
    `    aggregatedHotLimit: ${commentAggregation.aggregatedHotLimit},`,
    `    platformCommentTimeoutMs: ${commentAggregation.platformCommentTimeoutMs},`,
    '  },',
    '  roam: {',
    `    decayDefaultHalfLifeDays: ${roam.decayDefaultHalfLifeDays},`,
    `    decayFallbackWeight: ${roam.decayFallbackWeight},`,
    '    routeQuotas: {',
    ...routeQuotaLines,
    '    },',
    '  },',
    '  downloadQuality: {',
    `    downloadableQualities: ${formatTsStringList(downloadQuality.downloadableQualities)},`,
    `    fallbackOrderDesc: ${formatTsStringList(downloadQuality.fallbackOrderDesc)},`,
    '  },',
    '} as const',
    '',
    'export type ContractPlatformId = (typeof CONTRACT_CONSTANTS.platforms)[number]',
    'export type ContractAudioQuality = (typeof CONTRACT_CONSTANTS.audioQualities.order)[number]',
    'export type ContractLoopMode = (typeof CONTRACT_CONSTANTS.loopModes)[number]',
    'export type ContractDownloadTaskStatus = (typeof CONTRACT_CONSTANTS.downloadTaskStatuses)[number]',
    'export type ContractQueueBucket = (typeof CONTRACT_CONSTANTS.queueBuckets)[number]',
    'export type ContractQueueOriginKind = (typeof CONTRACT_CONSTANTS.queueOriginKinds)[number]',
    '',
  ].join('\n')
}

export function renderDartConstants(spec) {
  assertSpec(spec)
  const {
    dbSchemaVersion,
    platforms,
    platformLabels,
    audioQualities,
    loopModes,
    downloadTaskStatuses,
    queueBuckets,
    queueOriginKinds,
    audioValidation,
    sourceScoring,
    commentAggregation,
    roam,
    downloadQuality,
  } = spec

  const platformLines = platforms.map((p) => `    '${escapeSingleQuoted(p)}',`)
  const platformLabelLines = Object.entries(platformLabels).map(
    ([key, value]) => `    '${escapeSingleQuoted(key)}': '${escapeSingleQuoted(value)}',`
  )
  const qualityOrderLines = audioQualities.order.map((q) => `    '${escapeSingleQuoted(q)}',`)
  const qualityRankLines = audioQualities.order.map(
    (q) => `    '${escapeSingleQuoted(q)}': ${formatDartInt(audioQualities.tiers[q].rank)},`
  )
  const qualityLabelLines = audioQualities.order.map(
    (q) => `    '${escapeSingleQuoted(q)}': '${escapeSingleQuoted(audioQualities.tiers[q].label)}',`
  )
  const qualityBadgeLines = audioQualities.order.map(
    (q) => `    '${escapeSingleQuoted(q)}': '${escapeSingleQuoted(audioQualities.tiers[q].badge)}',`
  )
  const qualityDownloadableLines = audioQualities.order.map(
    (q) => `    '${escapeSingleQuoted(q)}': ${formatDartBool(audioQualities.tiers[q].downloadable)},`
  )
  const qualityExtLines = audioQualities.order.map(
    (q) => `    '${escapeSingleQuoted(q)}': '${escapeSingleQuoted(audioQualities.tiers[q].ext)}',`
  )
  const qualityFallbackOrderLines = audioQualities.order.map(
    (q) =>
      `        '${escapeSingleQuoted(q)}': ${formatDartStringListInline(audioQualities.tiers[q].fallbackOrder)},`
  )
  const loopModeLines = loopModes.map((m) => `    '${escapeSingleQuoted(m)}',`)
  const downloadTaskStatusLines = downloadTaskStatuses.map((s) => `    '${escapeSingleQuoted(s)}',`)
  const queueBucketLines = queueBuckets.map((b) => `    '${escapeSingleQuoted(b)}',`)
  const queueOriginKindLines = queueOriginKinds.map((k) => `    '${escapeSingleQuoted(k)}',`)

  const platformMinBytesLines = Object.entries(audioValidation.platformMinBytesPerSec).map(
    ([key, value]) => `    '${escapeSingleQuoted(key)}': ${formatDartInt(value)},`
  )
  const allowedExactMimeLines = audioValidation.allowedExactMimes.map((mime) => `    '${escapeSingleQuoted(mime)}',`)
  const routeQuotaBlocks = Object.entries(roam.routeQuotas).map(([mode, quotas]) => {
    const entries = Object.entries(quotas).map(
      ([route, weight]) => `          '${escapeSingleQuoted(route)}': ${formatDartDouble(weight)},`
    )
    return [`        '${escapeSingleQuoted(mode)}': <String, double>{`, ...entries, '        },'].join('\n')
  })
  const downloadableQualityLines = downloadQuality.downloadableQualities.map(
    (quality) => `    '${escapeSingleQuoted(quality)}',`
  )
  const fallbackOrderLines = downloadQuality.fallbackOrderDesc.map(
    (quality) => `    '${escapeSingleQuoted(quality)}',`
  )

  return [
    GENERATED_HEADER,
    '',
    'class ContractConstants {',
    '  const ContractConstants._();',
    '',
    `  static const int dbSchemaVersion = ${formatDartInt(dbSchemaVersion)};`,
    '  static const List<String> platforms = <String>[',
    ...platformLines,
    '  ];',
    '  static const Map<String, String> platformLabels = <String, String>{',
    ...platformLabelLines,
    '  };',
    '  static const List<String> audioQualityOrder = <String>[',
    ...qualityOrderLines,
    '  ];',
    '  static const Map<String, int> audioQualityRanks = <String, int>{',
    ...qualityRankLines,
    '  };',
    '  static const Map<String, String> audioQualityLabels = <String, String>{',
    ...qualityLabelLines,
    '  };',
    '  static const Map<String, String> audioQualityBadges = <String, String>{',
    ...qualityBadgeLines,
    '  };',
    '  static const Map<String, bool> audioQualityDownloadable = <String, bool>{',
    ...qualityDownloadableLines,
    '  };',
    '  static const Map<String, String> audioQualityExts = <String, String>{',
    ...qualityExtLines,
    '  };',
    '  static const Map<String, List<String>> audioQualityFallbackOrders =',
    '      <String, List<String>>{',
    ...qualityFallbackOrderLines,
    '      };',
    '  static const List<String> loopModes = <String>[',
    ...loopModeLines,
    '  ];',
    '  static const List<String> downloadTaskStatuses = <String>[',
    ...downloadTaskStatusLines,
    '  ];',
    '  static const List<String> queueBuckets = <String>[',
    ...queueBucketLines,
    '  ];',
    '  static const List<String> queueOriginKinds = <String>[',
    ...queueOriginKindLines,
    '  ];',
    '',
    `  static const int minTrackDurationSec = ${formatDartInt(audioValidation.minTrackDurationSec)};`,
    `  static const int defaultMinBytesPerSec = ${formatDartInt(audioValidation.defaultMinBytesPerSec)};`,
    '  static const Map<String, int> platformMinBytesPerSec = <String, int>{',
    ...platformMinBytesLines,
    '  };',
    '  static const List<String> allowedExactMimes = <String>[',
    ...allowedExactMimeLines,
    '  ];',
    `  static const int fallbackTailMoovBytes = ${formatDartInt(audioValidation.fallbackTailMoovBytes)};`,
    `  static const int maxTailMoovBytes = ${formatDartInt(audioValidation.maxTailMoovBytes)};`,
    '',
    `  static const int sourceHalfLifeMs = ${formatDartInt(sourceScoring.halfLifeMs)};`,
    `  static const int sourceRecentHalfLifeMs = ${formatDartInt(sourceScoring.recentHalfLifeMs)};`,
    `  static const double sourceExplorationWeight = ${formatDartDouble(sourceScoring.explorationWeight)};`,
    `  static const int sourceExplorationSampleLimit = ${formatDartInt(sourceScoring.explorationSampleLimit)};`,
    `  static const int sourceBaseCooldownMs = ${formatDartInt(sourceScoring.baseCooldownMs)};`,
    `  static const int sourceMaxCooldownMs = ${formatDartInt(sourceScoring.maxCooldownMs)};`,
    `  static const int sourceLatencyTargetMs = ${formatDartInt(sourceScoring.latencyTargetMs)};`,
    `  static const double sourceLatencyPercentile = ${formatDartDouble(sourceScoring.latencyPercentile)};`,
    `  static const List<int> sourceBackoffMultipliers = <int>[${sourceScoring.backoffMultipliers.map(formatDartInt).join(', ')}];`,
    `  static const double sourceConsecutiveFailureDecay = ${formatDartDouble(sourceScoring.consecutiveFailureDecay)};`,
    `  static const int sourceConsecutiveFailureCap = ${formatDartInt(sourceScoring.consecutiveFailureCap)};`,
    `  static const double sourceFastBlendMinAttempts = ${formatDartDouble(sourceScoring.fastBlendMinAttempts)};`,
    `  static const double sourceFastBlendMaxWeight = ${formatDartDouble(sourceScoring.fastBlendMaxWeight)};`,
    `  static const double sourceFastBlendFullAttempts = ${formatDartDouble(sourceScoring.fastBlendFullAttempts)};`,
    '',
    `  static const int perPlatformHotCommentLimit = ${formatDartInt(commentAggregation.perPlatformHotLimit)};`,
    `  static const int aggregatedHotCommentLimit = ${formatDartInt(commentAggregation.aggregatedHotLimit)};`,
    `  static const int platformCommentTimeoutMs = ${formatDartInt(commentAggregation.platformCommentTimeoutMs)};`,
    '',
    `  static const int roamDecayDefaultHalfLifeDays = ${formatDartInt(roam.decayDefaultHalfLifeDays)};`,
    `  static const double roamDecayFallbackWeight = ${formatDartDouble(roam.decayFallbackWeight)};`,
    '  static const Map<String, Map<String, double>> roamRouteQuotas =',
    '      <String, Map<String, double>>{',
    ...routeQuotaBlocks,
    '      };',
    '',
    '  static const List<String> downloadableQualities = <String>[',
    ...downloadableQualityLines,
    '  ];',
    '  static const List<String> downloadFallbackOrderDesc = <String>[',
    ...fallbackOrderLines,
    '  ];',
    '}',
    '',
  ].join('\n')
}

const buildOutputs = (rootDir) => {
  const constantsPath = path.join(rootDir, CONSTANTS_REL)
  const spec = JSON.parse(fs.readFileSync(constantsPath, 'utf8'))
  return [
    { rel: TS_OUTPUT_REL, content: renderTsConstants(spec) },
    { rel: DART_OUTPUT_REL, content: renderDartConstants(spec) },
  ]
}

export function syncGeneratedConstants(rootDir = defaultRootDir) {
  const outputs = buildOutputs(rootDir)
  for (const output of outputs) {
    const absPath = path.join(rootDir, output.rel)
    fs.mkdirSync(path.dirname(absPath), { recursive: true })
    fs.writeFileSync(absPath, output.content, 'utf8')
  }
  return outputs.map((output) => output.rel)
}

export function checkGeneratedConstants(rootDir = defaultRootDir) {
  const outputs = buildOutputs(rootDir)
  const stale = []
  for (const output of outputs) {
    const absPath = path.join(rootDir, output.rel)
    if (!fs.existsSync(absPath)) {
      stale.push(output.rel)
      continue
    }
    const current = fs.readFileSync(absPath, 'utf8')
    if (current !== output.content) {
      stale.push(output.rel)
    }
  }
  return { ok: stale.length === 0, stale }
}

if (process.argv[1] && path.resolve(process.argv[1]) === currentFilePath) {
  const args = process.argv.slice(2)
  if (args.length === 1 && args[0] === '--check') {
    const result = checkGeneratedConstants()
    if (!result.ok) {
      console.error(`Contract constants out of sync:\n${result.stale.map((file) => `  - ${file}`).join('\n')}`)
      console.error('Run: pnpm contracts:sync')
      process.exitCode = 1
    } else {
      console.log('Contract constants are in sync.')
    }
  } else if (args.length === 0) {
    const written = syncGeneratedConstants()
    console.log(`Synced contract constants:\n${written.map((file) => `  - ${file}`).join('\n')}`)
  } else {
    console.error(`Usage: node ${CONSTANTS_REL.replace('constants.json', 'sync-constants.mjs')} [--check]`)
    process.exitCode = 1
  }
}
