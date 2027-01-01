import { entityStore } from '@/stores/entities.svelte'

export interface InitState {
  defaultList: Koda.List.MyDefaultListInfo
  loveList: Koda.List.MyLoveListInfo
  lastPlayList: Koda.List.MyLastPlayListInfo
  readonly userLists: Koda.List.UserListInfo[]
  userListInited: boolean
  fetchingListStatus: Record<string, boolean>
  listCoverMap: Map<string, string | null | undefined>
  listPositionInfo: Koda.List.ListPositionInfo | null
  waitSavePosInfo: Koda.List.ListPositionInfo
}

export const musicLibraryState: InitState = {
  userListInited: false,
  get defaultList(): Koda.List.MyDefaultListInfo {
    return entityStore.getDefaultList()
  },
  set defaultList(value: Koda.List.MyDefaultListInfo) {
    entityStore.setSystemPlaylist(value)
  },
  get loveList(): Koda.List.MyLoveListInfo {
    return entityStore.getLoveList()
  },
  set loveList(value: Koda.List.MyLoveListInfo) {
    entityStore.setSystemPlaylist(value)
  },
  get lastPlayList(): Koda.List.MyLastPlayListInfo {
    return entityStore.getLastPlayList()
  },
  set lastPlayList(value: Koda.List.MyLastPlayListInfo) {
    entityStore.setSystemPlaylist(value)
  },
  get userLists(): Koda.List.UserListInfo[] {
    return entityStore.getUserLists()
  },
  fetchingListStatus: {},
  listCoverMap: new Map(),
  listPositionInfo: null,
  waitSavePosInfo: {},
}
