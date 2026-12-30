import { QUALITYS } from '@any-listen/common/constants'
import { VIRTUAL_PROTOCOL } from '@any-listen/common/tools'

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; path?: string }

export class BoundaryValidationError extends Error {
  readonly boundary: string
  readonly path?: string

  constructor(boundary: string, reason: string, path?: string) {
    super(path ? `[${boundary}] invalid payload at ${path}: ${reason}` : `[${boundary}] invalid payload: ${reason}`)
    this.name = 'BoundaryValidationError'
    this.boundary = boundary
    this.path = path
  }
}

export const assertValidBoundary = <T>(boundary: string, result: ValidationResult<T>): T => {
  if (result.ok) return result.value
  throw new BoundaryValidationError(boundary, result.error, result.path)
}

export const FORBIDDEN_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
])

export const FORBIDDEN_IPC_PATH_SEGMENTS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
])

const CONTROL_CHAR_RXP = /[\u0000-\u001f\u007f]/
const WHITESPACE_RXP = /\s/
const SAFE_IPC_SEGMENT_RXP = /^[A-Za-z_$][A-Za-z0-9_$-]{0,127}$/
const SAFE_QUALITY_RXP = /^[A-Za-z0-9._-]{1,32}$/
const SAFE_RELATIVE_URL_RXP = /^(?:\.{0,2})\/(?!\/)\S*$/

export const KNOWN_QUALITIES: ReadonlySet<string> = new Set<string>(QUALITYS)

export const isForbiddenKey = (key: string): boolean => FORBIDDEN_OBJECT_KEYS.has(key)

export const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0

const hasUnsafeJsonStructure = (
  value: unknown,
  maxDepth: number,
  depth = 0,
  path = '$'
): string | null => {
  if (depth > maxDepth) return `maximum nesting depth (${maxDepth}) exceeded at ${path}`
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return null
  if (typeof value === 'number') {
    return Number.isFinite(value) ? null : `non-finite number at ${path}`
  }
  if (typeof value === 'undefined') return null
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const issue = hasUnsafeJsonStructure(value[i], maxDepth, depth + 1, `${path}[${i}]`)
      if (issue) return issue
    }
    return null
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      if (isForbiddenKey(key)) return `forbidden key "${key}" at ${path}`
      const issue = hasUnsafeJsonStructure(value[key], maxDepth, depth + 1, `${path}.${key}`)
      if (issue) return issue
    }
    return null
  }
  return `unsupported value type "${typeof value}" at ${path}`
}

// ---------------------------------------------------------------------------
// Boundary 1: IPC / WebSocket Payloads (message2call wire protocol)
// ---------------------------------------------------------------------------

export const IPC_CALL_TYPES = {
  REQUEST: 0,
  RESPONSE: 1,
  CALLBACK_REQUEST: 2,
  CALLBACK_RESPONSE: 3,
} as const

export interface IpcResponseError {
  message: string
  stack?: string
}

export type IpcRequestPayload = [
  typeof IPC_CALL_TYPES.REQUEST,
  string,
  string[],
  unknown[],
  number[],
]

export type IpcResponsePayload =
  | [typeof IPC_CALL_TYPES.RESPONSE | typeof IPC_CALL_TYPES.CALLBACK_RESPONSE, string, IpcResponseError]
  | [typeof IPC_CALL_TYPES.RESPONSE | typeof IPC_CALL_TYPES.CALLBACK_RESPONSE, string, null]
  | [typeof IPC_CALL_TYPES.RESPONSE | typeof IPC_CALL_TYPES.CALLBACK_RESPONSE, string, null, unknown]

export type IpcCallbackRequestPayload = [
  typeof IPC_CALL_TYPES.CALLBACK_REQUEST,
  string,
  unknown[],
]

export type IpcMessagePayload = IpcRequestPayload | IpcResponsePayload | IpcCallbackRequestPayload

