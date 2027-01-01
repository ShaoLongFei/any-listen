import { AsyncLocalStorage } from 'node:async_hooks'
import fs from 'node:fs'
import path from 'node:path'

import { DB_NAME, LIST_IDS } from '@koda/common/constants'
import { removeDB, getDefaultAutoBackupPath } from '@koda/nodejs/tools'
import Database from 'better-sqlite3'

import { initBackupTask, initBackupPath } from './backupTask'
import migrateData from './migrate'
import tables, { DB_CACHE_TTL_MS, DB_VERSION } from './tables'
import verifyDB from './verifyDB'

const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000
const MAX_OPEN_ACCOUNT_DBS = 64
const ACCOUNT_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/

const pruneExpiredCache = (database: Database.Database) => {
  const cutoff = Date.now() - DB_CACHE_TTL_MS
  database.prepare<[number]>('DELETE FROM "main"."music_url" WHERE "time" < ?').run(cutoff)
  database.prepare<[number]>('DELETE FROM "main"."lyric" WHERE "type"=\'raw\' AND "time" < ?').run(cutoff)
}

let db: Database.Database | null = null
let pruneTimer: ReturnType<typeof setInterval> | null = null
let exitHookRegistered = false
let initDataPath = ''
let initNativeBinding = ''
let initMachineId = ''
const dbContext = new AsyncLocalStorage<Database.Database>()
const accountDbMap = new Map<string, Database.Database>()
const dbStateStores = new WeakMap<Database.Database, Map<symbol, unknown>>()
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

const initTables = (database: Database.Database) => {
  const now = Date.now()
  const defaultMetadata = `{"playCount":0,"playTime":0,"createTime":${now},"updateTime":0,"posTime":0}`
  database.exec(`
    ${Array.from(tables.values()).join('\n')}
    INSERT INTO "main"."metadata" ("field_name", "field_value") VALUES
      ('db_version', '${DB_VERSION}'),
      ('play_count', '0'),
      ('play_time', '0');
    INSERT INTO "main"."my_list" ("id", "name", "type", "parent_id", "meta", "position") VALUES
      ('${LIST_IDS.DEFAULT}', 'default', '${LIST_IDS.DEFAULT}', null, '${defaultMetadata}', 0),
      ('${LIST_IDS.LOVE}', 'love', '${LIST_IDS.DEFAULT}', null, '${defaultMetadata}', 0),
      ('${LIST_IDS.LAST_PLAYED}', 'last_played', '${LIST_IDS.DEFAULT}', null, '${defaultMetadata}', 0);
  `)
}

const openDatabase = (databasePath: string, nativeBinding: string, machineId: string): { database: Database.Database; existed: boolean } => {
  let dbFileExists = true
  let database: Database.Database
  const bindingOpt = resolveNativeBindingOption(nativeBinding)
  try {
    database = new Database(databasePath, {
      fileMustExist: true,
      nativeBinding: bindingOpt,
    })
  } catch (error) {
    console.log(error)
    database = new Database(databasePath, {
      nativeBinding: bindingOpt,
    })
    initTables(database)
    dbFileExists = false
  }
  database.pragma('journal_mode = WAL')
  database.pragma('busy_timeout = 5000')
  database.pragma('foreign_keys = ON')
  if (dbFileExists) dbContext.run(database, () => migrateData(database, machineId))
  if (dbFileExists) database.exec('PRAGMA optimize;')
  return { database, existed: dbFileExists }
}

const getOrOpenAccountDB = (accountId: string): Database.Database => {
  if (!ACCOUNT_ID_REGEX.test(accountId)) throw new Error(`Invalid accountId: ${accountId}`)
  const cached = accountDbMap.get(accountId)
  if (cached) {
    accountDbMap.delete(accountId)
    accountDbMap.set(accountId, cached)
    return cached
  }
  if (!initDataPath || !initNativeBinding) throw new Error('DB service is not initialized')
  const accountDir = path.join(initDataPath, 'accounts', accountId)
  fs.mkdirSync(accountDir, { recursive: true })
  const databasePath = path.join(accountDir, DB_NAME)
  let { database } = openDatabase(databasePath, initNativeBinding, initMachineId)
  if (!verifyDB(database)) {
    const backupPath = path.join(accountDir, `${DB_NAME}.${Date.now()}.bak`)
    try {
      fs.copyFileSync(databasePath, backupPath)
    } catch {}
    database.close()
    for (const suffix of ['', '-wal', '-shm']) {
      try {
        fs.unlinkSync(`${databasePath}${suffix}`)
      } catch {}
    }
    database = openDatabase(databasePath, initNativeBinding, initMachineId).database
  }
  if (accountDbMap.size >= MAX_OPEN_ACCOUNT_DBS) {
    const oldestKey = accountDbMap.keys().next().value
    if (oldestKey) {
      const oldestDb = accountDbMap.get(oldestKey)
      accountDbMap.delete(oldestKey)
      try {
        oldestDb?.close()
      } catch {}
    }
  }
  accountDbMap.set(accountId, database)
  return database
}

