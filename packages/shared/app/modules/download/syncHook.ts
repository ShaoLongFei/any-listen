import { LIST_IDS } from '@any-listen/common/constants'

import { getCurrentAccountScope } from '../../common/accountScope'
import { buildDownloadTrackKey } from './quality'

export type GetUserListById = (
  listId: string
) => Promise<AnyListen.List.MyListInfo | null | undefined> | AnyListen.List.MyListInfo | null | undefined

export type GetAllUserLists = (
  scope: string
) => Promise<AnyListen.List.MyAllList | null | undefined> | AnyListen.List.MyAllList | null | undefined

export interface PlaylistSyncManager {
  getOverview: (scope: string) => Promise<AnyListen.DownloadV2.DownloadOverview>
  getCollection: (
    scope: string,
    collectionId: string
  ) => Promise<AnyListen.DownloadV2.DownloadCollectionRecord | null>
  findAutoSyncCollectionByUserListId: (
    scope: string,
    userListId: string
  ) => Promise<AnyListen.DownloadV2.DownloadCollectionRecord | null>
  getCollectionTracks: (
    scope: string,
    collectionId: string
  ) => Promise<AnyListen.DownloadV2.DownloadCollectionTrackRecord[]>
  enqueueCollection: (scope: string, req: AnyListen.DownloadV2.EnqueueCollectionRequest) => Promise<void>
  detachTrackFromCollection: (scope: string, collectionId: string, trackKey: string) => Promise<void>
  removeCollection: (scope: string, collectionId: string) => Promise<void>
  syncUserPlaylistMeta: (
    scope: string,
    collectionId: string,
    patch: { name?: string; coverUrl?: string | null; totalCount?: number }
  ) => Promise<unknown>
}

export type PlaylistSyncEventName =
  | 'list_music_add'
  | 'list_music_remove'
  | 'list_music_overwrite'
  | 'list_music_move'
  | 'list_music_clear'
  | 'list_update'
  | 'list_remove'

export interface PlaylistListEventsLike {
  on: <K extends PlaylistSyncEventName>(event: K, listener: (...args: any[]) => any) => unknown
  off: <K extends PlaylistSyncEventName>(event: K, listener: (...args: any[]) => any) => unknown
}

export interface PlaylistSyncDeps {
  getUserListById: GetUserListById
  getAllUserLists?: GetAllUserLists
  getCurrentScope?: () => string
  onError?: (error: unknown) => void
}

const isSystemExcludedListId = (listId: string): boolean =>
  !listId || listId === LIST_IDS.DEFAULT || listId === LIST_IDS.LAST_PLAYED

const userCollectionId = (listId: string): string => `user:${listId}`

const extractTrackIds = (
  ct: AnyListen.DownloadV2.DownloadCollectionTrackRecord
): { id?: string; musicId?: string } => {
  try {
    const parsed = JSON.parse(ct.trackJson) as Partial<AnyListen.Music.MusicInfo>
    return {
      id: typeof parsed.id === 'string' ? parsed.id : undefined,
      musicId: typeof parsed.meta?.musicId === 'string' ? parsed.meta.musicId : ct.track?.musicId,
    }
  } catch {
    return { musicId: ct.track?.musicId }
  }
}

const resolveRemovedTrackKeys = (
  colTracks: AnyListen.DownloadV2.DownloadCollectionTrackRecord[],
  removedIds: string[]
): string[] => {
  const idSet = new Set(removedIds)
  const matchedIds = new Set<string>()
  const trackKeys = new Set<string>()
  const parsedTracks = colTracks.map((ct) => ({ ct, ids: extractTrackIds(ct) }))

  // Prefer exact musicInfo.id matches so identical raw meta.musicId across platforms never collide.
  for (const { ct, ids } of parsedTracks) {
    if (ids.id && idSet.has(ids.id)) {
      trackKeys.add(ct.trackKey)
      matchedIds.add(ids.id)
    }
  }
  const unmatchedIds = new Set(removedIds.filter((id) => !matchedIds.has(id)))
  if (unmatchedIds.size > 0) {
    for (const { ct, ids } of parsedTracks) {
      if (ids.musicId && unmatchedIds.has(ids.musicId)) {
        trackKeys.add(ct.trackKey)
      }
    }
  }
  return [...trackKeys]
}

const buildCollectionMeta = (
  col: AnyListen.DownloadV2.DownloadCollectionRecord,
  listId: string,
  list?: AnyListen.List.MyListInfo | null
): AnyListen.DownloadV2.EnqueueCollectionMeta => ({
  collectionId: col.collectionId,
  kind: 'user',
  sourceListId: listId,
  sourcePlatform: col.sourcePlatform ?? null,
  name: list?.name || col.name,
  author: col.author ?? null,
  description: col.description ?? null,
  coverUrl: col.coverUrl ?? null,
})

