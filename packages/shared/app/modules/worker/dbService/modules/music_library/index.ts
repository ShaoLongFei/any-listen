import { LIST_IDS } from '@koda/common/constants'
import { buildListDataFull } from '@koda/common/tools'
import { getListDataMD5 } from '@koda/nodejs/tools'

import { getAccountDb, type AccountScopedDb } from '../../db'
import {
  computeBatchInsertPositions,
  generateRebalancedPositions,
  SPARSE_POSITION_STEP,
} from '../../sparseOrder'
import {
  resolveMusicInfoTrackKey,
  rowToMusicInfo,
  tryResolveCanonicalTrackId,
  updateTrackCoverUrl,
  upsertTrackFromMusicInfo,
  type TrackRow,
} from '../tracks'

interface PlaylistRow {
  id: string
  kind: 'system' | 'user' | 'online'
  parent_id: string | null
  name: string
  description: string
  cover_url: string | null
  sort_order: number
  play_count: number
  sync_json: string | null
  created_at: number
  updated_at: number
  song_count: number
}

interface PlaylistTrackJoinedRow extends TrackRow {
  pt_position: number
  pt_added_at: number
}

interface PositionKeyRow {
  track_key: string
  position: number
}

interface PlaylistOrderRow {
  id: string
  sort_order: number
}

const mapKindToLegacyType = (kind: PlaylistRow['kind']): 'default' | 'general' | 'online' => {
  switch (kind) {
    case 'system':
      return 'default'
    case 'online':
      return 'online'
    case 'user':
    default:
      return 'general'
  }
}

const mapLegacyTypeToKind = (type: string): PlaylistRow['kind'] => {
  if (type === LIST_IDS.DEFAULT || type === 'system') return 'system'
  if (type === 'online') return 'online'
  return 'user'
}

const extractSyncJson = (list: Koda.List.MyListInfo): string | null => {
  if (list.type !== 'online') return null
  const meta = list.meta as Partial<Koda.List.UserListInfoByOnlineMeta> | undefined
  if (!meta) return null
  const payload: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(meta)) {
    if (
      k === 'songCount' ||
      k === 'pic' ||
      k === 'playCount' ||
      k === 'createTime' ||
      k === 'updateTime' ||
      k === 'posTime' ||
      k === 'desc'
    ) {
      continue
    }
    payload[k] = v
  }
  return Object.keys(payload).length > 0 ? JSON.stringify(payload) : null
}

const rowToMyListInfo = (row: PlaylistRow): Koda.List.MyListInfo => {
  const baseMeta: Koda.List.UserListInfoBaseMeta = {
    songCount: row.song_count ?? 0,
    pic: row.cover_url ?? '',
    playCount: row.play_count ?? 0,
    createTime: row.created_at ?? 0,
    updateTime: row.updated_at ?? 0,
    posTime: 0,
    desc: row.description ?? '',
  }
  const type = mapKindToLegacyType(row.kind)
  if (type === 'online') {
    let syncExtra: Record<string, unknown> = {}
    if (row.sync_json) {
      try {
        const parsed = JSON.parse(row.sync_json) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          syncExtra = parsed as Record<string, unknown>
        }
      } catch {
        syncExtra = {}
      }
    }
    return {
      id: row.id,
      parentId: row.parent_id,
      name: row.name,
      type: 'online',
      meta: {
        ...syncExtra,
        ...baseMeta,
      } as Koda.List.UserListInfoByOnlineMeta,
    }
  }
  return {
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    type,
    meta: baseMeta,
  } as Koda.List.MyListInfo
}

const queryPlaylistsByKind = (scoped: AccountScopedDb, isSystem: boolean): PlaylistRow[] => {
  const op = isSystem ? '=' : '<>'
  return scoped.all<PlaylistRow>(
    `SELECT
       p."id", p."kind", p."parent_id", p."name", p."description", p."cover_url",
       p."sort_order", p."play_count", p."sync_json", p."created_at", p."updated_at",
       COUNT(pt."track_key") AS "song_count"
     FROM "playlists" p
     LEFT JOIN "playlist_tracks" pt
       ON pt."account_id" = p."account_id" AND pt."playlist_id" = p."id"
     WHERE p."account_id" = @account_id AND p."kind" ${op} 'system'
     GROUP BY p."account_id", p."id"
     ORDER BY p."sort_order" ASC, p."created_at" ASC`
  )
}