export interface IpcFrameOptions {
  maxBytes?: number
  maxPathDepth?: number
  maxArgs?: number
  maxIdLength?: number
  maxDepth?: number
}

const DEFAULT_IPC_MAX_BYTES = 2 * 1024 * 1024
const DEFAULT_IPC_MAX_PATH_DEPTH = 8
const DEFAULT_IPC_MAX_ARGS = 32
const DEFAULT_IPC_MAX_ID_LENGTH = 256
const DEFAULT_IPC_MAX_DEPTH = 16

const validateIpcId = (value: unknown, maxIdLength: number, fieldName: string): ValidationResult<string> => {
  if (typeof value !== 'string' || value.length === 0 || value.length > maxIdLength) {
    return { ok: false, error: `${fieldName} must be a non-empty string (<= ${maxIdLength} chars)`, path: '[1]' }
  }
  if (CONTROL_CHAR_RXP.test(value)) {
    return { ok: false, error: `${fieldName} contains control characters`, path: '[1]' }
  }
  return { ok: true, value }
}

export const parseIpcMessagePayload = (
  raw: unknown,
  options: IpcFrameOptions = {}
): ValidationResult<IpcMessagePayload> => {
  const maxPathDepth = options.maxPathDepth ?? DEFAULT_IPC_MAX_PATH_DEPTH
  const maxArgs = options.maxArgs ?? DEFAULT_IPC_MAX_ARGS
  const maxIdLength = options.maxIdLength ?? DEFAULT_IPC_MAX_ID_LENGTH
  const maxDepth = options.maxDepth ?? DEFAULT_IPC_MAX_DEPTH

  if (!Array.isArray(raw)) {
    return { ok: false, error: 'IPC payload must be a JSON array tuple', path: '$' }
  }
  if (raw.length < 3 || raw.length > 5) {
    return { ok: false, error: `IPC tuple length must be 3..5, got ${raw.length}`, path: '$' }
  }

  const callType = raw[0]
  if (
    callType !== IPC_CALL_TYPES.REQUEST &&
    callType !== IPC_CALL_TYPES.RESPONSE &&
    callType !== IPC_CALL_TYPES.CALLBACK_REQUEST &&
    callType !== IPC_CALL_TYPES.CALLBACK_RESPONSE
  ) {
    return { ok: false, error: `unknown IPC call type: ${String(callType)}`, path: '[0]' }
  }

  const idRes = validateIpcId(raw[1], maxIdLength, callType === IPC_CALL_TYPES.CALLBACK_REQUEST ? 'callbackName' : 'eventName')
  if (!idRes.ok) return idRes

  if (callType === IPC_CALL_TYPES.REQUEST) {
    if (raw.length !== 5) {
      return { ok: false, error: `REQUEST tuple must have length 5, got ${raw.length}`, path: '$' }
    }
    const callPath = raw[2]
    const args = raw[3]
    const callbacks = raw[4]

    if (!Array.isArray(callPath) || callPath.length === 0 || callPath.length > maxPathDepth) {
      return { ok: false, error: `REQUEST path must be an array of 1..${maxPathDepth} segments`, path: '[2]' }
    }
    for (let i = 0; i < callPath.length; i++) {
      const segment = callPath[i]
      if (typeof segment !== 'string' || !SAFE_IPC_SEGMENT_RXP.test(segment)) {
        return { ok: false, error: `invalid IPC method segment "${String(segment)}"`, path: `[2][${i}]` }
      }
      if (FORBIDDEN_IPC_PATH_SEGMENTS.has(segment)) {
        return { ok: false, error: `forbidden prototype-chain segment "${segment}"`, path: `[2][${i}]` }
      }
    }

    if (!Array.isArray(args) || args.length > maxArgs) {
      return { ok: false, error: `REQUEST args must be an array of <= ${maxArgs} items`, path: '[3]' }
    }
    const argsIssue = hasUnsafeJsonStructure(args, maxDepth, 0, '[3]')
    if (argsIssue) return { ok: false, error: argsIssue, path: '[3]' }

    if (!Array.isArray(callbacks) || callbacks.length > args.length) {
      return { ok: false, error: 'REQUEST callbacks must be an array of valid arg indexes', path: '[4]' }
    }
    const seenIdx = new Set<number>()
    for (let i = 0; i < callbacks.length; i++) {
      const idx = callbacks[i]
      if (typeof idx !== 'number' || !Number.isInteger(idx) || idx < 0 || idx >= args.length) {
        return { ok: false, error: `callback index out of bounds: ${String(idx)}`, path: `[4][${i}]` }
      }
      if (seenIdx.has(idx)) {
        return { ok: false, error: `duplicate callback index: ${idx}`, path: `[4][${i}]` }
      }
      seenIdx.add(idx)
    }

    return {
      ok: true,
      value: [IPC_CALL_TYPES.REQUEST, idRes.value, callPath as string[], args, callbacks as number[]],
    }
  }

  if (callType === IPC_CALL_TYPES.CALLBACK_REQUEST) {
    if (raw.length !== 3) {
      return { ok: false, error: `CALLBACK_REQUEST tuple must have length 3, got ${raw.length}`, path: '$' }
    }
    const args = raw[2]
    if (!Array.isArray(args) || args.length > maxArgs) {
      return { ok: false, error: `CALLBACK_REQUEST args must be an array of <= ${maxArgs} items`, path: '[2]' }
    }
    const argsIssue = hasUnsafeJsonStructure(args, maxDepth, 0, '[2]')
    if (argsIssue) return { ok: false, error: argsIssue, path: '[2]' }
    return {
      ok: true,
      value: [IPC_CALL_TYPES.CALLBACK_REQUEST, idRes.value, args],
    }
  }

  // RESPONSE (1) or CALLBACK_RESPONSE (3)
  if (raw.length !== 3 && raw.length !== 4) {
    return { ok: false, error: `RESPONSE tuple must have length 3 or 4, got ${raw.length}`, path: '$' }
  }
  const errPayload = raw[2]
  if (errPayload === null) {
    if (raw.length === 4) {
      const dataIssue = hasUnsafeJsonStructure(raw[3], maxDepth, 0, '[3]')
      if (dataIssue) return { ok: false, error: dataIssue, path: '[3]' }
      return { ok: true, value: [callType, idRes.value, null, raw[3]] }
    }
    return { ok: true, value: [callType, idRes.value, null] }
  }
  if (!isPlainObject(errPayload) || typeof errPayload.message !== 'string') {
    return { ok: false, error: 'RESPONSE error must be null or { message: string, stack?: string }', path: '[2]' }
  }
  if (errPayload.stack !== undefined && typeof errPayload.stack !== 'string') {
    return { ok: false, error: 'RESPONSE error.stack must be a string when present', path: '[2].stack' }
  }
  const normalizedErr: IpcResponseError =
    errPayload.stack !== undefined
      ? { message: errPayload.message, stack: errPayload.stack }
      : { message: errPayload.message }
  return { ok: true, value: [callType, idRes.value, normalizedErr] }
}

