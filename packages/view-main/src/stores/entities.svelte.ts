import { LIST_IDS } from '@koda/common/constants'

import {
  EntityStoreCore,
  derivePlaylistChildren,
  resolveCanonicalTrackId,
  type TrackEntityListener,
  type TrackEntityUpdateEvent,
  type TrackId,
  type TrackMetadataPatch,
} from './entitiesCore'

export {
  EntityStoreCore,
  derivePlaylistChildren,
  resolveCanonicalTrackId,
  type TrackEntityListener,
  type TrackEntityUpdateEvent,
  type TrackId,
  type TrackMetadataPatch,
}

const createDefaultSystemList = <T extends 'default' | 'love' | 'last_played'>(id: T) => ({
  id,
  name: id,
  type: 'default' as const,
  parentId: null as Koda.List.ParentId,
  meta: {
    pic: '',
    songCount: 0,
    createTime: 0,
    updateTime: 0,
    posTime: 0,
    playCount: 0,
    desc: '',
  },
})

const core = new EntityStoreCore()

const seedSystemLists = () => {
  core.setSystemPlaylist(createDefaultSystemList(LIST_IDS.DEFAULT))
  core.setSystemPlaylist(createDefaultSystemList(LIST_IDS.LOVE))
  core.setSystemPlaylist(createDefaultSystemList(LIST_IDS.LAST_PLAYED))
}

seedSystemLists()

class ReactiveEntityStore {
  private trackRev = $state(0)
  private playlistRev = $state(0)
  private membershipRev = $state(0)

  readonly playlistChildren = $derived.by(() => {
    void this.playlistRev
    return core.getPlaylistChildrenMap()
  })

  readonly userLists = $derived.by(() => {
    void this.playlistRev
    return core.getUserLists()
  })

  get tracksById(): ReadonlyMap<TrackId, Koda.Music.MusicInfo> {
    void this.trackRev
    return core.tracksById
  }

  get playlistsById(): ReadonlyMap<string, Koda.List.MyListInfo> {
    void this.playlistRev
    return core.playlistsById
  }

  get playlistTrackIds(): ReadonlyMap<string, readonly TrackId[]> {
    void this.membershipRev
    return core.playlistTrackIds
  }

  get revision(): number {
    return this.trackRev + this.playlistRev + this.membershipRev
  }

  onTrackUpdated(listener: TrackEntityListener): () => void {
    return core.onTrackUpdated(listener)
  }

  resolveTrackId(trackOrId: string | Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): TrackId {
    return core.resolveTrackId(trackOrId)
  }

  getTrack(trackOrId: string | Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): Koda.Music.MusicInfo | undefined {
    void this.trackRev
    return core.getTrack(trackOrId)
  }

  upsertTrack(musicInfo: Koda.Music.MusicInfo): Koda.Music.MusicInfo {
    const entity = core.upsertTrack(musicInfo)
    this.trackRev += 1
    return entity
  }

  upsertTracks(musicInfos: readonly Koda.Music.MusicInfo[]): Koda.Music.MusicInfo[] {
    const entities = core.upsertTracks(musicInfos)
    this.trackRev += 1
    return entities
  }

  patchTrack(
    trackOrId: string | Koda.Music.MusicInfo,
    patch: TrackMetadataPatch
  ): TrackEntityUpdateEvent | null {
    const event = core.patchTrack(trackOrId, patch)
    if (event) this.trackRev += 1
    return event
  }

  updateTrackCover(
    trackOrId: string | Koda.Music.MusicInfo,
    picUrl: string | null
  ): TrackEntityUpdateEvent | null {
    const event = core.updateTrackCover(trackOrId, picUrl)
    if (event) this.trackRev += 1
    return event
  }

  updateTrackInterval(
    trackOrId: string | Koda.Music.MusicInfo,
    interval: string | null
  ): TrackEntityUpdateEvent | null {
    const event = core.updateTrackInterval(trackOrId, interval)
    if (event) this.trackRev += 1
    return event
  }

  // ---- Playlists ----

  getDefaultList(): Koda.List.MyDefaultListInfo {
    void this.playlistRev
    return core.getPlaylist(LIST_IDS.DEFAULT) as Koda.List.MyDefaultListInfo
  }

  getLoveList(): Koda.List.MyLoveListInfo {
    void this.playlistRev
    return core.getPlaylist(LIST_IDS.LOVE) as Koda.List.MyLoveListInfo
  }

  getLastPlayList(): Koda.List.MyLastPlayListInfo {
    void this.playlistRev
    return core.getPlaylist(LIST_IDS.LAST_PLAYED) as Koda.List.MyLastPlayListInfo
  }