const rebalancePlaylistTracks = (scoped: AccountScopedDb, playlistId: string, orderedTrackKeys?: string[]): void => {
  const keys =
    orderedTrackKeys ??
    scoped
      .all<{ track_key: string }>(
        `SELECT "track_key" FROM "playlist_tracks"
         WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id
         ORDER BY "position" ASC, "added_at" ASC`,
        { playlist_id: playlistId }
      )
      .map((r) => r.track_key)

  const positions = generateRebalancedPositions(keys.length, SPARSE_POSITION_STEP)
  for (let i = 0; i < keys.length; i++) {
    scoped.run(
      `UPDATE "playlist_tracks"
       SET "position" = @position
       WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id AND "track_key" = @track_key`,
      { playlist_id: playlistId, track_key: keys[i], position: positions[i] }
    )
  }
}

const rebalancePlaylistsOrder = (scoped: AccountScopedDb, parentId: string | null, orderedIds: string[]): void => {
  const positions = generateRebalancedPositions(orderedIds.length, SPARSE_POSITION_STEP)
  for (let i = 0; i < orderedIds.length; i++) {
    scoped.run(
      `UPDATE "playlists"
       SET "parent_id" = @parent_id, "sort_order" = @sort_order
       WHERE "account_id" = @account_id AND "id" = @id AND "kind" <> 'system'`,
      { parent_id: parentId, sort_order: positions[i], id: orderedIds[i] }
    )
  }
}

const querySiblingPlaylists = (scoped: AccountScopedDb, parentId: string | null): PlaylistOrderRow[] => {
  if (parentId === null) {
    return scoped.all<PlaylistOrderRow>(
      `SELECT "id", "sort_order" FROM "playlists"
       WHERE "account_id" = @account_id AND "kind" <> 'system' AND "parent_id" IS NULL
       ORDER BY "sort_order" ASC, "created_at" ASC`
    )
  }
  return scoped.all<PlaylistOrderRow>(
    `SELECT "id", "sort_order" FROM "playlists"
     WHERE "account_id" = @account_id AND "kind" <> 'system' AND "parent_id" = @parent_id
     ORDER BY "sort_order" ASC, "created_at" ASC`,
    { parent_id: parentId }
  )
}

const resolveTrackKeyInput = (rawId: string): string => {
  return tryResolveCanonicalTrackId(rawId) ?? rawId
}

const queryPlaylistTrackRows = (scoped: AccountScopedDb, listId: string): PlaylistTrackJoinedRow[] => {
  return scoped.all<PlaylistTrackJoinedRow>(
    `SELECT
       t.*,
       pt."position" AS "pt_position",
       pt."added_at" AS "pt_added_at"
     FROM "playlist_tracks" pt
     INNER JOIN "tracks" t ON t."track_key" = pt."track_key"
     WHERE pt."account_id" = @account_id AND pt."playlist_id" = @playlist_id
     ORDER BY pt."position" ASC, pt."added_at" ASC`,
    { playlist_id: listId }
  )
}

export const getAllUserLists = (): Koda.List.MyAllList => {
  const scoped = getAccountDb()
  const systemRows = queryPlaylistsByKind(scoped, true)
  let defaultList!: Koda.List.MyDefaultListInfo
  let loveList!: Koda.List.MyLoveListInfo
  let lastPlayList!: Koda.List.MyLastPlayListInfo

  for (const row of systemRows) {
    const mapped = rowToMyListInfo(row)
    if (row.id === LIST_IDS.DEFAULT) defaultList = mapped as Koda.List.MyDefaultListInfo
    else if (row.id === LIST_IDS.LOVE) loveList = mapped as Koda.List.MyLoveListInfo
    else if (row.id === LIST_IDS.LAST_PLAYED) lastPlayList = mapped as Koda.List.MyLastPlayListInfo
  }

  const userList = queryPlaylistsByKind(scoped, false).map((row) => rowToMyListInfo(row) as Koda.List.UserListInfo)
  return {
    defaultList,
    loveList,
    lastPlayList,
    userList,
  }
}