export const parseRawIpcJsonFrame = (
  rawText: string,
  options: IpcFrameOptions = {}
): ValidationResult<IpcMessagePayload> => {
  const maxBytes = options.maxBytes ?? DEFAULT_IPC_MAX_BYTES
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return { ok: false, error: 'raw IPC frame must be a non-empty string', path: '$' }
  }
  const byteLength = Buffer.byteLength(rawText, 'utf8')
  if (byteLength > maxBytes) {
    return { ok: false, error: `IPC frame size ${byteLength} exceeds max ${maxBytes} bytes`, path: '$' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (err) {
    return { ok: false, error: `malformed JSON frame: ${err instanceof Error ? err.message : String(err)}`, path: '$' }
  }
  return parseIpcMessagePayload(parsed, options)
}

// ---------------------------------------------------------------------------
// Boundary 2: Upstream Music Source URL Responses
// ---------------------------------------------------------------------------

export interface UpstreamMusicUrlOptions {
  allowFileProtocol?: boolean
  allowRelativePath?: boolean
  virtualProtocol?: string
  maxLength?: number
}

const DEFAULT_MAX_URL_LENGTH = 4096

export const parseUpstreamMusicUrl = (
  raw: unknown,
  options: UpstreamMusicUrlOptions = {}
): ValidationResult<string> => {
  const maxLength = options.maxLength ?? DEFAULT_MAX_URL_LENGTH
  const virtualProtocol = options.virtualProtocol ?? VIRTUAL_PROTOCOL

  if (typeof raw !== 'string') {
    return { ok: false, error: 'music URL must be a string', path: 'url' }
  }
  const url = raw.trim()
  if (url.length === 0) {
    return { ok: false, error: 'music URL is empty', path: 'url' }
  }
  if (url.length > maxLength) {
    return { ok: false, error: `music URL exceeds max length (${maxLength})`, path: 'url' }
  }
  if (CONTROL_CHAR_RXP.test(url) || WHITESPACE_RXP.test(url)) {
    return { ok: false, error: 'music URL contains control characters or whitespace', path: 'url' }
  }
  if (url.startsWith('//')) {
    return { ok: false, error: 'protocol-relative music URL is not allowed', path: 'url' }
  }
  if (virtualProtocol && url.startsWith(virtualProtocol)) {
    if (url.length <= virtualProtocol.length) {
      return { ok: false, error: 'virtual protocol URL is missing path', path: 'url' }
    }
    return { ok: true, value: url }
  }
  if (options.allowRelativePath && SAFE_RELATIVE_URL_RXP.test(url)) {
    return { ok: true, value: url }
  }

  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { ok: false, error: 'music URL is not a valid URL', path: 'url' }
  }

  const protocol = parsed.protocol.toLowerCase()
  if (protocol === 'http:' || protocol === 'https:') {
    if (!parsed.hostname) {
      return { ok: false, error: 'HTTP(S) music URL is missing hostname', path: 'url' }
    }
    return { ok: true, value: url }
  }
  if (protocol === 'file:' && options.allowFileProtocol) {
    return { ok: true, value: url }
  }

  return { ok: false, error: `disallowed music URL protocol: ${protocol}`, path: 'url' }
}

