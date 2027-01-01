import path from 'node:path'

import type Database from 'better-sqlite3'

import { getAppDbChangeToken } from '../db'
import { requestBackupEvent } from '../event'
import { queryMetadataLastBackupTime, saveMetadataLastBackupTime } from '../modules/metadata/backupTime'
import { EVENT_BACKUP_THROTTLE_MS } from './constants'
import { createTempBackupPath, formatBackupTimestamp, resolveBackupPathInfo, resolveBackupType } from './naming'
import { isSameDay, scheduleDailyBackup } from './scheduler'
import {
  ensureDir,
  ensureUniqueBackupPath,
  hashFileSha256,
  listBackupFiles,
  moveFile,
  pruneDailyBackups,
  pruneEventBackups,
  removeFileIfExists,
} from './storage'
import type { BackupTrigger } from './types'

let currentBackupTask: Promise<boolean> | null = null
let isInited = false
let lastBackedUpToken: string | null = null

export const resetBackupTaskState = (): void => {
  currentBackupTask = null
  isInited = false
  lastBackedUpToken = null
}

export const runBackupOnce = async (db: Database.Database, trigger: BackupTrigger): Promise<boolean> => {
  if (currentBackupTask) return false

  const backupType = resolveBackupType(trigger)
  const isDailyBackup = backupType == 'daily'

  const task = (async () => {
    let tempPath: string | null = null
    try {
      const info = await resolveBackupPathInfo(db, backupType)
      if (!info) return false

      const files = await listBackupFiles(info.dir, info.prefix)
      const latestFile = files[0] ? path.join(info.dir, files[0]) : null
      const currentToken = getAppDbChangeToken()

      // Skip copying & hashing entirely if app.db has not mutated since the previous snapshot and a backup exists.
      if (latestFile && lastBackedUpToken !== null && lastBackedUpToken === currentToken) {
        if (isDailyBackup) saveMetadataLastBackupTime(Date.now())
        return false
      }

      tempPath = createTempBackupPath(info.filePath)
      await ensureDir(info.dir)
      await db.backup(tempPath)

      if (latestFile) {
        const [latestHash, tempHash] = await Promise.all([hashFileSha256(latestFile), hashFileSha256(tempPath)])
        if (latestHash == tempHash) {
          await removeFileIfExists(tempPath)
          if (isDailyBackup) saveMetadataLastBackupTime(Date.now())
          lastBackedUpToken = getAppDbChangeToken()
          return false
        }
      }

      const backupPath = await ensureUniqueBackupPath(info.filePath, formatBackupTimestamp(Date.now()))
      await moveFile(tempPath, backupPath)
      if (isDailyBackup) {
        await pruneDailyBackups(info.dir, info.prefix)
        saveMetadataLastBackupTime(Date.now())
      } else {
        await pruneEventBackups(info.dir, info.prefix)
      }
      lastBackedUpToken = getAppDbChangeToken()
      return true
    } catch (error) {
      console.error('[dbService] backup failed', trigger, error)
      return false
    } finally {
      if (tempPath) await removeFileIfExists(tempPath)
      currentBackupTask = null
    }
  })()

  currentBackupTask = task
  return task
}

export const breakChangeBackup = async (db: Database.Database) => {
  if (currentBackupTask) await currentBackupTask
  await runBackupOnce(db, 'event')
}

const runBackupTask = async (db: Database.Database) => {
  const lastBackupTime = queryMetadataLastBackupTime()
  if (!isSameDay(lastBackupTime, Date.now())) {
    await runBackupOnce(db, 'init')
  }

  scheduleDailyBackup(async () => {
    await runBackupOnce(db, 'interval')
  })
}

const setupEventBackupTrigger = (db: Database.Database) => {
  let timer: NodeJS.Timeout | null = null
  let lastRunTime = 0

  const runBackup = () => {
    if (timer) clearTimeout(timer)
    if (currentBackupTask) return

    const now = performance.now()
    const restTime = EVENT_BACKUP_THROTTLE_MS - (now - lastRunTime)
    if (restTime > 0) {
      timer = setTimeout(() => {
        timer = null
        lastRunTime = performance.now()
        void runBackupOnce(db, 'event')
      }, restTime)
      return
    }

    lastRunTime = now
    void runBackupOnce(db, 'event')
  }

  requestBackupEvent.on(runBackup)
}

export const initBackupTask = async (db: Database.Database) => {
  if (isInited) return
  isInited = true

  setupEventBackupTrigger(db)
  await runBackupTask(db)
}

export { initBackupPath, setBackupPath } from './naming'
