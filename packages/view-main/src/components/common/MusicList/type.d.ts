export interface MenuSelectInfo {
  listId: string
  musicInfo: Koda.Music.MusicInfo
  selectedList: Koda.Music.MusicInfo[]
  onRemoveAllSelected: () => void
}

interface ListInfoBase<T extends 'default' | Koda.List.UserListType> {
  id: string
  name: string
  pic?: string
  desc?: string
  count?: number
  playCount?: number
  createTime?: string
  picIcon?: string
  saveable?: boolean
  type: T
}

interface ListInfoOnline extends ListInfoBase<'online'> {
  listMeta: {
    extensionId: string
    source: string
    [key: string]: unknown
  }
}

export type ListInfo = ListInfoBase<'default' | 'general'> | ListInfoOnline
