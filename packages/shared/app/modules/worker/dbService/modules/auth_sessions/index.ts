import { dbPrepare, getDB, markAppDbMutated } from '../../db'

export const MAX_AUTH_SESSIONS = 500

export interface AuthSessionRow {
  client_id: string
  account_id: string
  user_agent: string
  ip: string
  created_at: number
  last_active_at: number
}

const rowToLoginDevice = (row: AuthSessionRow): Koda.LoginDevice => ({
  clientId: row.client_id,
  accountId: row.account_id,
  userAgent: row.user_agent,
  ip: row.ip,
  timestamp: row.created_at,
  lastActive: row.last_active_at,
})

export const authSessionSave = (info: Koda.LoginDevice, maxSessions = MAX_AUTH_SESSIONS): void => {
  const db = getDB()
  db.transaction(() => {
    dbPrepare<AuthSessionRow, unknown>(
      `INSERT INTO "auth_sessions" (
         "client_id", "account_id", "user_agent", "ip", "created_at", "last_active_at"
       ) VALUES (
         @client_id, @account_id, @user_agent, @ip, @created_at, @last_active_at
       )
       ON CONFLICT("client_id") DO UPDATE SET
         "account_id" = excluded."account_id",
         "user_agent" = excluded."user_agent",
         "ip" = excluded."ip",
         "last_active_at" = excluded."last_active_at"`
    ).run({
      client_id: info.clientId,
      account_id: info.accountId ?? info.clientId,
      user_agent: info.userAgent ?? '',
      ip: info.ip ?? '',
      created_at: info.timestamp,
      last_active_at: info.lastActive ?? info.timestamp,
    })

    if (maxSessions > 0) {
      dbPrepare<[number], unknown>(
        `DELETE FROM "auth_sessions"
         WHERE "client_id" IN (
           SELECT "client_id" FROM "auth_sessions"
           ORDER BY "last_active_at" DESC
           LIMIT -1 OFFSET ?
         )`
      ).run(maxSessions)
    }
  })()
  markAppDbMutated()
}

export const authSessionTouch = (clientId: string, ip: string, userAgent: string, lastActiveAt = Date.now()): boolean => {
  const res = dbPrepare<{ client_id: string; ip: string; user_agent: string; last_active_at: number }, unknown>(
    `UPDATE "auth_sessions"
     SET "ip" = @ip, "user_agent" = @user_agent, "last_active_at" = @last_active_at
     WHERE "client_id" = @client_id`
  ).run({
    client_id: clientId,
    ip,
    user_agent: userAgent,
    last_active_at: lastActiveAt,
  })
  if (res.changes > 0) markAppDbMutated()
  return res.changes > 0
}

export const authSessionGet = (clientId: string): Koda.LoginDevice | null => {
  const row = dbPrepare<[string], AuthSessionRow>(
    'SELECT * FROM "auth_sessions" WHERE "client_id" = ?'
  ).get(clientId)
  return row ? rowToLoginDevice(row) : null
}

export const authSessionExists = (clientId: string): boolean => {
  const row = dbPrepare<[string], { ok: number }>(
    'SELECT 1 AS ok FROM "auth_sessions" WHERE "client_id" = ?'
  ).get(clientId)
  return row?.ok === 1
}

export const authSessionList = (): Koda.LoginDevice[] => {
  const rows = dbPrepare<[], AuthSessionRow>(
    'SELECT * FROM "auth_sessions" ORDER BY "last_active_at" DESC'
  ).all()
  return rows.map(rowToLoginDevice)
}

export const authSessionListByAccount = (accountId: string): Koda.LoginDevice[] => {
  const rows = dbPrepare<[string], AuthSessionRow>(
    'SELECT * FROM "auth_sessions" WHERE "account_id" = ? ORDER BY "last_active_at" DESC'
  ).all(accountId)
  return rows.map(rowToLoginDevice)
}

export const authSessionDelete = (clientId: string): boolean => {
  const res = dbPrepare<[string], unknown>('DELETE FROM "auth_sessions" WHERE "client_id" = ?').run(clientId)
  if (res.changes > 0) markAppDbMutated()
  return res.changes > 0
}
