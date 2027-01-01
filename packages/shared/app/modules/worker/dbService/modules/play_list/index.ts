import type { QueueBucket, QueueOriginKind } from '@koda/domain/queue'

import { getAccountDb, type AccountScopedDb } from '../../db'
import {
  computeBatchInsertPositions,
  generateRebalancedPositions,
  SPARSE_POSITION_STEP,
} from '../../sparseOrder'
import { rowToMusicInfo, upsertTrackFromMusicInfo, type TrackRow } from '../tracks'

interface QueueItemJoinedRow extends TrackRow {
  qi_item_id: string
  qi_bucket: QueueBucket
  qi_position: number
  qi_origin_kind: QueueOriginKind | null
  qi_origin_id: string | null
  qi_added_at: number
}

interface QueuePosRow {
  item_id: string
  bucket: QueueBucket
  position: number
}

const sourceTypeToOriginKind = (source: Koda.Player.SourceType): QueueOriginKind => {
  switch (source) {
    case 'local':
      return 'library'
    case 'songlist':
    case 'album':
      return 'online_playlist'
    case 'topSongs':
      return 'chart'
    case 'search':
      return 'search'
    default:
      return 'manual'
  }
}

const originKindToSourceType = (originKind: QueueOriginKind | null): Koda.Player.SourceType => {
  switch (originKind) {
    case 'library':
    case 'roam':
    case 'download':
    case 'manual':
      return 'local'
    case 'online_playlist':
      return 'songlist'
    case 'chart':
      return 'topSongs'
    case 'search':
      return 'search'
    default:
      return 'local'
  }
}

const rowToPlayMusicInfo = (row: QueueItemJoinedRow): Koda.Player.PlayMusicInfo => ({
  itemId: row.qi_item_id,
  listId: row.qi_origin_id ?? '',
  source: originKindToSourceType(row.qi_origin_kind),
  playLater: row.qi_bucket === 'up_next',
  // `queue_items` intentionally has NO `played` column per schema-v1.md; shuffle tracking lives in player_state.shuffle_order_json.
  played: false,
  musicInfo: rowToMusicInfo(row, { createTime: row.qi_added_at }),
})

const rebalanceBucket = (scoped: AccountScopedDb, bucket: QueueBucket, orderedItemIds: string[]): void => {
  const positions = generateRebalancedPositions(orderedItemIds.length, SPARSE_POSITION_STEP)
  for (let i = 0; i < orderedItemIds.length; i++) {
    scoped.run(
      `UPDATE "queue_items"
       SET "bucket" = @bucket, "position" = @position
       WHERE "account_id" = @account_id AND "item_id" = @item_id`,
      { bucket, position: positions[i], item_id: orderedItemIds[i] }
    )
  }
}

const queryAllQueuePositions = (scoped: AccountScopedDb): QueuePosRow[] => {
  return scoped.all<QueuePosRow>(
    `SELECT "item_id", "bucket", "position" FROM "queue_items"
     WHERE "account_id" = @account_id
     ORDER BY CASE WHEN "bucket" = 'up_next' THEN 0 ELSE 1 END ASC, "position" ASC, "added_at" ASC`
  )
}

export const getPlayList = (): Koda.Player.PlayMusicInfo[] => {
  const scoped = getAccountDb()
  const rows = scoped.all<QueueItemJoinedRow>(
    `SELECT
       t.*,
       qi."item_id" AS "qi_item_id",
       qi."bucket" AS "qi_bucket",
       qi."position" AS "qi_position",
       qi."origin_kind" AS "qi_origin_kind",
       qi."origin_id" AS "qi_origin_id",
       qi."added_at" AS "qi_added_at"
     FROM "queue_items" qi
     INNER JOIN "tracks" t ON t."track_key" = qi."track_key"
     WHERE qi."account_id" = @account_id
     ORDER BY CASE WHEN qi."bucket" = 'up_next' THEN 0 ELSE 1 END ASC, qi."position" ASC, qi."added_at" ASC`
  )
  return rows.map(rowToPlayMusicInfo)
}

