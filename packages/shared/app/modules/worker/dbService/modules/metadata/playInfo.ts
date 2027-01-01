import { getAccountDb } from '../../db'
import { tryResolveCanonicalTrackId } from '../tracks'

interface PlayerStateRow {
  current_item_id: string | null
  current_track_key: string | null
  origin_json: string | null
  shuffle_order_json: string | null
  position_ms: number
  duration_ms: number
  history_index: number
  last_track_key: string | null
  is_linked_list: number
  total_play_count: number
  total_listen_sec: number
  updated_at: number
}

interface StoredOriginMeta {
  listId?: string | null
  source?: Koda.Player.SourceType
  index?: number
}

const parseOriginMeta = (raw: string | null): StoredOriginMeta => {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as StoredOriginMeta)
      : {}
  } catch {
    return {}
  }
}

export const queryMetadataPlayInfo = (): Koda.Player.SavedPlayInfo => {
  const scoped = getAccountDb()
  const row = scoped.get<PlayerStateRow>(
    `SELECT * FROM "player_state" WHERE "account_id" = @account_id`
  )
  if (!row) {
    return {
      index: -1,
      time: 0,
      maxTime: 0,
      historyIndex: -1,
      lastTrackId: null,
      isLinkedList: true,
    }
  }
  const originMeta = parseOriginMeta(row.origin_json)
  return {
    index: typeof originMeta.index === 'number' ? originMeta.index : -1,
    time: Math.round(row.position_ms / 1000),
    maxTime: Math.round(row.duration_ms / 1000),
    historyIndex: row.history_index,
    lastTrackId: row.last_track_key,
    isLinkedList: row.is_linked_list === 1,
  }
}

export const saveMetadataPlayInfo = (info: Koda.Player.SavedPlayInfo): void => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    const existing = scoped.get<Pick<PlayerStateRow, 'origin_json'>>(
      `SELECT "origin_json" FROM "player_state" WHERE "account_id" = @account_id`
    )
    const originMeta = parseOriginMeta(existing?.origin_json ?? null)
    originMeta.index = info.index

    let currentItemId: string | null = null
    let currentTrackKey: string | null = null
    if (info.index >= 0) {
      const queueRow = scoped.get<{ item_id: string; track_key: string }>(
        `SELECT "item_id", "track_key" FROM "queue_items"
         WHERE "account_id" = @account_id
         ORDER BY CASE WHEN "bucket" = 'up_next' THEN 0 ELSE 1 END ASC, "position" ASC, "added_at" ASC
         LIMIT 1 OFFSET @offset`,
        { offset: info.index }
      )
      if (queueRow) {
        currentItemId = queueRow.item_id
        currentTrackKey = queueRow.track_key
      }
    }

    const lastTrackKey = info.lastTrackId
      ? (tryResolveCanonicalTrackId(info.lastTrackId) ?? info.lastTrackId)
      : null

    scoped.run(
      `UPDATE "player_state"
       SET "current_item_id" = @current_item_id,
           "current_track_key" = @current_track_key,
           "origin_json" = @origin_json,
           "position_ms" = @position_ms,
           "duration_ms" = @duration_ms,
           "history_index" = @history_index,
           "last_track_key" = @last_track_key,
           "is_linked_list" = @is_linked_list,
           "updated_at" = @updated_at
       WHERE "account_id" = @account_id`,
      {
        current_item_id: currentItemId,
        current_track_key: currentTrackKey,
        origin_json: JSON.stringify(originMeta),
        position_ms: Math.max(0, Math.round((info.time || 0) * 1000)),
        duration_ms: Math.max(0, Math.round((info.maxTime || 0) * 1000)),
        history_index: info.historyIndex,
        last_track_key: lastTrackKey,
        is_linked_list: info.isLinkedList ? 1 : 0,
        updated_at: now,
      }
    )
  })
}

export const queryMetadataPlayTimeMs = (): number => {
  const row = getAccountDb().get<{ position_ms: number }>(
    `SELECT "position_ms" FROM "player_state" WHERE "account_id" = @account_id`
  )
  return row?.position_ms ?? 0
}

export const saveMetadataPlayTimeMs = (positionMs: number): void => {
  const safeMs = Number.isFinite(positionMs) && positionMs >= 0 ? Math.round(positionMs) : 0
  getAccountDb().run(
    `UPDATE "player_state"
     SET "position_ms" = @position_ms, "updated_at" = @updated_at
     WHERE "account_id" = @account_id`,
    { position_ms: safeMs, updated_at: Date.now() }
  )
}

export const queryShuffleOrder = (): string[] => {
  const row = getAccountDb().get<{ shuffle_order_json: string | null }>(
    `SELECT "shuffle_order_json" FROM "player_state" WHERE "account_id" = @account_id`
  )
  if (!row?.shuffle_order_json) return []
  try {
    const parsed = JSON.parse(row.shuffle_order_json) as unknown
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

export const saveShuffleOrder = (order: ReadonlyArray<string>): void => {
  getAccountDb().run(
    `UPDATE "player_state"
     SET "shuffle_order_json" = @shuffle_order_json, "updated_at" = @updated_at
     WHERE "account_id" = @account_id`,
    { shuffle_order_json: JSON.stringify(order), updated_at: Date.now() }
  )
}