export interface ValidatedMusicUrlResponse {
  url: string
  quality: string
  contentVersion?: string
  version?: string
  versionId?: string
}

export interface UpstreamMusicUrlResponseOptions extends UpstreamMusicUrlOptions {
  fallbackQuality?: string
  allowedQualities?: ReadonlySet<string>
}

export const parseUpstreamMusicUrlResponse = (
  raw: unknown,
  options: UpstreamMusicUrlResponseOptions = {}
): ValidationResult<ValidatedMusicUrlResponse> => {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'music URL response must be a plain object', path: '$' }
  }
  const urlRes = parseUpstreamMusicUrl(raw.url, options)
  if (!urlRes.ok) return urlRes

  const rawQuality = raw.quality ?? options.fallbackQuality
  if (typeof rawQuality !== 'string' || !SAFE_QUALITY_RXP.test(rawQuality)) {
    return { ok: false, error: `invalid music quality token: ${String(rawQuality)}`, path: 'quality' }
  }
  if (options.allowedQualities && !options.allowedQualities.has(rawQuality)) {
    return { ok: false, error: `unsupported music quality: ${rawQuality}`, path: 'quality' }
  }

  const validated: ValidatedMusicUrlResponse = {
    url: urlRes.value,
    quality: rawQuality,
  }
  for (const metaField of ['contentVersion', 'version', 'versionId'] as const) {
    const val = raw[metaField]
    if (typeof val === 'string' && val.length > 0 && val.length <= 256 && !CONTROL_CHAR_RXP.test(val)) {
      validated[metaField] = val
    }
  }
  return { ok: true, value: validated }
}