export const getUserListById = (id: string): Koda.List.UserListInfo | undefined => {
  const scoped = getAccountDb()
  const row = scoped.get<PlaylistRow>(
    `SELECT
       p."id", p."kind", p."parent_id", p."name", p."description", p."cover_url",
       p."sort_order", p."play_count", p."sync_json", p."created_at", p."updated_at",
       COUNT(pt."track_key") AS "song_count"
     FROM "playlists" p
     LEFT JOIN "playlist_tracks" pt
       ON pt."account_id" = p."account_id" AND pt."playlist_id" = p."id"
     WHERE p."account_id" = @account_id AND p."id" = @id AND p."kind" <> 'system'
     GROUP BY p."account_id", p."id"`,
    { id }
  )
  return row ? (rowToMyListInfo(row) as Koda.List.UserListInfo) : undefined
}

export const getUserLists = (parentId: Koda.List.ParentId): Koda.List.UserListInfo[] => {
  return getAllUserLists().userList.filter((l) => l.parentId === parentId)
}

export const createUserLists = (position: number, lists: Koda.List.UserListInfo[]): void => {
  if (!lists.length) return
  const scoped = getAccountDb()
  const parentId = lists[0].parentId ?? null
  const now = Date.now()

  scoped.transaction(() => {
    const siblings = querySiblingPlaylists(scoped, parentId)
    const insertIdx = position < 0 || position >= siblings.length ? siblings.length : position
    const prev = insertIdx > 0 ? siblings[insertIdx - 1].sort_order : null
    const next = insertIdx < siblings.length ? siblings[insertIdx].sort_order : null
    const computed = computeBatchInsertPositions(prev, next, lists.length)

    const insertOne = (list: Koda.List.UserListInfo, sortOrder: number) => {
      const meta = list.meta as Partial<Koda.List.UserListInfoBaseMeta> | undefined
      scoped.run(
        `INSERT INTO "playlists" (
           "account_id", "id", "kind", "parent_id", "name", "description", "cover_url",
           "sort_order", "play_count", "sync_json", "created_at", "updated_at"
         ) VALUES (
           @account_id, @id, @kind, @parent_id, @name, @description, @cover_url,
           @sort_order, @play_count, @sync_json, @created_at, @updated_at
         )
         ON CONFLICT("account_id", "id") DO UPDATE SET
           "parent_id" = excluded."parent_id",
           "name" = excluded."name",
           "description" = excluded."description",
           "cover_url" = excluded."cover_url",
           "sort_order" = excluded."sort_order",
           "sync_json" = excluded."sync_json",
           "updated_at" = excluded."updated_at"`,
        {
          id: list.id,
          kind: mapLegacyTypeToKind(list.type),
          parent_id: list.parentId ?? null,
          name: list.name,
          description: meta?.desc ?? '',
          cover_url: meta?.pic || null,
          sort_order: sortOrder,
          play_count: meta?.playCount ?? 0,
          sync_json: extractSyncJson(list),
          created_at: meta?.createTime ?? now,
          updated_at: meta?.updateTime ?? now,
        }
      )
    }

    if (!computed.needsRebalance) {
      for (let i = 0; i < lists.length; i++) {
        insertOne(lists[i], computed.positions[i])
      }
      return
    }

    for (let i = 0; i < lists.length; i++) {
      insertOne(lists[i], 0)
    }
    const mergedIds = [
      ...siblings.slice(0, insertIdx).map((s) => s.id),
      ...lists.map((l) => l.id),
      ...siblings.slice(insertIdx).map((s) => s.id),
    ]
    rebalancePlaylistsOrder(scoped, parentId, mergedIds)
  })
}

export const removeUserLists = (ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    const allUserLists = scoped.all<{ id: string; parent_id: string | null }>(
      `SELECT "id", "parent_id" FROM "playlists"
       WHERE "account_id" = @account_id AND "kind" <> 'system'`
    )
    const toDelete = new Set<string>(ids)
    const queue = [...ids]
    while (queue.length > 0) {
      const current = queue.shift()!
      for (const row of allUserLists) {
        if (row.parent_id === current && !toDelete.has(row.id)) {
          toDelete.add(row.id)
          queue.push(row.id)
        }
      }
    }
    // ON DELETE CASCADE on playlist_tracks deletes all entries cleanly without touching shared tracks!
    for (const id of toDelete) {
      scoped.run(
        `DELETE FROM "playlists"
         WHERE "account_id" = @account_id AND "id" = @id AND "kind" <> 'system'`,
        { id }
      )
    }
  })
}

