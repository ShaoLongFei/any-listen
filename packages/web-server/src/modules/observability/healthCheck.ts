import fsConstants from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import { extensionState } from '@any-listen/app/modules/extension/state'
import { proxyServerState } from '@any-listen/app/modules/proxyServer/state'
import { workers } from '@any-listen/app/modules/worker'

const CATALOG_EXTENSION_ID = 'online-metadata'

export type HealthStatus = 'ok' | 'degraded'

export interface HealthCheckDetail {
  status: HealthStatus
  latencyMs: number
  message?: string
  details?: Record<string, string | number | boolean | null>
}

export interface HealthCheckResult {
  status: HealthStatus
  uptimeSec: number
  timestamp: string
  checks: {
    sqlite: HealthCheckDetail
    audioCache: HealthCheckDetail
    workers: HealthCheckDetail
  }
}

export interface AudioCacheStatsSnapshot {
  entries: number
  totalBytes: number
  quotaBytes: number
}

export interface WorkerReadinessSnapshot {
  extensionWorkerReady: boolean
  catalogReady: boolean
  resourceSourceCount: number
  crashMessage: string | null
}

export interface HealthCheckDeps {
  checkSqlite?: () => Promise<boolean>
  getCacheDir?: () => string
  getCacheStats?: () => AudioCacheStatsSnapshot
  checkWorkers?: () => Promise<WorkerReadinessSnapshot>
  getUptimeSec?: () => number
  now?: () => Date
  timeoutMs?: number
}

const DEFAULT_CHECK_TIMEOUT_MS = 2_000

const withTimeout = async <T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs)
        timer.unref?.()
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const errorMessage = (err: unknown): string => {
  if (err instanceof Error) return err.message
  return typeof err === 'string' ? err : 'Unknown error'
}

const defaultCheckSqlite = async (): Promise<boolean> => {
  const dbService = workers.dbService as { ping?: () => Promise<boolean> } | undefined
  if (!dbService || typeof dbService.ping !== 'function') {
    throw new Error('SQLite worker not initialized')
  }
  return dbService.ping()
}

const defaultGetCacheDir = (): string => {
  if (proxyServerState.cacheDir) return proxyServerState.cacheDir
  const dataPath = global.anylisten?.dataPath
  return dataPath ? path.join(dataPath, 'cache', 'proxy') : ''
}

const defaultGetCacheStats = (): AudioCacheStatsSnapshot => {
  const shared = proxyServerState.sharedCache
  return {
    entries: shared.entries.size,
    totalBytes: shared.getTotalSize(),
    quotaBytes: shared.getQuotaBytes(),
  }
}

const defaultCheckWorkers = async (): Promise<WorkerReadinessSnapshot> => {
  let extensionWorkerReady = false
  try {
    const extService = workers.extensionService
    extensionWorkerReady = Boolean(extService) && extensionState.crashMessage == null
  } catch {
    extensionWorkerReady = false
  }

  const resourcesMap = extensionState.resources?.resources ?? {}
  const resourceSourceCount = Object.keys(resourcesMap).length
  const catalogReady =
    extensionWorkerReady &&
    (CATALOG_EXTENSION_ID in resourcesMap ||
      Object.values(resourcesMap).some((list) => Array.isArray(list) && list.length > 0))

  return {
    extensionWorkerReady,
    catalogReady,
    resourceSourceCount,
    crashMessage: extensionState.crashMessage,
  }
}

const runSqliteCheck = async (checkSqlite: () => Promise<boolean>, timeoutMs: number): Promise<HealthCheckDetail> => {
  const started = performance.now()
  try {
    const ok = await withTimeout(checkSqlite(), timeoutMs, 'SQLite check')
    const latencyMs = Math.round((performance.now() - started) * 100) / 100
    if (!ok) {
      return {
        status: 'degraded',
        latencyMs,
        message: 'SQLite SELECT 1 returned false',
      }
    }
    return {
      status: 'ok',
      latencyMs,
    }
  } catch (err) {
    return {
      status: 'degraded',
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
      message: errorMessage(err),
    }
  }
}