export const playListOverride = (newList: Koda.Player.PlayMusicInfo[]): void => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    scoped.run('DELETE FROM "queue_items" WHERE "account_id" = @account_id')
    const upNextItems: Koda.Player.PlayMusicInfo[] = []
    const mainItems: Koda.Player.PlayMusicInfo[] = []
    for (const item of newList) {
      if (item.playLater) upNextItems.push(item)
      else mainItems.push(item)
    }

    const insertBucket = (bucket: QueueBucket, items: Koda.Player.PlayMusicInfo[]) => {
      const positions = generateRebalancedPositions(items.length, SPARSE_POSITION_STEP)
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        const trackKey = upsertTrackFromMusicInfo(item.musicInfo, now)
        scoped.run(
          `INSERT INTO "queue_items" (
             "account_id", "item_id", "bucket", "position", "track_key", "origin_kind", "origin_id", "added_at"
           ) VALUES (
             @account_id, @item_id, @bucket, @position, @track_key, @origin_kind, @origin_id, @added_at
           )`,
          {
            item_id: item.itemId,
            bucket,
            position: positions[i],
            track_key: trackKey,
            origin_kind: sourceTypeToOriginKind(item.source),
            origin_id: item.listId || null,
            added_at: now + i,
          }
        )
      }
    }

    insertBucket('up_next', upNextItems)
    insertBucket('main', mainItems)
  })
}

export const playListAdd = (position: number, list: Koda.Player.PlayMusicInfo[]): void => {
  if (!list.length) return
  const scoped = getAccountDb()
  const now = Date.now()

  scoped.transaction(() => {
    const existingAll = queryAllQueuePositions(scoped)
    const upNextExisting = existingAll.filter((r) => r.bucket === 'up_next')
    const mainExisting = existingAll.filter((r) => r.bucket === 'main')

    const upNextAdd = list.filter((item) => item.playLater)
    const mainAdd = list.filter((item) => !item.playLater)

    const insertIntoBucket = (
      bucket: QueueBucket,
      existing: QueuePosRow[],
      incoming: Koda.Player.PlayMusicInfo[],
      bucketPos: number
    ) => {
      if (!incoming.length) return
      const insertIdx = bucketPos < 0 || bucketPos >= existing.length ? existing.length : bucketPos
      const prev = insertIdx > 0 ? existing[insertIdx - 1].position : null
      const next = insertIdx < existing.length ? existing[insertIdx].position : null
      const computed = computeBatchInsertPositions(prev, next, incoming.length)

      const runInsert = (item: Koda.Player.PlayMusicInfo, pos: number, offset: number) => {
        const trackKey = upsertTrackFromMusicInfo(item.musicInfo, now)
        scoped.run(
          `INSERT INTO "queue_items" (
             "account_id", "item_id", "bucket", "position", "track_key", "origin_kind", "origin_id", "added_at"
           ) VALUES (
             @account_id, @item_id, @bucket, @position, @track_key, @origin_kind, @origin_id, @added_at
           )
           ON CONFLICT("account_id", "item_id") DO UPDATE SET
             "bucket" = excluded."bucket",
             "position" = excluded."position",
             "track_key" = excluded."track_key",
             "origin_kind" = excluded."origin_kind",
             "origin_id" = excluded."origin_id"`,
          {
            item_id: item.itemId,
            bucket,
            position: pos,
            track_key: trackKey,
            origin_kind: sourceTypeToOriginKind(item.source),
            origin_id: item.listId || null,
            added_at: now + offset,
          }
        )
      }

      if (!computed.needsRebalance) {
        for (let i = 0; i < incoming.length; i++) {
          runInsert(incoming[i], computed.positions[i], i)
        }
        return
      }

      for (let i = 0; i < incoming.length; i++) {
        runInsert(incoming[i], 0, i)
      }
      const orderedIds = [
        ...existing.slice(0, insertIdx).map((r) => r.item_id),
        ...incoming.map((item) => item.itemId),
        ...existing.slice(insertIdx).map((r) => r.item_id),
      ]
      rebalanceBucket(scoped, bucket, orderedIds)
    }

    if (upNextAdd.length > 0) {
      const upNextIdx = position < 0 ? upNextExisting.length : Math.min(upNextExisting.length, position)
      insertIntoBucket('up_next', upNextExisting, upNextAdd, upNextIdx)
    }
    if (mainAdd.length > 0) {
      const mainIdx =
        position < 0 ? mainExisting.length : Math.max(0, Math.min(mainExisting.length, position - upNextExisting.length))
      insertIntoBucket('main', mainExisting, mainAdd, mainIdx)
    }
  })
}