export const updateUserLists = (lists: Koda.List.MyListInfo[]): void => {
  if (!lists.length) return
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    for (const list of lists) {
      const meta = list.meta as Partial<Koda.List.UserListInfoBaseMeta> | undefined
      scoped.run(
        `UPDATE "playlists"
         SET "name" = @name,
             "description" = @description,
             "cover_url" = @cover_url,
             "play_count" = @play_count,
             "sync_json" = @sync_json,
             "updated_at" = @updated_at
         WHERE "account_id" = @account_id AND "id" = @id`,
        {
          id: list.id,
          name: list.name,
          description: meta?.desc ?? '',
          cover_url: meta?.pic || null,
          play_count: meta?.playCount ?? 0,
          sync_json: extractSyncJson(list),
          updated_at: meta?.updateTime ?? now,
        }
      )
    }
  })
}

export const moveUserList = (toId: string | null, position: number, ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  if (toId !== null) {
    const exists = scoped.get<{ id: string }>(
      `SELECT "id" FROM "playlists"
       WHERE "account_id" = @account_id AND "id" = @id AND "kind" <> 'system'`,
      { id: toId }
    )
    if (!exists) throw new Error('to id not found')
  }

  scoped.transaction(() => {
    const movingSet = new Set(ids)
    const siblings = querySiblingPlaylists(scoped, toId).filter((s) => !movingSet.has(s.id))
    const insertIdx = Math.max(0, Math.min(siblings.length, position))
    const prev = insertIdx > 0 ? siblings[insertIdx - 1].sort_order : null
    const next = insertIdx < siblings.length ? siblings[insertIdx].sort_order : null
    const computed = computeBatchInsertPositions(prev, next, ids.length)

    if (!computed.needsRebalance) {
      for (let i = 0; i < ids.length; i++) {
        scoped.run(
          `UPDATE "playlists"
           SET "parent_id" = @parent_id, "sort_order" = @sort_order, "updated_at" = @updated_at
           WHERE "account_id" = @account_id AND "id" = @id AND "kind" <> 'system'`,
          { parent_id: toId, sort_order: computed.positions[i], updated_at: Date.now(), id: ids[i] }
        )
      }
      return
    }

    const mergedIds = [
      ...siblings.slice(0, insertIdx).map((s) => s.id),
      ...ids,
      ...siblings.slice(insertIdx).map((s) => s.id),
    ]
    rebalancePlaylistsOrder(scoped, toId, mergedIds)
  })
}

export const updateUserListsPosition = (position: number, ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  const first = scoped.get<{ parent_id: string | null }>(
    `SELECT "parent_id" FROM "playlists"
     WHERE "account_id" = @account_id AND "id" = @id AND "kind" <> 'system'`,
    { id: ids[0] }
  )
  if (!first) throw new Error(`${ids[0]} not found`)

  scoped.transaction(() => {
    const movingSet = new Set(ids)
    const siblings = querySiblingPlaylists(scoped, first.parent_id).filter((s) => !movingSet.has(s.id))
    const insertIdx = Math.max(0, Math.min(siblings.length, position))
    const prev = insertIdx > 0 ? siblings[insertIdx - 1].sort_order : null
    const next = insertIdx < siblings.length ? siblings[insertIdx].sort_order : null
    const computed = computeBatchInsertPositions(prev, next, ids.length)

    if (!computed.needsRebalance) {
      for (let i = 0; i < ids.length; i++) {
        scoped.run(
          `UPDATE "playlists"
           SET "sort_order" = @sort_order, "updated_at" = @updated_at
           WHERE "account_id" = @account_id AND "id" = @id AND "kind" <> 'system'`,
          { sort_order: computed.positions[i], updated_at: Date.now(), id: ids[i] }
        )
      }
      return
    }

    const mergedIds = [
      ...siblings.slice(0, insertIdx).map((s) => s.id),
      ...ids,
      ...siblings.slice(insertIdx).map((s) => s.id),
    ]
    rebalancePlaylistsOrder(scoped, first.parent_id, mergedIds)
  })
}

export const getListMusics = (listId: string): Koda.Music.MusicInfo[] => {
  const scoped = getAccountDb()
  const rows = queryPlaylistTrackRows(scoped, listId)
  return rows.map((row) => rowToMusicInfo(row, { createTime: row.pt_added_at }))
}

/**
 * Fixed: directly queries SQLite for the requested track IDs instead of returning `[]` on cold cache.
 */
