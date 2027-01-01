import { getAccountDb, type AccountScopedDb } from '../../db'
import { ensureTrackStub, tryResolveCanonicalTrackId } from '../tracks'

interface PlayHistoryRow {
  id: number
  item_id: string | null
  track_key: string
  played_at: number
}

const resolveTrackKeyForHistoryItem = (scoped: AccountScopedDb, rawId: string, now: number): string | null => {
  const queueRow = scoped.get<{ track_key: string }>(
    `SELECT "track_key" FROM "queue_items"
     WHERE "account_id" = @account_id AND "item_id" = @item_id`,
    { item_id: rawId }
  )
  if (queueRow) return queueRow.track_key

  const direct = tryResolveCanonicalTrackId(rawId)
  if (direct) {
    try {
      return ensureTrackStub(direct, undefined, now)
    } catch {
      return null
    }
  }

  // Queue item IDs have the form `${listId}_${musicId}`; extract the trailing track segment if canonicalizable.
  const firstSep = rawId.indexOf('_')
  if (firstSep > 0 && firstSep < rawId.length - 1) {
    const candidate = rawId.slice(firstSep + 1)
    const canonical = tryResolveCanonicalTrackId(candidate)
    if (canonical) {
      try {
        return ensureTrackStub(canonical, undefined, now)
      } catch {
        return null
      }
    }
  }
  return null
}

const queryRows = (scoped: AccountScopedDb): PlayHistoryRow[] => {
  return scoped.all<PlayHistoryRow>(
    `SELECT "id", "item_id", "track_key", "played_at"
     FROM "play_history"
     WHERE "account_id" = @account_id
     ORDER BY "id" ASC`
  )
}

export const queryMetadataPlayHistoryList = (): Koda.IPCPlayer.PlayHistoryListItem[] => {
  const rows = queryRows(getAccountDb())
  return rows.map((row) => ({
    id: row.item_id ?? row.track_key,
    time: row.played_at,
  }))
}

export const setMetadataPlayHistoryList = (items: Koda.IPCPlayer.PlayHistoryListItem[]): void => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    scoped.run('DELETE FROM "play_history" WHERE "account_id" = @account_id')
    for (const item of items) {
      const trackKey = resolveTrackKeyForHistoryItem(scoped, item.id, now)
      if (!trackKey) continue
      scoped.run(
        `INSERT INTO "play_history" ("account_id", "item_id", "track_key", "played_at")
         VALUES (@account_id, @item_id, @track_key, @played_at)`,
        { item_id: item.id, track_key: trackKey, played_at: item.time || now }
      )
    }
  })
}

export const addMetadataPlayHistoryList = (items: Koda.IPCPlayer.PlayHistoryListItem[]): void => {
  if (!items.length) return
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    for (const item of items) {
      const trackKey = resolveTrackKeyForHistoryItem(scoped, item.id, now)
      if (!trackKey) continue
      scoped.run(
        `INSERT INTO "play_history" ("account_id", "item_id", "track_key", "played_at")
         VALUES (@account_id, @item_id, @track_key, @played_at)`,
        { item_id: item.id, track_key: trackKey, played_at: item.time || now }
      )
    }
  })
}

export const removeMetadataPlayHistoryList = (idxs: number[]): void => {
  if (!idxs.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    const rows = queryRows(scoped)
    const idsToDelete = new Set<number>()
    for (const idx of idxs) {
      const target = rows[idx]
      if (target) idsToDelete.add(target.id)
    }
    for (const rowId of idsToDelete) {
      scoped.run(
        `DELETE FROM "play_history"
         WHERE "account_id" = @account_id AND "id" = @id`,
        { id: rowId }
      )
    }
  })
}
