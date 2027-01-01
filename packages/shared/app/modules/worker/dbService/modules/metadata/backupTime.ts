import { dbPrepare } from '../../db'
import { SYSTEM_ACCOUNT_ID } from '../../tables'

const BACKUP_NAMESPACE = 'backup'
const LAST_BACKUP_TIME_KEY = 'last_backup_time'
const LAST_BACKUP_TOKEN_KEY = 'last_backup_token'

export const queryMetadataLastBackupTime = (): number => {
  const row = dbPrepare<[string, string, string], { value_json: string }>(
    `SELECT "value_json" FROM "account_kv"
     WHERE "account_id" = ? AND "namespace" = ? AND "key" = ?`
  ).get(SYSTEM_ACCOUNT_ID, BACKUP_NAMESPACE, LAST_BACKUP_TIME_KEY)
  if (!row) return 0
  try {
    const parsed = JSON.parse(row.value_json) as unknown
    return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : 0
  } catch {
    return 0
  }
}

export const saveMetadataLastBackupTime = (time: number): void => {
  const now = Date.now()
  dbPrepare<[string, string, string, string, number], unknown>(
    `INSERT INTO "account_kv" ("account_id", "namespace", "key", "value_json", "updated_at")
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT("account_id", "namespace", "key") DO UPDATE SET
       "value_json" = excluded."value_json",
       "updated_at" = excluded."updated_at"`
  ).run(SYSTEM_ACCOUNT_ID, BACKUP_NAMESPACE, LAST_BACKUP_TIME_KEY, JSON.stringify(time), now)
}

export const queryMetadataLastBackupToken = (): string | null => {
  const row = dbPrepare<[string, string, string], { value_json: string }>(
    `SELECT "value_json" FROM "account_kv"
     WHERE "account_id" = ? AND "namespace" = ? AND "key" = ?`
  ).get(SYSTEM_ACCOUNT_ID, BACKUP_NAMESPACE, LAST_BACKUP_TOKEN_KEY)
  if (!row) return null
  try {
    const parsed = JSON.parse(row.value_json) as unknown
    return typeof parsed === 'string' ? parsed : null
  } catch {
    return null
  }
}

export const saveMetadataLastBackupToken = (token: string): void => {
  const now = Date.now()
  dbPrepare<[string, string, string, string, number], unknown>(
    `INSERT INTO "account_kv" ("account_id", "namespace", "key", "value_json", "updated_at")
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT("account_id", "namespace", "key") DO UPDATE SET
       "value_json" = excluded."value_json",
       "updated_at" = excluded."updated_at"`
  ).run(SYSTEM_ACCOUNT_ID, BACKUP_NAMESPACE, LAST_BACKUP_TOKEN_KEY, JSON.stringify(token), now)
}