// ---------------------------------------------------------------------------
// Boundary 3: Persisted JSON State & Settings
// ---------------------------------------------------------------------------

export interface PersistedSettingsValidationResult {
  sanitized: Record<string, unknown>
  droppedKeys: string[]
}

export interface PersistedSettingsOptions {
  maxKeys?: number
  maxDepth?: number
}

const DEFAULT_SETTINGS_MAX_KEYS = 512
const DEFAULT_SETTINGS_MAX_DEPTH = 8

const sanitizeJsonValue = (value: unknown, maxDepth: number, depth = 0): { valid: true; value: unknown } | { valid: false } => {
  if (depth > maxDepth) return { valid: false }
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return { valid: true, value }
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { valid: true, value } : { valid: false }
  }
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (const item of value) {
      const res = sanitizeJsonValue(item, maxDepth, depth + 1)
      if (!res.valid) return { valid: false }
      out.push(res.value)
    }
    return { valid: true, value: out }
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      if (isForbiddenKey(key)) continue
      const res = sanitizeJsonValue(value[key], maxDepth, depth + 1)
      if (!res.valid) return { valid: false }
      out[key] = res.value
    }
    return { valid: true, value: out }
  }
  return { valid: false }
}

export const parsePersistedSettings = (
  raw: unknown,
  options: PersistedSettingsOptions = {}
): ValidationResult<PersistedSettingsValidationResult> => {
  const maxKeys = options.maxKeys ?? DEFAULT_SETTINGS_MAX_KEYS
  const maxDepth = options.maxDepth ?? DEFAULT_SETTINGS_MAX_DEPTH

  if (!isPlainObject(raw)) {
    return { ok: false, error: 'persisted settings must be a plain JSON object', path: '$' }
  }
  const keys = Object.keys(raw)
  if (keys.length > maxKeys) {
    return { ok: false, error: `persisted settings exceeds max key count (${maxKeys})`, path: '$' }
  }

  const sanitized: Record<string, unknown> = {}
  const droppedKeys: string[] = []
  for (const key of keys) {
    if (isForbiddenKey(key) || key.length === 0 || key.length > 256 || CONTROL_CHAR_RXP.test(key)) {
      droppedKeys.push(key)
      continue
    }
    const res = sanitizeJsonValue(raw[key], maxDepth, 1)
    if (!res.valid) {
      droppedKeys.push(key)
      continue
    }
    sanitized[key] = res.value
  }
  return { ok: true, value: { sanitized, droppedKeys } }
}

export interface PersistedSourceStats {
  attempts: number
  successes: number
  failures: number
  interruptions: number
  canceled: number
  consecutiveFailures?: number
  recentAttempts?: number
  recentSuccesses?: number
  recentFailures?: number
  recentInterruptions?: number
  recentLastStatsAt?: number
  latencySamples: number
  latencyTotalMs: number
  latencySamplesMs?: number[]
  lastAttemptAt: number
  lastStatsAt?: number
  cooldownUntil: number
}

const NUMERIC_SOURCE_STAT_KEYS = [
  'attempts',
  'successes',
  'failures',
  'interruptions',
  'canceled',
  'consecutiveFailures',
  'recentAttempts',
  'recentSuccesses',
  'recentFailures',
  'recentInterruptions',
  'recentLastStatsAt',
  'latencySamples',
  'latencyTotalMs',
  'lastAttemptAt',
  'lastStatsAt',
  'cooldownUntil',
] as const

const OPTIONAL_SOURCE_STAT_KEYS: ReadonlySet<string> = new Set<string>([
  'consecutiveFailures',
  'recentAttempts',
  'recentSuccesses',
  'recentFailures',
  'recentInterruptions',
  'recentLastStatsAt',
  'lastStatsAt',
  'latencySamplesMs',
])

