import { getAccountDb } from '../../db'

export const queryMetadataPlayCount = (): { count: number; time: number } => {
  const row = getAccountDb().get<{ total_play_count: number; total_listen_sec: number }>(
    `SELECT "total_play_count", "total_listen_sec"
     FROM "player_state"
     WHERE "account_id" = @account_id`
  )
  return {
    count: row?.total_play_count ?? 0,
    time: row?.total_listen_sec ?? 0,
  }
}

export const updateMetadataPlayCount = (count?: number): void => {
  const now = Date.now()
  if (count === undefined) {
    getAccountDb().run(
      `UPDATE "player_state"
       SET "total_play_count" = "total_play_count" + 1, "updated_at" = @updated_at
       WHERE "account_id" = @account_id`,
      { updated_at: now }
    )
    return
  }
  getAccountDb().run(
    `UPDATE "player_state"
     SET "total_play_count" = @count, "updated_at" = @updated_at
     WHERE "account_id" = @account_id`,
    { count: Math.max(0, Math.trunc(count)), updated_at: now }
  )
}

export const updateMetadataPlayTime = (time: number, isAdd = true): void => {
  const delta = Math.max(0, Math.trunc(time))
  const now = Date.now()
  if (isAdd) {
    getAccountDb().run(
      `UPDATE "player_state"
       SET "total_listen_sec" = "total_listen_sec" + @delta, "updated_at" = @updated_at
       WHERE "account_id" = @account_id`,
      { delta, updated_at: now }
    )
    return
  }
  getAccountDb().run(
    `UPDATE "player_state"
     SET "total_listen_sec" = @total, "updated_at" = @updated_at
     WHERE "account_id" = @account_id`,
    { total: delta, updated_at: now }
  )
}
