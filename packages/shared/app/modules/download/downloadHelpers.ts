import { LIST_IDS } from '@koda/common/constants'

import { buildDownloadTrackKey } from './quality'

export const DEFAULT_MAX_CONCURRENT = 5
export const DEFAULT_RETRY_DELAY_MS = 2000
export const MAX_RETRY_DELAY_MS = 60_000
export const DEFAULT_EMIT_THROTTLE_MS = 250
export const DEFAULT_MIN_FREE_DISK_BYTES = 200 * 1024 * 1024
export const DEFAULT_FOREGROUND_DEFER_MAX_MS = 5000
export const MAX_AUTO_RETRIES = 3

/**
 * Exponential backoff delay for a 1-indexed retry attempt:
 * `baseDelayMs * 2^(retryAttempt - 1)`, capped at `max(baseDelayMs, 60s)`.
 * With the default 2s base: 2s -> 4s -> 8s.
 */
export const computeRetryDelayMs = (baseDelayMs: number, retryAttempt: number): number => {
  if (baseDelayMs <= 0 || retryAttempt <= 0) return 0
  const shift = Math.min(retryAttempt - 1, 10)
  const scaled = baseDelayMs * (1 << shift)
  return Math.min(scaled, Math.max(baseDelayMs, MAX_RETRY_DELAY_MS))
}

export const DISK_LOW_ERROR_MESSAGE = '存储空间不足，已暂停下载'
export const UNAVAILABLE_ERROR_MESSAGE = '暂无可用音源，请稍后重试'
const PLACEHOLDER_ERROR_MESSAGE = '音源返回无效占位音频，请稍后重试或切换音质'
const EMPTY_ERROR_MESSAGE = '下载文件为空，请稍后重试'
export const GENERIC_ERROR_MESSAGE = '下载失败，请稍后重试'

export type AbortReason = 'pause' | 'cancel' | 'disk_low' | 'dispose'

export interface ActiveWorker {
  key: string
  scope: string
  taskId: string
  trackKey: string
  controller: AbortController
  abortReason?: AbortReason
}

export interface DownloadAssetMissingTracker {
  isMissing: (scope: string, trackKey: string) => boolean
  clearMissing: (scope: string, trackKey: string) => void
}

export const workerKey = (scope: string, taskId: string): string => `${scope}\0${taskId}`

export const isForbiddenCollectionId = (id: string): boolean => id === LIST_IDS.DEFAULT || id === LIST_IDS.LAST_PLAYED

export const isActiveTaskStatus = (status: Koda.DownloadV2.DownloadTaskStatus): boolean =>
  status === 'queued' || status === 'resolving' || status === 'downloading'

export const toFriendlyErrorMessage = (err: unknown): string => {
  if (!(err instanceof Error)) return GENERIC_ERROR_MESSAGE
  const msg = err.message || ''
  if (/placeholder/i.test(msg)) return PLACEHOLDER_ERROR_MESSAGE
  if (/empty/i.test(msg)) return EMPTY_ERROR_MESSAGE
  if (/unavailable|暂无可用音源/i.test(msg)) return UNAVAILABLE_ERROR_MESSAGE
  return msg || GENERIC_ERROR_MESSAGE
}

export const resolveTrackMusicInfo = (
  track: Koda.Music.MusicInfo | null | undefined,
  fallback?: Koda.DownloadV2.DownloadedTrackRecord | null
): Koda.Music.MusicInfo | null => {
  if (track && typeof track === 'object' && track.id && track.meta?.source) {
    return track
  }
  if (fallback?.track && typeof fallback.track === 'object' && fallback.track.id && fallback.track.meta?.source) {
    return fallback.track
  }
  return null
}

export const resolveTrackLyricKey = (
  track: Koda.Music.MusicInfo | null | undefined,
  fallback: string
): string => (track?.id?.trim() ? track.id.trim() : fallback)

export const dedupeTracks = (
  tracks: Koda.Music.MusicInfo[]
): Array<{ trackKey: string; track: Koda.Music.MusicInfo }> => {
  const seen = new Set<string>()
  const out: Array<{ trackKey: string; track: Koda.Music.MusicInfo }> = []
  for (const track of tracks) {
    const trackKey = buildDownloadTrackKey(track)
    if (seen.has(trackKey)) continue
    seen.add(trackKey)
    out.push({ trackKey, track })
  }
  return out
}
