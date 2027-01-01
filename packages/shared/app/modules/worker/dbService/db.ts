import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import path from 'node:path'

import { LIST_IDS, STORE_NAMES } from '@koda/common/constants'
import { getDefaultAutoBackupPath, removeDB } from '@koda/nodejs/tools'
import Database from 'better-sqlite3'

import { initBackupPath, initBackupTask } from './backupTask'
import {
  APP_DB_NAME,
  APP_DB_SCHEMA_SQL,
  CACHE_DB_NAME,
  CACHE_DB_SCHEMA_SQL,
  DB_CACHE_TTL_MS,
  DB_SCHEMA_VERSION,
  DEFAULT_ACCOUNT_ID,
} from './tables'

const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000
const ACCOUNT_ID_REGEX = /^[a-zA-Z0-9_-]{3,64}$/

let appDb: Database.Database | null = null
let cacheDb: Database.Database | null = null
let pruneTimer: ReturnType<typeof setInterval> | null = null
let exitHookRegistered = false
let appWriteGeneration = 0

const accountContext = new AsyncLocalStorage<string>()
const statementCache = new WeakMap<Database.Database, Map<string, Database.Statement>>()
const initializedAccounts = new WeakMap<Database.Database, Set<string>>()
const accountStateStores = new WeakMap<Database.Database, Map<string, Map<symbol, unknown>>>()
const loadedSoBindings = new Map<string, unknown>()

const resolveNativeBindingOption = (nativeBindingPath: string): string => {
  if (!nativeBindingPath.endsWith('.so')) return nativeBindingPath
  let cached = loadedSoBindings.get(nativeBindingPath)
  if (!cached) {
    const mod = { exports: {} }
    process.dlopen(mod, nativeBindingPath)
    cached = mod.exports
    loadedSoBindings.set(nativeBindingPath, cached)
  }
  return cached as string
}

const applyStandardPragmas = (database: Database.Database): void => {
  database.pragma('journal_mode = WAL')
  database.pragma('busy_timeout = 5000')
  database.pragma('foreign_keys = ON')
  database.pragma('synchronous = NORMAL')
}

const readUserVersion = (database: Database.Database): number => {
  const result = database.pragma('user_version', { simple: true })
  return typeof result === 'number' ? result : Number(result) || 0
}

const readDataVersion = (database: Database.Database): number => {
  const result = database.pragma('data_version', { simple: true })
  return typeof result === 'number' ? result : Number(result) || 0
}

const runQuickCheck = (database: Database.Database): boolean => {
  try {
    const row = database.prepare<[], { quick_check: string }>('PRAGMA quick_check(1)').get()
    return row?.quick_check === 'ok'
  } catch {
    return false
  }
}

const unlinkDbFiles = (databasePath: string): void => {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(`${databasePath}${suffix}`)
    } catch {
      // Ignore missing files.
    }
  }
}

export const prepareCached = <P extends object | unknown[] = [], R = unknown>(
  database: Database.Database,
  sql: string
): Database.Statement<P extends unknown[] ? P : [P], R> => {
  let cache = statementCache.get(database)
  if (!cache) {
    cache = new Map()
    statementCache.set(database, cache)
  }
  let stmt = cache.get(sql)
  if (!stmt) {
    stmt = database.prepare(sql)
    cache.set(sql, stmt)
  }
  return stmt as Database.Statement<P extends unknown[] ? P : [P], R>
}

export const markAppDbMutated = (): void => {
  appWriteGeneration += 1
}

export const getAppDbChangeToken = (): string => {
  if (!appDb) return '0:0'
  return `${readDataVersion(appDb)}:${appWriteGeneration}`
}