const runAudioCacheCheck = async (
  getCacheDir: () => string,
  getCacheStats: () => AudioCacheStatsSnapshot,
  timeoutMs: number
): Promise<HealthCheckDetail> => {
  const started = performance.now()
  try {
    const dir = getCacheDir()
    if (!dir) {
      return {
        status: 'degraded',
        latencyMs: Math.round((performance.now() - started) * 100) / 100,
        message: 'Audio cache directory not configured',
      }
    }
    await withTimeout(
      (async () => {
        const stat = await fs.stat(dir)
        if (!stat.isDirectory()) {
          throw new Error('Audio cache path is not a directory')
        }
        await fs.access(dir, fsConstants.constants.R_OK | fsConstants.constants.W_OK)
      })(),
      timeoutMs,
      'Audio cache check'
    )
    const stats = getCacheStats()
    const usageRatio = stats.quotaBytes > 0 ? Math.round((stats.totalBytes / stats.quotaBytes) * 10000) / 10000 : 0
    return {
      status: 'ok',
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
      details: {
        writable: true,
        entries: stats.entries,
        totalBytes: stats.totalBytes,
        quotaBytes: stats.quotaBytes,
        usageRatio,
      },
    }
  } catch (err) {
    return {
      status: 'degraded',
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
      message: errorMessage(err),
      details: {
        writable: false,
      },
    }
  }
}

const runWorkersCheck = async (
  checkWorkers: () => Promise<WorkerReadinessSnapshot>,
  timeoutMs: number
): Promise<HealthCheckDetail> => {
  const started = performance.now()
  try {
    const workerState = await withTimeout(checkWorkers(), timeoutMs, 'Worker readiness check')
    const latencyMs = Math.round((performance.now() - started) * 100) / 100
    const ok = workerState.extensionWorkerReady && workerState.catalogReady && !workerState.crashMessage
    return {
      status: ok ? 'ok' : 'degraded',
      latencyMs,
      ...(ok
        ? {}
        : {
            message:
              workerState.crashMessage ??
              (!workerState.extensionWorkerReady
                ? 'Extension worker not ready'
                : 'Catalog provider not ready'),
          }),
      details: {
        extensionWorkerReady: workerState.extensionWorkerReady,
        catalogReady: workerState.catalogReady,
        resourceSourceCount: workerState.resourceSourceCount,
        hasCrash: Boolean(workerState.crashMessage),
      },
    }
  } catch (err) {
    return {
      status: 'degraded',
      latencyMs: Math.round((performance.now() - started) * 100) / 100,
      message: errorMessage(err),
    }
  }
}

export const runHealthChecks = async (deps: HealthCheckDeps = {}): Promise<HealthCheckResult> => {
  const timeoutMs = deps.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS
  const [sqlite, audioCache, workerCheck] = await Promise.all([
    runSqliteCheck(deps.checkSqlite ?? defaultCheckSqlite, timeoutMs),
    runAudioCacheCheck(deps.getCacheDir ?? defaultGetCacheDir, deps.getCacheStats ?? defaultGetCacheStats, timeoutMs),
    runWorkersCheck(deps.checkWorkers ?? defaultCheckWorkers, timeoutMs),
  ])

  const overallStatus: HealthStatus =
    sqlite.status === 'ok' && audioCache.status === 'ok' && workerCheck.status === 'ok' ? 'ok' : 'degraded'

  const uptimeSec = Math.max(0, Math.floor(deps.getUptimeSec ? deps.getUptimeSec() : process.uptime()))
  const timestamp = (deps.now ? deps.now() : new Date()).toISOString()

  return {
    status: overallStatus,
    uptimeSec,
    timestamp,
    checks: {
      sqlite,
      audioCache,
      workers: workerCheck,
    },
  }
}