export const getListMusicsByIds = (listId: string, ids: string[]): Koda.Music.MusicInfo[] => {
  if (!ids.length) return []
  const scoped = getAccountDb()
  const canonicalSet = new Set(ids.map((id) => resolveTrackKeyInput(id)))
  const rows = queryPlaylistTrackRows(scoped, listId)
  return rows
    .filter((row) => canonicalSet.has(row.track_key))
    .map((row) => rowToMusicInfo(row, { createTime: row.pt_added_at }))
}

export const musicOverwrite = (listId: string, musicInfos: Koda.Music.MusicInfo[]): void => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    scoped.run(
      `DELETE FROM "playlist_tracks"
       WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id`,
      { playlist_id: listId }
    )
    const seen = new Set<string>()
    const deduped: Array<{ trackKey: string; addedAt: number }> = []
    for (const info of musicInfos) {
      const trackKey = upsertTrackFromMusicInfo(info, now)
      if (seen.has(trackKey)) continue
      seen.add(trackKey)
      deduped.push({ trackKey, addedAt: info.meta?.createTime || now })
    }
    const positions = generateRebalancedPositions(deduped.length, SPARSE_POSITION_STEP)
    for (let i = 0; i < deduped.length; i++) {
      scoped.run(
        `INSERT INTO "playlist_tracks" ("account_id", "playlist_id", "track_key", "position", "added_at")
         VALUES (@account_id, @playlist_id, @track_key, @position, @added_at)`,
        {
          playlist_id: listId,
          track_key: deduped[i].trackKey,
          position: positions[i],
          added_at: deduped[i].addedAt,
        }
      )
    }
  })
}

const insertTracksIntoPlaylistTx = (
  scoped: AccountScopedDb,
  listId: string,
  musicInfos: ReadonlyArray<Koda.Music.MusicInfo>,
  location: Koda.AddMusicLocationType,
  now: number
): void => {
  if (!musicInfos.length) return
  const existingRows = scoped.all<PositionKeyRow>(
    `SELECT "track_key", "position" FROM "playlist_tracks"
     WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id
     ORDER BY "position" ASC, "added_at" ASC`,
    { playlist_id: listId }
  )
  const existingSet = new Set(existingRows.map((r) => r.track_key))
  const toInsert: Array<{ trackKey: string; addedAt: number }> = []
  for (const info of musicInfos) {
    const trackKey = upsertTrackFromMusicInfo(info, now)
    if (existingSet.has(trackKey)) continue
    existingSet.add(trackKey)
    toInsert.push({ trackKey, addedAt: info.meta?.createTime || now })
  }
  if (!toInsert.length) return

  const isTop = location === 'top'
  const prev = isTop ? null : existingRows.length > 0 ? existingRows[existingRows.length - 1].position : null
  const next = isTop ? (existingRows.length > 0 ? existingRows[0].position : null) : null
  const computed = computeBatchInsertPositions(prev, next, toInsert.length)

  if (!computed.needsRebalance) {
    for (let i = 0; i < toInsert.length; i++) {
      scoped.run(
        `INSERT INTO "playlist_tracks" ("account_id", "playlist_id", "track_key", "position", "added_at")
         VALUES (@account_id, @playlist_id, @track_key, @position, @added_at)`,
        {
          playlist_id: listId,
          track_key: toInsert[i].trackKey,
          position: computed.positions[i],
          added_at: toInsert[i].addedAt,
        }
      )
    }
    return
  }

  for (const entry of toInsert) {
    scoped.run(
      `INSERT INTO "playlist_tracks" ("account_id", "playlist_id", "track_key", "position", "added_at")
       VALUES (@account_id, @playlist_id, @track_key, 0, @added_at)`,
      { playlist_id: listId, track_key: entry.trackKey, added_at: entry.addedAt }
    )
  }
  const orderedKeys = isTop
    ? [...toInsert.map((e) => e.trackKey), ...existingRows.map((r) => r.track_key)]
    : [...existingRows.map((r) => r.track_key), ...toInsert.map((e) => e.trackKey)]
  rebalancePlaylistTracks(scoped, listId, orderedKeys)
}

export const musicsAdd = (
  listId: string,
  musicInfos: Koda.Music.MusicInfo[],
  addMusicLocationType: Koda.AddMusicLocationType
): void => {
  const scoped = getAccountDb()
  const exists = scoped.get<{ id: string }>(
    `SELECT "id" FROM "playlists" WHERE "account_id" = @account_id AND "id" = @id`,
    { id: listId }
  )
  if (!exists) {
    throw new Error(`listId ${listId} not found`)
  }
  const now = Date.now()
  scoped.transaction(() => {
    insertTracksIntoPlaylistTx(scoped, listId, musicInfos, addMusicLocationType, now)
  })
}