const ensureAccountInitialized = (database: Database.Database, accountId: string): void => {
  let seen = initializedAccounts.get(database)
  if (!seen) {
    seen = new Set<string>()
    initializedAccounts.set(database, seen)
  }
  if (seen.has(accountId)) return

  const now = Date.now()
  const insertPlaylist = prepareCached<
    {
      account_id: string
      id: string
      name: string
      sort_order: number
      now: number
    },
    unknown
  >(
    database,
    `INSERT OR IGNORE INTO "playlists" (
      "account_id", "id", "kind", "parent_id", "name", "description", "cover_url",
      "sort_order", "play_count", "sync_json", "created_at", "updated_at"
    ) VALUES (
      @account_id, @id, 'system', NULL, @name, '', NULL,
      @sort_order, 0, NULL, @now, @now
    )`
  )
  const insertPlayerState = prepareCached<{ account_id: string; now: number }, unknown>(
    database,
    `INSERT OR IGNORE INTO "player_state" (
      "account_id", "current_item_id", "current_track_key", "origin_json", "shuffle_order_json",
      "position_ms", "duration_ms", "history_index", "last_track_key", "is_linked_list",
      "total_play_count", "total_listen_sec", "updated_at"
    ) VALUES (
      @account_id, NULL, NULL, NULL, NULL,
      0, 0, -1, NULL, 1,
      0, 0, @now
    )`
  )

  database.transaction(() => {
    insertPlaylist.run({ account_id: accountId, id: LIST_IDS.DEFAULT, name: 'default', sort_order: 0, now })
    insertPlaylist.run({ account_id: accountId, id: LIST_IDS.LOVE, name: 'love', sort_order: 1024, now })
    insertPlaylist.run({ account_id: accountId, id: LIST_IDS.LAST_PLAYED, name: 'last_played', sort_order: 2048, now })
    insertPlayerState.run({ account_id: accountId, now })
  })()

  seen.add(accountId)
}