export const attachPlaylistDownloadSync = (
  manager: PlaylistSyncManager,
  listEvents: PlaylistListEventsLike,
  deps: PlaylistSyncDeps
): (() => void) => {
  const getScope = deps.getCurrentScope ?? getCurrentAccountScope
  const scopeQueues = new Map<string, Promise<void>>()
  let disposed = false

  const enqueueScopedWork = (scope: string, task: () => Promise<void>) => {
    const prev = scopeQueues.get(scope) ?? Promise.resolve()
    const next = prev
      .then(async () => {
        if (disposed) return
        await task()
      })
      .catch((err) => {
        deps.onError?.(err)
      })
    scopeQueues.set(scope, next)
    void next.finally(() => {
      if (scopeQueues.get(scope) === next) {
        scopeQueues.delete(scope)
      }
    })
  }

  const resolveSyncableAutoSyncCollection = async (
    scope: string,
    listId: string
  ): Promise<{ list: AnyListen.List.MyListInfo | null; col: AnyListen.DownloadV2.DownloadCollectionRecord } | null> => {
    if (isSystemExcludedListId(listId)) return null
    let list: AnyListen.List.MyListInfo | null = null
    if (listId !== LIST_IDS.LOVE) {
      list = (await deps.getUserListById(listId)) ?? null
      if (list?.type !== 'general') return null
    }
    const col = await manager.findAutoSyncCollectionByUserListId(scope, listId)
    if (!col || col.kind !== 'user' || !col.autoSync) return null
    return { list, col }
  }

  const handleTracksAdd = async (
    scope: string,
    listId: string,
    musicInfos: AnyListen.Music.MusicInfo[]
  ) => {
    if (!Array.isArray(musicInfos) || musicInfos.length === 0) return
    const target = await resolveSyncableAutoSyncCollection(scope, listId)
    if (!target) return
    await manager.enqueueCollection(scope, {
      collection: buildCollectionMeta(target.col, listId, target.list),
      tracks: musicInfos,
      quality: target.col.preferredQuality,
      autoSync: true,
      merge: true,
    })
  }

  const handleTracksRemove = async (scope: string, listId: string, ids: string[]) => {
    if (!Array.isArray(ids) || ids.length === 0) return
    const target = await resolveSyncableAutoSyncCollection(scope, listId)
    if (!target) return
    const colTracks = await manager.getCollectionTracks(scope, target.col.collectionId)
    const removedKeys = resolveRemovedTrackKeys(colTracks, ids)
    for (const trackKey of removedKeys) {
      await manager.detachTrackFromCollection(scope, target.col.collectionId, trackKey)
    }
  }

  const handleTracksOverwrite = async (
    scope: string,
    listId: string,
    musicInfos: AnyListen.Music.MusicInfo[]
  ) => {
    if (!Array.isArray(musicInfos)) return
    const target = await resolveSyncableAutoSyncCollection(scope, listId)
    if (!target) return
    const existingTracks = await manager.getCollectionTracks(scope, target.col.collectionId)
    const existingKeys = new Set(existingTracks.map((ct) => ct.trackKey))
    const nextKeys = new Set(musicInfos.map((track) => buildDownloadTrackKey(track)))

    for (const existingKey of existingKeys) {
      if (!nextKeys.has(existingKey)) {
        await manager.detachTrackFromCollection(scope, target.col.collectionId, existingKey)
      }
    }
    const addedTracks = musicInfos.filter((track) => !existingKeys.has(buildDownloadTrackKey(track)))
    if (addedTracks.length > 0) {
      await manager.enqueueCollection(scope, {
        collection: buildCollectionMeta(target.col, listId, target.list),
        tracks: addedTracks,
        quality: target.col.preferredQuality,
        autoSync: true,
        merge: true,
      })
    }
  }

  const handleTracksClear = async (scope: string, listIds: string[]) => {
    if (!Array.isArray(listIds) || listIds.length === 0) return
    for (const listId of listIds) {
      const target = await resolveSyncableAutoSyncCollection(scope, listId)
      if (!target) continue
      const existingTracks = await manager.getCollectionTracks(scope, target.col.collectionId)
      for (const ct of existingTracks) {
        await manager.detachTrackFromCollection(scope, target.col.collectionId, ct.trackKey)
      }
    }
  }

  const onListMusicAdd = (listId: string, musicInfos: AnyListen.Music.MusicInfo[]) => {
    const scope = getScope()
    if (isSystemExcludedListId(listId)) return
    enqueueScopedWork(scope, () => handleTracksAdd(scope, listId, musicInfos))
  }

  const onListMusicRemove = (listId: string, ids: string[]) => {
    const scope = getScope()
    if (isSystemExcludedListId(listId)) return
    enqueueScopedWork(scope, () => handleTracksRemove(scope, listId, ids))
  }

  const onListMusicOverwrite = (listId: string, musicInfos: AnyListen.Music.MusicInfo[]) => {
    const scope = getScope()
    if (isSystemExcludedListId(listId)) return
    enqueueScopedWork(scope, () => handleTracksOverwrite(scope, listId, musicInfos))
  }

  const onListMusicMove = (fromId: string, toId: string, musicInfos: AnyListen.Music.MusicInfo[]) => {
    const scope = getScope()
    if (!Array.isArray(musicInfos) || musicInfos.length === 0) return
    if (fromId === toId) return
    enqueueScopedWork(scope, async () => {
      if (!isSystemExcludedListId(fromId)) {
        await handleTracksRemove(
          scope,
          fromId,
          musicInfos.map((m) => m.id)
        )
      }
      if (!isSystemExcludedListId(toId)) {
        await handleTracksAdd(scope, toId, musicInfos)
      }
    })
  }

  const onListMusicClear = (ids: string[]) => {
    const scope = getScope()
    enqueueScopedWork(scope, () => handleTracksClear(scope, ids))
  }

  const onListUpdate = (lists: unknown) => {
    const scope = getScope()
    // musicListEvent.list_move mistakenly emits 'list_update' with (id, position, ids, isRemote).
    if (!Array.isArray(lists)) return
    enqueueScopedWork(scope, async () => {
      for (const raw of lists) {
        const list = raw as AnyListen.List.MyListInfo | undefined
        if (!list?.id || isSystemExcludedListId(list.id)) continue
        if (list.id !== LIST_IDS.LOVE && list.type !== 'general') continue
        const col = await manager.findAutoSyncCollectionByUserListId(scope, list.id)
        if (!col || col.kind !== 'user' || !col.autoSync) continue
        if (list.name && list.name !== col.name) {
          await manager.syncUserPlaylistMeta(scope, col.collectionId, { name: list.name })
        }
      }
    })
  }

  const onListRemove = (ids: string[]) => {
    const scope = getScope()
    if (!Array.isArray(ids) || ids.length === 0) return
    enqueueScopedWork(scope, async () => {
      const removedCollectionIds = new Set<string>()
      for (const listId of ids) {
        if (isSystemExcludedListId(listId)) continue
        // musicListEvent deletes lists from DB before emitting list_remove, so rely on the
        // stored collection record (online collections live under online:<source>:<id>, not user:<id>).
        const col = await manager.getCollection(scope, userCollectionId(listId))
        if (col && col.kind === 'user' && col.autoSync) {
          await manager.removeCollection(scope, col.collectionId)
          removedCollectionIds.add(col.collectionId)
        }
      }
      if (!deps.getAllUserLists) return
      const allLists = await deps.getAllUserLists(scope)
      if (!allLists) return
      const remainingListIds = new Set<string>([
        LIST_IDS.LOVE,
        ...allLists.userList.map((list) => list.id),
      ])
      const overview = await manager.getOverview(scope)
      for (const col of overview.collections) {
        if (removedCollectionIds.has(col.collectionId)) continue
        if (col.kind !== 'user' || !col.autoSync) continue
        if (isSystemExcludedListId(col.sourceListId)) continue
        if (!remainingListIds.has(col.sourceListId)) {
          await manager.removeCollection(scope, col.collectionId)
        }
      }
    })
  }

  listEvents.on('list_music_add', onListMusicAdd)
  listEvents.on('list_music_remove', onListMusicRemove)
  listEvents.on('list_music_overwrite', onListMusicOverwrite)
  listEvents.on('list_music_move', onListMusicMove)
  listEvents.on('list_music_clear', onListMusicClear)
  listEvents.on('list_update', onListUpdate)
  listEvents.on('list_remove', onListRemove)

  return () => {
    disposed = true
    listEvents.off('list_music_add', onListMusicAdd)
    listEvents.off('list_music_remove', onListMusicRemove)
    listEvents.off('list_music_overwrite', onListMusicOverwrite)
    listEvents.off('list_music_move', onListMusicMove)
    listEvents.off('list_music_clear', onListMusicClear)
    listEvents.off('list_update', onListUpdate)
    listEvents.off('list_remove', onListRemove)
  }
}
