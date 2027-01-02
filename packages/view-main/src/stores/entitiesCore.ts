import { LIST_IDS } from '@koda/common/constants'
import { buildTrackIdFromMusicInfo, canonicalizeTrackId, type TrackId } from '@koda/common/trackId'

export type { TrackId }

export interface TrackMetadataPatch {
  readonly name?: string
  readonly singer?: string
  readonly interval?: string | null
  readonly meta?: Partial<Koda.Music.MusicInfoMeta_online>
}

export interface TrackEntityUpdateEvent {
  readonly trackId: TrackId
  readonly track: Koda.Music.MusicInfo
  readonly affectedPlaylistIds: readonly string[]
  readonly textFieldsChanged: boolean
}

export type TrackEntityListener = (event: TrackEntityUpdateEvent) => void

export const tryCanonicalizeTrackIdString = (rawId: string): TrackId => {
  try {
    return canonicalizeTrackId(rawId)
  } catch {
    return rawId
  }
}

export const resolveCanonicalTrackId = (
  musicInfo: Pick<Koda.Music.MusicInfo, 'id' | 'meta'>
): TrackId => {
  try {
    return buildTrackIdFromMusicInfo(musicInfo)
  } catch {
    return musicInfo.id
  }
}

export const isSystemListId = (id: string): boolean => {
  return id === LIST_IDS.DEFAULT || id === LIST_IDS.LOVE || id === LIST_IDS.LAST_PLAYED
}

export const derivePlaylistChildren = (
  playlistsById: ReadonlyMap<string, Koda.List.MyListInfo>,
  userListOrder: readonly string[]
): Map<Koda.List.ParentId, Koda.List.UserListInfo[]> => {
  const children = new Map<Koda.List.ParentId, Koda.List.UserListInfo[]>()
  for (const id of userListOrder) {
    const info = playlistsById.get(id)
    if (!info || info.type === 'default') continue
    let bucket = children.get(info.parentId)
    if (!bucket) {
      bucket = []
      children.set(info.parentId, bucket)
    }
    bucket.push(info)
  }
  return children
}

const mergeTrackEntity = (
  target: Koda.Music.MusicInfo,
  incoming: Koda.Music.MusicInfo | TrackMetadataPatch
): Koda.Music.MusicInfo => {
  if (incoming.name !== undefined) target.name = incoming.name
  if (incoming.singer !== undefined) target.singer = incoming.singer
  if (incoming.interval !== undefined) target.interval = incoming.interval
  if (incoming.meta !== undefined) {
    const mergedMeta: Koda.Music.MusicInfoMeta_online = {
      ...target.meta,
      ...incoming.meta,
    }
    // Preserve non-empty cover URL if incoming metadata carries null/undefined unless explicitly updated via updateTrackCover.
    if (incoming.meta.picUrl === undefined && target.meta.picUrl !== undefined) {
      mergedMeta.picUrl = target.meta.picUrl
    }
    target.meta = mergedMeta
  }
  return target
}

/**
 * Pure normalized entity store core for tracks and playlists.
 * Single source of truth:
 * - `tracksById` stores one canonical `Koda.Music.MusicInfo` instance per canonical `TrackId`.
 * - `playlistsById` stores all system & user playlist metadata in one map.
 * - `playlistTrackIds` stores only `TrackId[]` per playlist (eliminating N copies across playlists).
 * - `playlistChildren` is derived from `playlistsById` + `userListOrder` (eliminating dual-index sync).
 */
export class EntityStoreCore {
  readonly tracksById = new Map<TrackId, Koda.Music.MusicInfo>()
  readonly playlistsById = new Map<string, Koda.List.MyListInfo>()
  readonly playlistTrackIds = new Map<string, TrackId[]>()

  private readonly playlistTrackIdSets = new Map<string, Set<TrackId>>()
  private userListOrder: string[] = []
  private readonly legacyIdToTrackId = new Map<string, TrackId>()
  private readonly listeners = new Set<TrackEntityListener>()

