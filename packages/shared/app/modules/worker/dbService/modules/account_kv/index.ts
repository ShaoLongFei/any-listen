import { getAccountDb } from '../../db'

interface AccountKvRow {
  key: string
  value_json: string
  updated_at: number
}

const parseJsonSafe = <T>(raw: string): T | null => {
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

export const kvGet = <T = unknown>(namespace: string, key: string): T | null => {
  const row = getAccountDb().get<{ value_json: string }>(
    `SELECT "value_json" FROM "account_kv"
     WHERE "account_id" = @account_id AND "namespace" = @namespace AND "key" = @key`,
    { namespace, key }
  )
  return row ? parseJsonSafe<T>(row.value_json) : null
}

export const kvGetNamespace = (namespace: string): Record<string, unknown> => {
  const rows = getAccountDb().all<AccountKvRow>(
    `SELECT "key", "value_json", "updated_at" FROM "account_kv"
     WHERE "account_id" = @account_id AND "namespace" = @namespace`,
    { namespace }
  )
  const out: Record<string, unknown> = {}
  for (const row of rows) {
    const parsed = parseJsonSafe<unknown>(row.value_json)
    if (parsed !== null || row.value_json === 'null') {
      out[row.key] = parsed
    }
  }
  return out
}

export const kvSet = (namespace: string, key: string, value: unknown): void => {
  const now = Date.now()
  getAccountDb().run(
    `INSERT INTO "account_kv" ("account_id", "namespace", "key", "value_json", "updated_at")
     VALUES (@account_id, @namespace, @key, @value_json, @updated_at)
     ON CONFLICT("account_id", "namespace", "key") DO UPDATE SET
       "value_json" = excluded."value_json",
       "updated_at" = excluded."updated_at"`,
    { namespace, key, value_json: JSON.stringify(value), updated_at: now }
  )
}

export const kvSetMany = (namespace: string, entries: Record<string, unknown>): void => {
  const keys = Object.keys(entries)
  if (keys.length === 0) return
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    for (const key of keys) {
      scoped.run(
        `INSERT INTO "account_kv" ("account_id", "namespace", "key", "value_json", "updated_at")
         VALUES (@account_id, @namespace, @key, @value_json, @updated_at)
         ON CONFLICT("account_id", "namespace", "key") DO UPDATE SET
           "value_json" = excluded."value_json",
           "updated_at" = excluded."updated_at"`,
        { namespace, key, value_json: JSON.stringify(entries[key]), updated_at: now }
      )
    }
  })
}

export const kvDelete = (namespace: string, key: string): void => {
  getAccountDb().run(
    `DELETE FROM "account_kv"
     WHERE "account_id" = @account_id AND "namespace" = @namespace AND "key" = @key`,
    { namespace, key }
  )
}

export const kvClearNamespace = (namespace: string): void => {
  getAccountDb().run(
    `DELETE FROM "account_kv"
     WHERE "account_id" = @account_id AND "namespace" = @namespace`,
    { namespace }
  )
}

export const kvReplaceNamespace = (namespace: string, entries: Record<string, unknown>): void => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    scoped.run(
      `DELETE FROM "account_kv"
       WHERE "account_id" = @account_id AND "namespace" = @namespace`,
      { namespace }
    )
    for (const [key, value] of Object.entries(entries)) {
      scoped.run(
        `INSERT INTO "account_kv" ("account_id", "namespace", "key", "value_json", "updated_at")
         VALUES (@account_id, @namespace, @key, @value_json, @updated_at)`,
        { namespace, key, value_json: JSON.stringify(value), updated_at: now }
      )
    }
  })
}