const ALLOWED_SOURCE_STAT_KEYS: ReadonlySet<string> = new Set<string>([
  ...NUMERIC_SOURCE_STAT_KEYS,
  'latencySamplesMs',
])

export const parsePersistedSourceScores = (
  raw: unknown,
  options: { maxEntries?: number; maxLatencySamples?: number } = {}
): ValidationResult<{ entries: Record<string, PersistedSourceStats>; droppedKeys: string[] }> => {
  const maxEntries = options.maxEntries ?? 5000
  const maxLatencySamples = options.maxLatencySamples ?? 64

  if (!isPlainObject(raw)) {
    return { ok: false, error: 'persisted source scores must be a plain JSON object', path: '$' }
  }

  const entries: Record<string, PersistedSourceStats> = {}
  const droppedKeys: string[] = []
  let accepted = 0

  for (const key of Object.keys(raw)) {
    if (accepted >= maxEntries) {
      droppedKeys.push(key)
      continue
    }
    if (isForbiddenKey(key) || key.length === 0 || key.length > 512 || CONTROL_CHAR_RXP.test(key)) {
      droppedKeys.push(key)
      continue
    }
    const item = raw[key]
    if (!isPlainObject(item)) {
      droppedKeys.push(key)
      continue
    }

    let valid = true
    for (const [field, val] of Object.entries(item)) {
      if (isForbiddenKey(field) || !ALLOWED_SOURCE_STAT_KEYS.has(field)) {
        valid = false
        break
      }
      if (val === undefined && OPTIONAL_SOURCE_STAT_KEYS.has(field)) continue
      if (field === 'latencySamplesMs') {
        if (!Array.isArray(val) || val.some((v) => !isFiniteNonNegative(v))) {
          valid = false
          break
        }
      } else if (!isFiniteNonNegative(val)) {
        valid = false
        break
      }
    }
    if (!valid) {
      droppedKeys.push(key)
      continue
    }

    const samples = Array.isArray(item.latencySamplesMs)
      ? (item.latencySamplesMs as number[]).slice(-maxLatencySamples)
      : undefined
    const entry: PersistedSourceStats = {
      attempts: typeof item.attempts === 'number' ? item.attempts : 0,
      successes: typeof item.successes === 'number' ? item.successes : 0,
      failures: typeof item.failures === 'number' ? item.failures : 0,
      interruptions: typeof item.interruptions === 'number' ? item.interruptions : 0,
      canceled: typeof item.canceled === 'number' ? item.canceled : 0,
      latencySamples: typeof item.latencySamples === 'number' ? item.latencySamples : 0,
      latencyTotalMs: typeof item.latencyTotalMs === 'number' ? item.latencyTotalMs : 0,
      latencySamplesMs: samples,
      lastAttemptAt: typeof item.lastAttemptAt === 'number' ? item.lastAttemptAt : 0,
      cooldownUntil: typeof item.cooldownUntil === 'number' ? item.cooldownUntil : 0,
    }
    if (typeof item.consecutiveFailures === 'number') entry.consecutiveFailures = item.consecutiveFailures
    if (typeof item.recentAttempts === 'number') entry.recentAttempts = item.recentAttempts
    if (typeof item.recentSuccesses === 'number') entry.recentSuccesses = item.recentSuccesses
    if (typeof item.recentFailures === 'number') entry.recentFailures = item.recentFailures
    if (typeof item.recentInterruptions === 'number') entry.recentInterruptions = item.recentInterruptions
    if (typeof item.recentLastStatsAt === 'number') entry.recentLastStatsAt = item.recentLastStatsAt
    if (typeof item.lastStatsAt === 'number') entry.lastStatsAt = item.lastStatsAt
    entries[key] = entry
    accepted++
  }

  return { ok: true, value: { entries, droppedKeys } }
}