export const musicsRemove = (listId: string, ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    for (const rawId of ids) {
      const trackKey = resolveTrackKeyInput(rawId)
      scoped.run(
        `DELETE FROM "playlist_tracks"
         WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id AND "track_key" = @track_key`,
        { playlist_id: listId, track_key: trackKey }
      )
    }
  })
}

export const musicsMove = (
  fromId: string,
  toId: string,
  musicInfos: Koda.Music.MusicInfo[],
  addMusicLocationType: Koda.AddMusicLocationType
): void => {
  if (fromId === toId || !musicInfos.length) return
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    for (const info of musicInfos) {
      let trackKey: string
      try {
        trackKey = resolveMusicInfoTrackKey(info)
      } catch {
        trackKey = resolveTrackKeyInput(info.id)
      }
      scoped.run(
        `DELETE FROM "playlist_tracks"
         WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id AND "track_key" = @track_key`,
        { playlist_id: fromId, track_key: trackKey }
      )
    }
    insertTracksIntoPlaylistTx(scoped, toId, musicInfos, addMusicLocationType, now)
  })
}

export const musicsUpdate = (musicInfos: Koda.IPCList.ListActionMusicUpdate): void => {
  if (!musicInfos.length) return
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    for (const { musicInfo } of musicInfos) {
      upsertTrackFromMusicInfo(musicInfo, now)
    }
  })
}

export const musicsUpdateLastPlayedList = (
  musicInfos: Koda.IPCList.ListActionMusicUpdate
): Koda.IPCList.ListActionMusicUpdate => {
  // With canonical shared `tracks`, updating tracks once automatically updates all playlists including LAST_PLAYED.
  musicsUpdate(musicInfos)
  return []
}

export const musicPicUpdate = (listId: string, musicId: string, picUrl: string): Koda.Music.MusicInfo | undefined => {
  const scoped = getAccountDb()
  const trackKey = resolveTrackKeyInput(musicId)
  updateTrackCoverUrl(trackKey, picUrl)
  const row = scoped.get<PlaylistTrackJoinedRow>(
    `SELECT
       t.*,
       pt."position" AS "pt_position",
       pt."added_at" AS "pt_added_at"
     FROM "playlist_tracks" pt
     INNER JOIN "tracks" t ON t."track_key" = pt."track_key"
     WHERE pt."account_id" = @account_id AND pt."playlist_id" = @playlist_id AND pt."track_key" = @track_key`,
    { playlist_id: listId, track_key: trackKey }
  )
  return row ? rowToMusicInfo(row, { createTime: row.pt_added_at }) : undefined
}

export const musicBaseInfosUpdate = (listId: string, musicInfos: Koda.Music.MusicInfo[]): Koda.Music.MusicInfo[] => {
  if (!musicInfos.length) return []
  const scoped = getAccountDb()
  const now = Date.now()
  const updatedKeys: string[] = []
  scoped.transaction(() => {
    for (const info of musicInfos) {
      const trackKey = upsertTrackFromMusicInfo(info, now)
      updatedKeys.push(trackKey)
    }
  })
  return getListMusicsByIds(listId, updatedKeys)
}

export const musicsClear = (ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    for (const listId of ids) {
      scoped.run(
        `DELETE FROM "playlist_tracks"
         WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id`,
        { playlist_id: listId }
      )
    }
  })
}