export const playListRemove = (ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    for (const itemId of ids) {
      scoped.run(
        `DELETE FROM "queue_items"
         WHERE "account_id" = @account_id AND "item_id" = @item_id`,
        { item_id: itemId }
      )
    }
  })
}

/**
 * Fixed P0 bug: persists the NEW `musicInfo` fields to the canonical `tracks` table and updates `queue_items`
 * instead of writing stale pre-update objects back to SQLite.
 */
export const playListUpdate = (info: Koda.Player.PlayMusicInfo[]): void => {
  if (!info.length) return
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    for (const nextItem of info) {
      const existing = scoped.get<{ item_id: string }>(
        `SELECT "item_id" FROM "queue_items"
         WHERE "account_id" = @account_id AND "item_id" = @item_id`,
        { item_id: nextItem.itemId }
      )
      if (!existing) continue
      const trackKey = upsertTrackFromMusicInfo(nextItem.musicInfo, now)
      scoped.run(
        `UPDATE "queue_items"
         SET "track_key" = @track_key,
             "bucket" = @bucket,
             "origin_kind" = @origin_kind,
             "origin_id" = @origin_id
         WHERE "account_id" = @account_id AND "item_id" = @item_id`,
        {
          item_id: nextItem.itemId,
          track_key: trackKey,
          bucket: nextItem.playLater ? 'up_next' : 'main',
          origin_kind: sourceTypeToOriginKind(nextItem.source),
          origin_id: nextItem.listId || null,
        }
      )
    }
  })
}

export const playListUpdatePlayed = (_played: boolean, _ids: string[]): void => {
  // Intentionally a no-op in v1 schema: `queue_items` has NO `played` column per schema-v1.md.
}

export const playListUpdatePlayedAll = (_played: boolean): void => {
  // Intentionally a no-op in v1 schema: `queue_items` has NO `played` column per schema-v1.md.
}

export const playListUpdatePosition = (position: number, ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    const allRows = queryAllQueuePositions(scoped)
    if (!allRows.length) return

    const rowMap = new Map(allRows.map((r) => [r.item_id, r]))
    const movingRows = ids.map((id) => rowMap.get(id)).filter((r): r is QueuePosRow => r !== undefined)
    if (!movingRows.length) return

    const targetBucket: QueueBucket = movingRows[0].bucket
    const movingIds = movingRows.filter((r) => r.bucket === targetBucket).map((r) => r.item_id)
    const movingSet = new Set(movingIds)

    const upNextCount = allRows.filter((r) => r.bucket === 'up_next').length
    const bucketRows = allRows.filter((r) => r.bucket === targetBucket && !movingSet.has(r.item_id))
    const rawBucketIdx = targetBucket === 'up_next' ? position : position - upNextCount
    const insertIdx = Math.max(0, Math.min(bucketRows.length, rawBucketIdx))
    const prev = insertIdx > 0 ? bucketRows[insertIdx - 1].position : null
    const next = insertIdx < bucketRows.length ? bucketRows[insertIdx].position : null
    const computed = computeBatchInsertPositions(prev, next, movingIds.length)

    if (!computed.needsRebalance) {
      for (let i = 0; i < movingIds.length; i++) {
        scoped.run(
          `UPDATE "queue_items"
           SET "position" = @position
           WHERE "account_id" = @account_id AND "item_id" = @item_id`,
          { position: computed.positions[i], item_id: movingIds[i] }
        )
      }
      return
    }

    const orderedIds = [
      ...bucketRows.slice(0, insertIdx).map((r) => r.item_id),
      ...movingIds,
      ...bucketRows.slice(insertIdx).map((r) => r.item_id),
    ]
    rebalanceBucket(scoped, targetBucket, orderedIds)
  })
}

export const playListClear = (): void => {
  getAccountDb().run('DELETE FROM "queue_items" WHERE "account_id" = @account_id')
}