const openAppDatabase = (
  databasePath: string,
  nativeBinding: string
): { database: Database.Database; existed: boolean } | null => {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  const existed = fs.existsSync(databasePath)
  const bindingOpt = resolveNativeBindingOption(nativeBinding)

  let database: Database.Database
  try {
    database = new Database(databasePath, { nativeBinding: bindingOpt })
  } catch {
    return null
  }

  try {
    applyStandardPragmas(database)
    const version = readUserVersion(database)
    if (version === 0) {
      const tableRow = database
        .prepare<[], { count: number }>(
          `SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
        )
        .get()
      if ((tableRow?.count ?? 0) > 0) {
        // Pre-v1 legacy database without user_version: let host back up & recreate cleanly.
        database.close()
        return null
      }
      database.transaction(() => {
        database.exec(APP_DB_SCHEMA_SQL)
        database.pragma(`user_version = ${DB_SCHEMA_VERSION}`)
      })()
      ensureAccountInitialized(database, DEFAULT_ACCOUNT_ID)
      return { database, existed: false }
    }

    if (version !== DB_SCHEMA_VERSION || !runQuickCheck(database)) {
      database.close()
      return null
    }

    ensureAccountInitialized(database, DEFAULT_ACCOUNT_ID)
    database.exec('PRAGMA optimize;')
    return { database, existed }
  } catch {
    try {
      database.close()
    } catch {}
    return null
  }
}

const openCacheDatabase = (databasePath: string, nativeBinding: string): Database.Database => {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  const bindingOpt = resolveNativeBindingOption(nativeBinding)

  const createFresh = (): Database.Database => {
    unlinkDbFiles(databasePath)
    const fresh = new Database(databasePath, { nativeBinding: bindingOpt })
    applyStandardPragmas(fresh)
    fresh.transaction(() => {
      fresh.exec(CACHE_DB_SCHEMA_SQL)
      fresh.pragma(`user_version = ${DB_SCHEMA_VERSION}`)
    })()
    return fresh
  }

  if (!fs.existsSync(databasePath)) {
    return createFresh()
  }

  let database: Database.Database | null = null
  try {
    database = new Database(databasePath, { nativeBinding: bindingOpt })
    applyStandardPragmas(database)
    const version = readUserVersion(database)
    if (version !== DB_SCHEMA_VERSION || !runQuickCheck(database)) {
      database.close()
      return createFresh()
    }
    database.exec('PRAGMA optimize;')
    return database
  } catch {
    try {
      database?.close()
    } catch {}
    return createFresh()
  }
}

export const pruneExpiredCache = (database: Database.Database | null = cacheDb, now = Date.now()): void => {
  if (!database) return
  const cutoff = now - DB_CACHE_TTL_MS
  prepareCached<[number], unknown>(database, 'DELETE FROM "music_url_cache" WHERE "updated_at" < ?').run(cutoff)
  prepareCached<[number], unknown>(
    database,
    'DELETE FROM "music_url_cache" WHERE "expires_at" IS NOT NULL AND "expires_at" < ?'
  ).run(now)
  prepareCached<[number], unknown>(database, 'DELETE FROM "cached_lyrics" WHERE "last_access_at" < ?').run(cutoff)
  prepareCached<[number], unknown>(database, 'DELETE FROM "track_cache_meta" WHERE "last_access_at" < ?').run(cutoff)
  prepareCached<[number], unknown>(database, 'DELETE FROM "track_hot_comments" WHERE "last_access_at" < ?').run(cutoff)
  prepareCached<[number], unknown>(database, 'DELETE FROM "roam_graph_cache" WHERE "expires_at" < ?').run(now)
  prepareCached<[number], unknown>(database, 'DELETE FROM "catalog_snapshots" WHERE "expires_at" < ?').run(now)
}

export const getCurrentAccountId = (): string => {
  return accountContext.getStore() ?? DEFAULT_ACCOUNT_ID
}

export const validateAccountId = (accountId: string): string => {
  const trimmed = accountId.trim()
  if (trimmed === DEFAULT_ACCOUNT_ID) return DEFAULT_ACCOUNT_ID
  if (!ACCOUNT_ID_REGEX.test(trimmed)) {
    throw new Error(`Invalid accountId: ${accountId}`)
  }
  return trimmed
}

export const runWithAccount = async <T>(accountId: string, fn: () => T | Promise<T>): Promise<T> => {
  const validId = validateAccountId(accountId)
  if (appDb) ensureAccountInitialized(appDb, validId)
  return accountContext.run(validId, fn)
}

export const runWithAccountSync = <T>(accountId: string, fn: () => T): T => {
  const validId = validateAccountId(accountId)
  if (appDb) ensureAccountInitialized(appDb, validId)
  return accountContext.run(validId, fn)
}

/**
 * Strict Account-Scoped DAL wrapper.
 * Automatically validates that every SQL query targeting an account-owned table binds `@account_id`
 * and injects the active `accountId` into named parameters so cross-account leaks are structurally impossible.
 */
export class AccountScopedDb {
  readonly accountId: string
  readonly db: Database.Database

  constructor(database: Database.Database, accountId: string) {
    this.db = database
    this.accountId = accountId
    ensureAccountInitialized(database, accountId)
  }

  private assertScopedSql(sql: string): void {
    if (!sql.includes('@account_id')) {
      throw new Error(`AccountScopedDb query must bind @account_id: ${sql.slice(0, 120)}`)
    }
  }

  private bindParams(params?: Record<string, unknown>): Record<string, unknown> {
    if (!params) return { account_id: this.accountId }
    return { ...params, account_id: this.accountId }
  }

  get<R = unknown>(sql: string, params?: Record<string, unknown>): R | undefined {
    this.assertScopedSql(sql)
    return prepareCached<Record<string, unknown>, R>(this.db, sql).get(this.bindParams(params))
  }

  all<R = unknown>(sql: string, params?: Record<string, unknown>): R[] {
    this.assertScopedSql(sql)
    return prepareCached<Record<string, unknown>, R>(this.db, sql).all(this.bindParams(params))
  }

  run(sql: string, params?: Record<string, unknown>): Database.RunResult {
    this.assertScopedSql(sql)
    const result = prepareCached<Record<string, unknown>, unknown>(this.db, sql).run(this.bindParams(params))
    if (result.changes > 0) markAppDbMutated()
    return result
  }

  transaction<T>(fn: () => T): T {
    return this.db.transaction(fn)()
  }
}

export const getDB = (): Database.Database => {
  if (!appDb) throw new Error('App database not initialized')
  return appDb
}

export const getCacheDB = (): Database.Database => {
  if (!cacheDb) throw new Error('Cache database not initialized')
  return cacheDb
}

export const getSharedDB = (): Database.Database => {
  return getCacheDB()
}

export const getAccountDb = (explicitAccountId?: string): AccountScopedDb => {
  const database = getDB()
  const accountId = explicitAccountId ? validateAccountId(explicitAccountId) : getCurrentAccountId()
  return new AccountScopedDb(database, accountId)
}

export const dbPrepare = <P extends object | unknown[] = [], R = unknown>(sql: string) => {
  return prepareCached<P, R>(getDB(), sql)
}

export const dbPrepareCache = <P extends object | unknown[] = [], R = unknown>(sql: string) => {
  return prepareCached<P, R>(getCacheDB(), sql)
}

export const dbPrepareShared = dbPrepareCache

export const getDbScopedState = <T>(key: symbol, initState: () => T): T => {
  const database = getDB()
  const accountId = getCurrentAccountId()
  let byAccount = accountStateStores.get(database)
  if (!byAccount) {
    byAccount = new Map()
    accountStateStores.set(database, byAccount)
  }
  let store = byAccount.get(accountId)
  if (!store) {
    store = new Map()
    byAccount.set(accountId, store)
  }
  if (!store.has(key)) {
    const state = initState()
    store.set(key, state)
    return state
  }
  return store.get(key) as T
}

export const clearDbScopedState = (accountId?: string): void => {
  if (!appDb) return
  const byAccount = accountStateStores.get(appDb)
  if (!byAccount) return
  if (accountId) byAccount.delete(accountId)
  else byAccount.clear()
}

export const backupDB = async (dataPath: string, nativeBindingPath: string, backupPath: string): Promise<void> => {
  const databasePath = path.join(dataPath, APP_DB_NAME)
  const nativeBinding = path.isAbsolute(nativeBindingPath) ? nativeBindingPath : path.join(__dirname, nativeBindingPath)
  if (fs.existsSync(databasePath)) {
    const targetDb = new Database(databasePath, { nativeBinding: resolveNativeBindingOption(nativeBinding) })
    try {
      await targetDb.backup(backupPath)
    } finally {
      targetDb.close()
    }
  }
  await removeDB(dataPath)
}

const readPersistedBackupPath = (database: Database.Database): string => {
  try {
    const row = prepareCached<[string, string, string], { value_json: string }>(
      database,
      `SELECT "value_json" FROM "account_kv"
       WHERE "account_id" = ? AND "namespace" = ? AND "key" = ?`
    ).get(DEFAULT_ACCOUNT_ID, STORE_NAMES.APP_SETTINGS, 'setting')
    if (!row) return ''
    const parsed = JSON.parse(row.value_json) as Record<string, unknown> | null
    const configured = parsed?.['backup.backupPath']
    return typeof configured === 'string' ? configured.trim() : ''
  } catch {
    return ''
  }
}

export const init = async (
  dataPath: string,
  nativeBindingPath: string,
  _machineId: string,
  backupPath?: string,
  cachePath?: string
): Promise<boolean | null> => {
  closeAllDBs()

  const nativeBinding = path.isAbsolute(nativeBindingPath) ? nativeBindingPath : path.join(__dirname, nativeBindingPath)
  const appDbPath = path.join(dataPath, APP_DB_NAME)
  const cacheDbPath = path.join(cachePath || dataPath, CACHE_DB_NAME)

  const opened = openAppDatabase(appDbPath, nativeBinding)
  if (!opened) {
    return null
  }
  appDb = opened.database
  cacheDb = openCacheDatabase(cacheDbPath, nativeBinding)
  appWriteGeneration = 0

  const effectiveBackupPath = backupPath?.trim() || readPersistedBackupPath(appDb)
  initBackupPath(getDefaultAutoBackupPath(dataPath), effectiveBackupPath)
  await initBackupTask(appDb)
  pruneExpiredCache(cacheDb)

  if (pruneTimer) {
    clearInterval(pruneTimer)
  }
  pruneTimer = setInterval(() => {
    try {
      pruneExpiredCache(cacheDb)
    } catch {
      // Best-effort periodic cache prune
    }
  }, PRUNE_INTERVAL_MS)
  pruneTimer.unref()

  if (!exitHookRegistered) {
    exitHookRegistered = true
    process.on('exit', () => {
      closeAllDBs()
    })
  }
  return opened.existed
}

export const closeAllDBs = (): void => {
  if (pruneTimer) {
    clearInterval(pruneTimer)
    pruneTimer = null
  }
  if (cacheDb) {
    try {
      cacheDb.close()
    } catch {}
    cacheDb = null
  }
  if (appDb) {
    try {
      appDb.close()
    } catch {}
    appDb = null
  }
}

export const ping = (): boolean => {
  if (!appDb || !cacheDb) throw new Error('Database not initialized')
  const appRow = prepareCached<[], { ok: number }>(appDb, 'SELECT 1 AS ok').get()
  const cacheRow = prepareCached<[], { ok: number }>(cacheDb, 'SELECT 1 AS ok').get()
  return appRow?.ok === 1 && cacheRow?.ok === 1
}