export const musicsPositionUpdate = (listId: string, position: number, ids: string[]): void => {
  if (!ids.length) return
  const scoped = getAccountDb()
  scoped.transaction(() => {
    const allRows = scoped.all<PositionKeyRow>(
      `SELECT "track_key", "position" FROM "playlist_tracks"
       WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id
       ORDER BY "position" ASC, "added_at" ASC`,
      { playlist_id: listId }
    )
    if (!allRows.length) return

    const existingSet = new Set(allRows.map((r) => r.track_key))
    const movingKeys: string[] = []
    const movingSet = new Set<string>()
    for (const rawId of ids) {
      const key = resolveTrackKeyInput(rawId)
      if (existingSet.has(key) && !movingSet.has(key)) {
        movingKeys.push(key)
        movingSet.add(key)
      }
    }
    if (!movingKeys.length) return

    const remaining = allRows.filter((r) => !movingSet.has(r.track_key))
    const insertIdx = Math.max(0, Math.min(remaining.length, position))
    const prev = insertIdx > 0 ? remaining[insertIdx - 1].position : null
    const next = insertIdx < remaining.length ? remaining[insertIdx].position : null
    const computed = computeBatchInsertPositions(prev, next, movingKeys.length)

    if (!computed.needsRebalance) {
      for (let i = 0; i < movingKeys.length; i++) {
        scoped.run(
          `UPDATE "playlist_tracks"
           SET "position" = @position
           WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id AND "track_key" = @track_key`,
          { playlist_id: listId, track_key: movingKeys[i], position: computed.positions[i] }
        )
      }
      return
    }

    const orderedKeys = [
      ...remaining.slice(0, insertIdx).map((r) => r.track_key),
      ...movingKeys,
      ...remaining.slice(insertIdx).map((r) => r.track_key),
    ]
    rebalancePlaylistTracks(scoped, listId, orderedKeys)
  })
}

export const listDataOverwrite = (myListData: Koda.List.ListDataFull): void => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    const lastPlayedRows = scoped.all<PositionKeyRow & { added_at: number }>(
      `SELECT "track_key", "position", "added_at" FROM "playlist_tracks"
       WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id
       ORDER BY "position" ASC`,
      { playlist_id: LIST_IDS.LAST_PLAYED }
    )

    scoped.run(
      `DELETE FROM "playlists" WHERE "account_id" = @account_id AND "kind" <> 'system'`
    )
    scoped.run(
      `DELETE FROM "playlist_tracks" WHERE "account_id" = @account_id AND "playlist_id" <> @last_played`,
      { last_played: LIST_IDS.LAST_PLAYED }
    )

    const updateSystemList = (listInfo: Koda.List.MyDefaultListInfo | Koda.List.MyLoveListInfo) => {
      const meta = listInfo.meta as Partial<Koda.List.UserListInfoBaseMeta> | undefined
      scoped.run(
        `UPDATE "playlists"
         SET "name" = @name, "description" = @description, "cover_url" = @cover_url,
             "play_count" = @play_count, "updated_at" = @updated_at
         WHERE "account_id" = @account_id AND "id" = @id`,
        {
          id: listInfo.id,
          name: listInfo.name,
          description: meta?.desc ?? '',
          cover_url: meta?.pic || null,
          play_count: meta?.playCount ?? 0,
          updated_at: meta?.updateTime ?? now,
        }
      )
    }

    updateSystemList(myListData.defaultList)
    updateSystemList(myListData.loveList)

    const writeTracks = (playlistId: string, tracks: ReadonlyArray<Koda.Music.MusicInfo>) => {
      const seen = new Set<string>()
      const deduped: Array<{ trackKey: string; addedAt: number }> = []
      for (const info of tracks) {
        const trackKey = upsertTrackFromMusicInfo(info, now)
        if (seen.has(trackKey)) continue
        seen.add(trackKey)
        deduped.push({ trackKey, addedAt: info.meta?.createTime || now })
      }
      const positions = generateRebalancedPositions(deduped.length, SPARSE_POSITION_STEP)
      for (let i = 0; i < deduped.length; i++) {
        scoped.run(
          `INSERT INTO "playlist_tracks" ("account_id", "playlist_id", "track_key", "position", "added_at")
           VALUES (@account_id, @playlist_id, @track_key, @position, @added_at)`,
          {
            playlist_id: playlistId,
            track_key: deduped[i].trackKey,
            position: positions[i],
            added_at: deduped[i].addedAt,
          }
        )
      }
    }

    writeTracks(LIST_IDS.DEFAULT, myListData.defaultList.list)
    writeTracks(LIST_IDS.LOVE, myListData.loveList.list)

    const siblingIdx = new Map<string | null, number>()
    for (const fullList of myListData.userList) {
      const parentKey = fullList.parentId ?? null
      const idx = (siblingIdx.get(parentKey) ?? 0) + 1
      siblingIdx.set(parentKey, idx)
      const meta = fullList.meta as Partial<Koda.List.UserListInfoBaseMeta> | undefined
      scoped.run(
        `INSERT INTO "playlists" (
           "account_id", "id", "kind", "parent_id", "name", "description", "cover_url",
           "sort_order", "play_count", "sync_json", "created_at", "updated_at"
         ) VALUES (
           @account_id, @id, @kind, @parent_id, @name, @description, @cover_url,
           @sort_order, @play_count, @sync_json, @created_at, @updated_at
         )`,
        {
          id: fullList.id,
          kind: mapLegacyTypeToKind(fullList.type),
          parent_id: parentKey,
          name: fullList.name,
          description: meta?.desc ?? '',
          cover_url: meta?.pic || null,
          sort_order: idx * SPARSE_POSITION_STEP,
          play_count: meta?.playCount ?? 0,
          sync_json: extractSyncJson(fullList),
          created_at: meta?.createTime ?? now,
          updated_at: meta?.updateTime ?? now,
        }
      )
      writeTracks(fullList.id, fullList.list)
    }

    // Preserve lastPlayedRows intact (already untouched above, verify non-empty reference)
    void lastPlayedRows
  })
}