export const runWithAccount = async <T>(accountId: string, fn: () => T | Promise<T>): Promise<T> => {
  const accountDb = getOrOpenAccountDB(accountId)
  return dbContext.run(accountDb, fn)
}

export const backupDB = async (dataPath: string, nativeBindingPath: string, backupPath: string) => {
  const databasePath = path.join(dataPath, DB_NAME)
  const nativeBinding = path.isAbsolute(nativeBindingPath) ? nativeBindingPath : path.join(__dirname, nativeBindingPath)
  const targetDb = new Database(databasePath, { nativeBinding: resolveNativeBindingOption(nativeBinding) })
  await targetDb.backup(backupPath)
  targetDb.close()
  await removeDB(dataPath)
}

// 打开、初始化数据库
export const init = async (
  dataPath: string,
  nativeBindingPath: string,
  machineId: string,
  backupPath?: string
): Promise<boolean | null> => {
  initDataPath = dataPath
  initNativeBinding = path.isAbsolute(nativeBindingPath) ? nativeBindingPath : path.join(__dirname, nativeBindingPath)
  initMachineId = machineId
  const databasePath = path.join(dataPath, DB_NAME)
  const { database, existed: dbFileExists } = openDatabase(databasePath, initNativeBinding, machineId)
  db = database

  if (!verifyDB(db)) {
    db.close()
    return null
  }
  initBackupPath(getDefaultAutoBackupPath(dataPath), backupPath || '')
  await initBackupTask(db)
  pruneExpiredCache(db)
  if (pruneTimer) {
    clearInterval(pruneTimer)
  }
  pruneTimer = setInterval(() => {
    try {
      if (db) pruneExpiredCache(db)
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
  return dbFileExists
}

export const closeAllDBs = (): void => {
  if (pruneTimer) {
    clearInterval(pruneTimer)
    pruneTimer = null
  }
  for (const accountDb of accountDbMap.values()) {
    try {
      accountDb.close()
    } catch {}
  }
  accountDbMap.clear()
  if (db) {
    try {
      db.close()
    } catch {}
    db = null
  }
}

// 获取当前上下文数据库实例（桌面端或未绑定账号时回退共享库）
export const getDB = (): Database.Database => {
  const active = dbContext.getStore() ?? db
  if (!active) throw new Error('Database not initialized')
  return active
}

export const ping = (): boolean => {
  if (!db) throw new Error('Database not initialized')
  const row = db.prepare<[], { ok: number }>('SELECT 1 AS ok').get()
  return row?.ok === 1
}
// 获取绑定在当前数据库实例上的隔离状态，避免多账号切库时串用内存缓存
export const getDbScopedState = <T>(key: symbol, initState: () => T): T => {
  const database = getDB()
  let store = dbStateStores.get(database)
  if (!store) {
    store = new Map()
    dbStateStores.set(database, store)
  }
  if (!store.has(key)) {
    const state = initState()
    store.set(key, state)
    return state
  }
  return store.get(key) as T
}
// 获取共享缓存数据库实例（歌曲 URL、原始歌词等跨设备缓存）
export const getSharedDB = (): Database.Database => {
  if (!db) throw new Error('Database not initialized')
  return db
}
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export const dbPrepare = <T extends {} | unknown[] = [], R = undefined>(sql: string) => {
  return getDB().prepare<T, R>(sql)
}
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export const dbPrepareShared = <T extends {} | unknown[] = [], R = undefined>(sql: string) => {
  return getSharedDB().prepare<T, R>(sql)
}