  setSystemPlaylist(
    info: Koda.List.MyDefaultListInfo | Koda.List.MyLoveListInfo | Koda.List.MyLastPlayListInfo
  ): void {
    core.setSystemPlaylist(info)
    this.playlistRev += 1
  }

  getPlaylist(id: string): Koda.List.MyListInfo | undefined {
    void this.playlistRev
    return core.getPlaylist(id)
  }

  hasPlaylist(id: string): boolean {
    void this.playlistRev
    return core.hasPlaylist(id)
  }

  getUserLists(): Koda.List.UserListInfo[] {
    void this.playlistRev
    return core.getUserLists()
  }

  getSubUserLists(parentId: Koda.List.ParentId): Koda.List.UserListInfo[] {
    return this.playlistChildren.get(parentId) ?? []
  }

  setUserLists(lists: readonly Koda.List.UserListInfo[]): Koda.List.UserListInfo[] {
    const next = core.setUserLists(lists)
    this.playlistRev += 1
    return next
  }

  createUserList(info: Koda.List.UserListInfo, position: number): void {
    core.createUserList(info, position)
    this.playlistRev += 1
  }

  updatePlaylist(info: Koda.List.MyListInfo): boolean {
    const updated = core.updatePlaylist(info)
    if (updated) this.playlistRev += 1
    return updated
  }

  removeUserLists(ids: readonly string[]) {
    const res = core.removeUserLists(ids)
    if (res.removedIds.length > 0) {
      this.playlistRev += 1
      this.membershipRev += 1
    }
    return res
  }

  moveUserLists(toId: Koda.List.ParentId, position: number, ids: readonly string[]): Array<Koda.List.ParentId> {
    const changed = core.moveUserLists(toId, position, ids)
    this.playlistRev += 1
    return changed
  }

  reorderUserLists(position: number, ids: readonly string[]): Array<Koda.List.ParentId> {
    const changed = core.reorderUserLists(position, ids)
    if (changed.length > 0) this.playlistRev += 1
    return changed
  }

  // ---- Playlist Track Membership ----

  hasPlaylistTracks(listId: string): boolean {
    void this.membershipRev
    return core.hasPlaylistTracks(listId)
  }

  hasPlaylistTrack(listId: string, trackOrId: string | Pick<Koda.Music.MusicInfo, 'id' | 'meta'>): boolean {
    void this.membershipRev
    return core.hasPlaylistTrack(listId, trackOrId)
  }

  setPlaylistTracks(listId: string, musicInfos: readonly Koda.Music.MusicInfo[]): Koda.Music.MusicInfo[] {
    const entities = core.setPlaylistTracks(listId, musicInfos)
    this.trackRev += 1
    this.membershipRev += 1
    return entities
  }

  getPlaylistTracks(listId: string): Koda.Music.MusicInfo[] {
    void this.membershipRev
    void this.trackRev
    return core.getPlaylistTracks(listId)
  }

  addPlaylistTracks(
    listId: string,
    musicInfos: readonly Koda.Music.MusicInfo[],
    location: Koda.AddMusicLocationType
  ): boolean {
    const ok = core.addPlaylistTracks(listId, musicInfos, location)
    if (ok) {
      this.trackRev += 1
      this.membershipRev += 1
    }
    return ok
  }

  removePlaylistTracks(listId: string, musicOrTrackIds: readonly string[]): boolean {
    const ok = core.removePlaylistTracks(listId, musicOrTrackIds)
    if (ok) this.membershipRev += 1
    return ok
  }

  reorderPlaylistTracks(listId: string, position: number, musicOrTrackIds: readonly string[]): boolean {
    const ok = core.reorderPlaylistTracks(listId, position, musicOrTrackIds)
    if (ok) this.membershipRev += 1
    return ok
  }

  clearPlaylistTracks(listId: string): boolean {
    const ok = core.clearPlaylistTracks(listId)
    if (ok) this.membershipRev += 1
    return ok
  }

  findPlaylistsContainingTrack(trackId: TrackId): string[] {
    void this.membershipRev
    return core.findPlaylistsContainingTrack(trackId)
  }

  clearAllPlaylistTracks(): void {
    core.clearAllPlaylistTracks()
    this.membershipRev += 1
  }

  clear(): void {
    core.clear()
    seedSystemLists()
    this.trackRev += 1
    this.playlistRev += 1
    this.membershipRev += 1
  }
}

export const entityStore = new ReactiveEntityStore()