  onTrackUpdated(listener: TrackEntityListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitTrackUpdated(
    trackId: TrackId,
    track: Koda.Music.MusicInfo,
    textFieldsChanged = true
  ): TrackEntityUpdateEvent {
    const event: TrackEntityUpdateEvent = {
      trackId,
      track,
      affectedPlaylistIds: this.findPlaylistsContainingTrack(trackId),
      textFieldsChanged,
    }
    for (const listener of this.listeners) {
      listener(event)
    }
    return event
  }

  resolveTrackId(trackOrId: string | Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): TrackId {
    if (typeof trackOrId === 'string') {
      if (this.tracksById.has(trackOrId)) return trackOrId
      const mapped = this.legacyIdToTrackId.get(trackOrId)
      if (mapped) return mapped
      return tryCanonicalizeTrackIdString(trackOrId)
    }
    return resolveCanonicalTrackId(trackOrId)
  }

  getTrack(trackOrId: string | Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): Koda.Music.MusicInfo | undefined {
    const trackId = this.resolveTrackId(trackOrId)
    return this.tracksById.get(trackId)
  }

  upsertTrack(musicInfo: Koda.Music.MusicInfo): Koda.Music.MusicInfo {
    const trackId = resolveCanonicalTrackId(musicInfo)
    this.legacyIdToTrackId.set(musicInfo.id, trackId)
    const existing = this.tracksById.get(trackId)
    if (existing) {
      if (existing !== musicInfo) {
        mergeTrackEntity(existing, musicInfo)
      }
      return existing
    }
    const entity: Koda.Music.MusicInfo = {
      ...musicInfo,
      meta: { ...musicInfo.meta },
    }
    this.tracksById.set(trackId, entity)
    return entity
  }

  upsertTracks(musicInfos: readonly Koda.Music.MusicInfo[]): Koda.Music.MusicInfo[] {
    return musicInfos.map((info) => this.upsertTrack(info))
  }

  patchTrack(
    trackOrId: string | Koda.Music.MusicInfo,
    patch: TrackMetadataPatch
  ): TrackEntityUpdateEvent | null {
    let entity: Koda.Music.MusicInfo | undefined
    let trackId: TrackId

    let prevName: string
    let prevSinger: string
    let prevInterval: string | null
    let prevAlbum: string | undefined

    if (typeof trackOrId === 'string') {
      trackId = this.resolveTrackId(trackOrId)
      entity = this.tracksById.get(trackId)
      if (!entity) return null
      prevName = entity.name
      prevSinger = entity.singer
      prevInterval = entity.interval
      prevAlbum = entity.meta.albumName
      mergeTrackEntity(entity, patch)
    } else {
      trackId = resolveCanonicalTrackId(trackOrId)
      entity = this.tracksById.get(trackId)
      if (!entity) {
        entity = this.upsertTrack(trackOrId)
      }
      prevName = entity.name
      prevSinger = entity.singer
      prevInterval = entity.interval
      prevAlbum = entity.meta.albumName
      mergeTrackEntity(entity, patch)
    }

    const textFieldsChanged =
      entity.name !== prevName ||
      entity.singer !== prevSinger ||
      entity.interval !== prevInterval ||
      entity.meta.albumName !== prevAlbum

    return this.emitTrackUpdated(trackId, entity, textFieldsChanged)
  }

  updateTrackCover(
    trackOrId: string | Koda.Music.MusicInfo,
    picUrl: string | null
  ): TrackEntityUpdateEvent | null {
    let trackId: TrackId
    let entity: Koda.Music.MusicInfo | undefined

    if (typeof trackOrId === 'string') {
      trackId = this.resolveTrackId(trackOrId)
      entity = this.tracksById.get(trackId)
      if (!entity) return null
    } else {
      trackId = resolveCanonicalTrackId(trackOrId)
      entity = this.tracksById.get(trackId) ?? this.upsertTrack(trackOrId)
    }

    if (entity.meta.picUrl === picUrl) {
      return null
    }
    entity.meta = {
      ...entity.meta,
      picUrl,
    }
    return this.emitTrackUpdated(trackId, entity, false)
  }

  updateTrackInterval(
    trackOrId: string | Koda.Music.MusicInfo,
    interval: string | null
  ): TrackEntityUpdateEvent | null {
    let trackId: TrackId
    let entity: Koda.Music.MusicInfo | undefined

    if (typeof trackOrId === 'string') {
      trackId = this.resolveTrackId(trackOrId)
      entity = this.tracksById.get(trackId)
      if (!entity) return null
    } else {
      trackId = resolveCanonicalTrackId(trackOrId)
      entity = this.tracksById.get(trackId) ?? this.upsertTrack(trackOrId)
    }

    if (entity.interval === interval) {
      return null
    }
    entity.interval = interval
    return this.emitTrackUpdated(trackId, entity)
  }

  // ---- Playlists ----

  setSystemPlaylist(
    info: Koda.List.MyDefaultListInfo | Koda.List.MyLoveListInfo | Koda.List.MyLastPlayListInfo
  ): void {
    this.playlistsById.set(info.id, info)
  }

  getPlaylist(id: string): Koda.List.MyListInfo | undefined {
    return this.playlistsById.get(id)
  }

  hasPlaylist(id: string): boolean {
    return this.playlistsById.has(id)
  }

  getUserLists(): Koda.List.UserListInfo[] {
    const out: Koda.List.UserListInfo[] = []
    for (const id of this.userListOrder) {
      const info = this.playlistsById.get(id)
      if (info && info.type !== 'default') {
        out.push(info)
      }
    }
    return out
  }

  getPlaylistChildrenMap(): Map<Koda.List.ParentId, Koda.List.UserListInfo[]> {
    return derivePlaylistChildren(this.playlistsById, this.userListOrder)
  }

  getSubUserLists(parentId: Koda.List.ParentId): Koda.List.UserListInfo[] {
    return this.getPlaylistChildrenMap().get(parentId) ?? []
  }

  setUserLists(lists: readonly Koda.List.UserListInfo[]): Koda.List.UserListInfo[] {
    for (const oldId of this.userListOrder) {
      this.playlistsById.delete(oldId)
    }
    this.userListOrder = []
    const seen = new Set<string>()
    for (const list of lists) {
      if (seen.has(list.id)) continue
      seen.add(list.id)
      this.playlistsById.set(list.id, list)
      this.userListOrder.push(list.id)
    }
    return this.getUserLists()
  }

  createUserList(info: Koda.List.UserListInfo, position: number): void {
    if (this.playlistsById.has(info.id)) {
      throw new Error('duplicate list id')
    }
    const siblings = this.getSubUserLists(info.parentId)
    this.playlistsById.set(info.id, info)

    if (position < 0 || position >= siblings.length) {
      this.userListOrder.push(info.id)
    } else {
      const anchorId = siblings[position]?.id
      const anchorOrderIdx = anchorId ? this.userListOrder.indexOf(anchorId) : -1
      if (anchorOrderIdx < 0) {
        this.userListOrder.push(info.id)
      } else {
        this.userListOrder.splice(anchorOrderIdx, 0, info.id)
      }
    }
  }

  updatePlaylist(info: Koda.List.MyListInfo): boolean {
    const existing = this.playlistsById.get(info.id)
    if (!existing) return false
    if (existing.type === 'default') {
      existing.meta = {
        ...existing.meta,
        playCount: info.meta.playCount,
        updateTime: info.meta.updateTime,
        desc: info.meta.desc,
        songCount: info.meta.songCount,
        pic: info.meta.pic,
      }
      return true
    }
    existing.name = info.name
    existing.meta = info.meta
    return true
  }

  getAllSubListIds(parentId: NonNullable<Koda.List.ParentId>): string[] {
    const childrenMap = this.getPlaylistChildrenMap()
    const queue = (childrenMap.get(parentId) ?? []).map((l) => l.id)
    const ids = [...queue]
    while (queue.length) {
      const nextId = queue.shift()!
      const kids = childrenMap.get(nextId) ?? []
      for (const kid of kids) {
        ids.push(kid.id)
        queue.push(kid.id)
      }
    }
    return ids
  }

  removeUserLists(ids: readonly string[]): {
    readonly removedIds: string[]
    readonly changedSubListIds: Array<Koda.List.ParentId>
  } {
    const allIds = new Set<string>()
    for (const id of ids) {
      allIds.add(id)
      for (const subId of this.getAllSubListIds(id)) {
        allIds.add(subId)
      }
    }

    const removedIds: string[] = []
    const changedSubListIds = new Set<Koda.List.ParentId>()

    for (const id of allIds) {
      const info = this.playlistsById.get(id)
      if (!info || info.type === 'default') continue
      this.playlistsById.delete(id)
      this.playlistTrackIds.delete(id)
      this.playlistTrackIdSets.delete(id)
      changedSubListIds.add(info.parentId)
      changedSubListIds.add(id)
      removedIds.push(id)
    }

    if (removedIds.length > 0) {
      const removedSet = new Set(removedIds)
      this.userListOrder = this.userListOrder.filter((id) => !removedSet.has(id))
    }

    return {
      removedIds,
      changedSubListIds: Array.from(changedSubListIds),
    }
  }

  moveUserLists(
    toId: Koda.List.ParentId,
    position: number,
    ids: readonly string[]
  ): Array<Koda.List.ParentId> {
    if (toId !== null) {
      const targetInfo = this.playlistsById.get(toId)
      if (!targetInfo || targetInfo.type === 'default') {
        throw new Error('to id not found')
      }
    }

    // Never mutate the caller's `ids` array!
    const idSet = new Set(ids)
    const changedSubListIds = new Set<Koda.List.ParentId>([toId])
    const moved: Koda.List.UserListInfo[] = []
    const remainingOrder: string[] = []

    const now = Date.now()
    const total = Math.max(1, this.userListOrder.length)
    const step = 1 / total
    let count = 0

    for (const orderId of this.userListOrder) {
      const info = this.playlistsById.get(orderId)
      if (!info || info.type === 'default') continue
      if (idSet.has(orderId)) {
        changedSubListIds.add(info.parentId)
        info.parentId = toId
        info.meta = {
          ...info.meta,
          posTime: now + count++ * step,
        }
        moved.push(info)
      } else {
        remainingOrder.push(orderId)
      }
    }

    if (moved.length === 0) {
      return Array.from(changedSubListIds)
    }

    const siblingsInTarget = remainingOrder.filter((id) => {
      const info = this.playlistsById.get(id)
      return info && info.type !== 'default' && info.parentId === toId
    })
    const clampedPos = Math.max(0, Math.min(position, siblingsInTarget.length))
    const movedIds = moved.map((m) => m.id)

    if (clampedPos >= siblingsInTarget.length) {
      remainingOrder.push(...movedIds)
    } else {
      const anchorId = siblingsInTarget[clampedPos]
      const anchorIdx = remainingOrder.indexOf(anchorId)
      if (anchorIdx < 0) {
        remainingOrder.push(...movedIds)
      } else {
        remainingOrder.splice(anchorIdx, 0, ...movedIds)
      }
    }

    this.userListOrder = remainingOrder
    return Array.from(changedSubListIds)
  }

  reorderUserLists(position: number, ids: readonly string[]): Array<Koda.List.ParentId> {
    if (!this.userListOrder.length || !ids.length) return []

    const movedIds: string[] = []
    const movedSet = new Set<string>()
    const changedParents = new Set<Koda.List.ParentId>()
    const now = Date.now()

    for (const id of ids) {
      const info = this.playlistsById.get(id)
      if (!info || info.type === 'default' || movedSet.has(id)) continue
      info.meta = { ...info.meta, posTime: now }
      movedSet.add(id)
      movedIds.push(id)
      changedParents.add(info.parentId)
    }

    if (!movedIds.length) return []

    const remaining = this.userListOrder.filter((id) => !movedSet.has(id))
    const clampedPos = Math.max(0, Math.min(position, remaining.length))
    remaining.splice(clampedPos, 0, ...movedIds)
    this.userListOrder = remaining

    return Array.from(changedParents)
  }

  // ---- Playlist Track Membership ----

  hasPlaylistTracks(listId: string): boolean {
    return this.playlistTrackIds.has(listId)
  }

  hasPlaylistTrack(listId: string, trackOrId: string | Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): boolean {
    const idSet = this.playlistTrackIdSets.get(listId)
    if (!idSet) return false
    const trackId = this.resolveTrackId(trackOrId)
    return idSet.has(trackId)
  }

  setPlaylistTracks(listId: string, musicInfos: readonly Koda.Music.MusicInfo[]): Koda.Music.MusicInfo[] {
    const entities = this.upsertTracks(musicInfos)
    const ids = entities.map((m) => resolveCanonicalTrackId(m))
    this.playlistTrackIds.set(listId, ids)
    this.playlistTrackIdSets.set(listId, new Set(ids))
    return entities
  }

  getPlaylistTracks(listId: string): Koda.Music.MusicInfo[] {
    const ids = this.playlistTrackIds.get(listId)
    if (!ids) return []
    const out: Koda.Music.MusicInfo[] = []
    for (const trackId of ids) {
      const entity = this.tracksById.get(trackId)
      if (entity) out.push(entity)
    }
    return out
  }

  addPlaylistTracks(
    listId: string,
    musicInfos: readonly Koda.Music.MusicInfo[],
    location: Koda.AddMusicLocationType
  ): boolean {
    const existingIds = this.playlistTrackIds.get(listId)
    if (!existingIds) return false

    let existingSet = this.playlistTrackIdSets.get(listId)
    if (!existingSet) {
      existingSet = new Set<TrackId>(existingIds)
      this.playlistTrackIdSets.set(listId, existingSet)
    }
    const incomingIds: TrackId[] = []
    for (const item of musicInfos) {
      const entity = this.upsertTrack(item)
      const trackId = resolveCanonicalTrackId(entity)
      if (existingSet.has(trackId)) continue
      existingSet.add(trackId)
      incomingIds.push(trackId)
    }

    if (incomingIds.length === 0) return true

    if (location === 'top') {
      this.playlistTrackIds.set(listId, [...incomingIds, ...existingIds])
    } else {
      this.playlistTrackIds.set(listId, [...existingIds, ...incomingIds])
    }
    return true
  }

  removePlaylistTracks(listId: string, musicOrTrackIds: readonly string[]): boolean {
    const existingIds = this.playlistTrackIds.get(listId)
    if (!existingIds) return false

    const removeSet = new Set<string>()
    for (const rawId of musicOrTrackIds) {
      removeSet.add(rawId)
      const resolved = this.resolveTrackId(rawId)
      removeSet.add(resolved)
    }

    const nextIds = existingIds.filter((trackId) => {
      if (removeSet.has(trackId)) return false
      const entity = this.tracksById.get(trackId)
      if (entity && removeSet.has(entity.id)) return false
      return true
    })
    this.playlistTrackIds.set(listId, nextIds)
    this.playlistTrackIdSets.set(listId, new Set(nextIds))
    return true
  }

  reorderPlaylistTracks(listId: string, position: number, musicOrTrackIds: readonly string[]): boolean {
    const existingIds = this.playlistTrackIds.get(listId)
    if (!existingIds) return false
    if (!existingIds.length || !musicOrTrackIds.length) return true

    const existingSet = this.playlistTrackIdSets.get(listId) ?? new Set<TrackId>(existingIds)
    const movingIds: TrackId[] = []
    const movingSet = new Set<TrackId>()
    for (const rawId of musicOrTrackIds) {
      const canonical = this.resolveTrackId(rawId)
      if (existingSet.has(canonical) && !movingSet.has(canonical)) {
        movingIds.push(canonical)
        movingSet.add(canonical)
      }
    }
    if (!movingIds.length) return true

    const remaining = existingIds.filter((id) => !movingSet.has(id))
    const insertIdx = Math.max(0, Math.min(remaining.length, position))
    const nextIds = [
      ...remaining.slice(0, insertIdx),
      ...movingIds,
      ...remaining.slice(insertIdx),
    ]
    this.playlistTrackIds.set(listId, nextIds)
    this.playlistTrackIdSets.set(listId, new Set(nextIds))
    return true
  }

  clearPlaylistTracks(listId: string): boolean {
    const existing = this.playlistTrackIds.get(listId)
    if (!existing?.length) return false
    this.playlistTrackIds.set(listId, [])
    this.playlistTrackIdSets.set(listId, new Set())
    return true
  }

  findPlaylistsContainingTrack(trackId: TrackId): string[] {
    const affected: string[] = []
    for (const [listId, idSet] of this.playlistTrackIdSets.entries()) {
      if (idSet.has(trackId)) {
        affected.push(listId)
      }
    }
    return affected
  }

  clearAllPlaylistTracks(): void {
    this.playlistTrackIds.clear()
    this.playlistTrackIdSets.clear()
  }

  clear(): void {
    this.tracksById.clear()
    this.playlistsById.clear()
    this.playlistTrackIds.clear()
    this.playlistTrackIdSets.clear()
    this.userListOrder = []
    this.legacyIdToTrackId.clear()
  }
}