export interface PersistedTrackCacheBundle {
  trackKey: string
  musicId: string
  name: string
  singer: string
  source: string
  quality: string
  audioKeys: string[]
  playUrlKeys: string[]
  coverUrl?: string
  hasLyric: boolean
  hotComments?: AnyListen.IPCResource.MusicCommentResult
  hotCommentsAggregated?: boolean
  createdAt: number
  lastAccess: number
}

const toSafeStringArray = (value: unknown, maxItems = 128, maxItemLen = 512): string[] => {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value) {
    if (out.length >= maxItems) break
    if (typeof item === 'string' && item.length > 0 && item.length <= maxItemLen && !CONTROL_CHAR_RXP.test(item)) {
      out.push(item)
    }
  }
  return out
}

export const parsePersistedTrackCacheBundles = (
  raw: unknown,
  options: { maxEntries?: number } = {}
): ValidationResult<{ entries: Record<string, PersistedTrackCacheBundle>; droppedKeys: string[] }> => {
  const maxEntries = options.maxEntries ?? 20_000
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'persisted track cache bundles must be a plain JSON object', path: '$' }
  }

  const entries: Record<string, PersistedTrackCacheBundle> = {}
  const droppedKeys: string[] = []
  let accepted = 0

  for (const key of Object.keys(raw)) {
    if (accepted >= maxEntries) {
      droppedKeys.push(key)
      continue
    }
    if (isForbiddenKey(key) || key.length === 0 || key.length > 512 || CONTROL_CHAR_RXP.test(key)) {
      droppedKeys.push(key)
      continue
    }
    const item = raw[key]
    if (!isPlainObject(item) || typeof item.trackKey !== 'string' || item.trackKey.trim().length === 0) {
      droppedKeys.push(key)
      continue
    }
    if (CONTROL_CHAR_RXP.test(item.trackKey) || item.trackKey.length > 512) {
      droppedKeys.push(key)
      continue
    }
    if (!isFiniteNonNegative(item.createdAt) || !isFiniteNonNegative(item.lastAccess)) {
      droppedKeys.push(key)
      continue
    }

    let coverUrl: string | undefined
    if (typeof item.coverUrl === 'string' && item.coverUrl.trim().length > 0) {
      const urlRes = parseUpstreamMusicUrl(item.coverUrl, { allowFileProtocol: true, allowRelativePath: true })
      if (urlRes.ok) coverUrl = urlRes.value
    }

    let hotComments: AnyListen.IPCResource.MusicCommentResult | undefined
    if (isPlainObject(item.hotComments) && Array.isArray(item.hotComments.list)) {
      const safeComments = sanitizeJsonValue(item.hotComments, 6, 0)
      if (safeComments.valid) {
        hotComments = safeComments.value as AnyListen.IPCResource.MusicCommentResult
      }
    }

    entries[key] = {
      trackKey: item.trackKey,
      musicId: typeof item.musicId === 'string' ? item.musicId.slice(0, 256) : '',
      name: typeof item.name === 'string' ? item.name.slice(0, 512) : '',
      singer: typeof item.singer === 'string' ? item.singer.slice(0, 512) : '',
      source: typeof item.source === 'string' ? item.source.slice(0, 64) : '',
      quality: typeof item.quality === 'string' && SAFE_QUALITY_RXP.test(item.quality) ? item.quality : '',
      audioKeys: toSafeStringArray(item.audioKeys),
      playUrlKeys: toSafeStringArray(item.playUrlKeys),
      coverUrl,
      hasLyric: Boolean(item.hasLyric),
      hotComments,
      hotCommentsAggregated: typeof item.hotCommentsAggregated === 'boolean' ? item.hotCommentsAggregated : undefined,
      createdAt: item.createdAt,
      lastAccess: item.lastAccess,
    }
    accepted++
  }

  return { ok: true, value: { entries, droppedKeys } }
}