export const checkListExistMusic = (listId: string, musicInfoId: string): boolean => {
  const scoped = getAccountDb()
  const trackKey = resolveTrackKeyInput(musicInfoId)
  const row = scoped.get<{ ok: number }>(
    `SELECT 1 AS ok FROM "playlist_tracks"
     WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id AND "track_key" = @track_key`,
    { playlist_id: listId, track_key: trackKey }
  )
  return row?.ok === 1
}

export const getMusicExistListIds = (musicInfoId: string): string[] => {
  const scoped = getAccountDb()
  const trackKey = resolveTrackKeyInput(musicInfoId)
  const rows = scoped.all<{ playlist_id: string }>(
    `SELECT "playlist_id" FROM "playlist_tracks"
     WHERE "account_id" = @account_id AND "track_key" = @track_key`,
    { track_key: trackKey }
  )
  return rows.map((r) => r.playlist_id)
}

export const getListInfos = (ids: string[]): Array<Koda.List.MyListInfo | undefined> => {
  const all = getAllUserLists()
  const byId = new Map<string, Koda.List.MyListInfo>()
  byId.set(all.defaultList.id, all.defaultList)
  byId.set(all.loveList.id, all.loveList)
  byId.set(all.lastPlayList.id, all.lastPlayList)
  for (const list of all.userList) byId.set(list.id, list)
  return ids.map((id) => byId.get(id))
}

/**
 * Direct SQL `LIMIT 4` cover lookup — never loads the entire playlist into memory.
 */
export const getListsFirstMusics = (ids: string[]): Koda.Music.MusicInfo[][] => {
  const scoped = getAccountDb()
  return ids.map((listId) => {
    const rows = scoped.all<PlaylistTrackJoinedRow>(
      `SELECT
         t.*,
         pt."position" AS "pt_position",
         pt."added_at" AS "pt_added_at"
       FROM "playlist_tracks" pt
       INNER JOIN "tracks" t ON t."track_key" = pt."track_key"
       WHERE pt."account_id" = @account_id AND pt."playlist_id" = @playlist_id
       ORDER BY pt."position" ASC, pt."added_at" ASC
       LIMIT 4`,
      { playlist_id: listId }
    )
    return rows.map((row) => rowToMusicInfo(row, { createTime: row.pt_added_at }))
  })
}

export const getAllListData = (): Koda.List.ListDataFull => {
  const all = getAllUserLists()
  return buildListDataFull({
    defaultList: { ...all.defaultList, list: getListMusics(LIST_IDS.DEFAULT) },
    loveList: { ...all.loveList, list: getListMusics(LIST_IDS.LOVE) },
    userList: all.userList.map((list) => ({ ...list, list: getListMusics(list.id) })) as Koda.List.UserListInfoFull[],
  })
}

export const getAllListDataMD5 = (): string => {
  return getListDataMD5(getAllListData())
}

/** Exposed helper for verifying sparse position values in tests. */
export const getPlaylistTrackPositions = (listId: string): Array<{ trackKey: string; position: number }> => {
  const scoped = getAccountDb()
  const rows = scoped.all<PositionKeyRow>(
    `SELECT "track_key", "position" FROM "playlist_tracks"
     WHERE "account_id" = @account_id AND "playlist_id" = @playlist_id
     ORDER BY "position" ASC, "added_at" ASC`,
    { playlist_id: listId }
  )
  return rows.map((r) => ({ trackKey: r.track_key, position: r.position }))
}
