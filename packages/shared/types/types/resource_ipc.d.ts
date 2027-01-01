declare namespace Koda {
  namespace IPCResource {
    interface PaginatedResult<T> {
      list: T[]
      total: number
      limit: number
      page: number
    }

    type MusicListResult = PaginatedResult<Music.MusicInfoOnline>
    type SonglistListResult = PaginatedResult<Resource.SongListItem>
    type MusicCommentResult = PaginatedResult<Resource.MusicCommentItem>

    interface SonglistDetailResult extends PaginatedResult<Music.MusicInfoOnline> {
      info: Resource.SongListDetailInfo
    }

    interface TopSongsDetailResult extends PaginatedResult<Music.MusicInfoOnline> {
      info: Resource.TopSongsDetailInfo
    }

    interface SourceItem extends Extension.ResourceItem {
      sId: string
    }

    interface FindMusicParams extends IPCExtension.CommonParams {
      name: string
      artist?: string
      albumName?: string
      interval?: number | string | null
      strict?: boolean
    }

    type ServerActions = WrapPromiseRecord<{
      tipSearch: (params: IPCExtension.TipSearchParams) => Promise<string[]>
      hotSearch: (params: IPCExtension.CommonParams) => Promise<string[]>
      musicSearch: (params: IPCExtension.MusicSearchParams) => Promise<MusicListResult>
      musicPicSearch: (params: IPCExtension.PicSearchParams) => Promise<string[]>
      lyricSearch: (params: IPCExtension.LyricSearchParams) => Promise<IPCExtension.LyricSearchResult[]>
      lyricDetail: (params: IPCExtension.LyricDetailParams) => Promise<Music.LyricInfo>
      songlistSearch: (params: IPCExtension.CommonSearchParams) => Promise<SonglistListResult>
      songlistSorts: (params: IPCExtension.CommonParams) => Promise<Resource.TagItem[]>
      songlistTags: (params: IPCExtension.CommonParams) => Promise<IPCExtension.SonglistTagResult>
      songlist: (params: IPCExtension.SonglistListParams) => Promise<SonglistListResult>
      songlistDetail: (params: IPCExtension.ListDetailParams) => Promise<SonglistDetailResult>
      topSongs: (params: IPCExtension.CommonParams) => Promise<Resource.TopSongsItem[]>
      topSongsDate: (params: IPCExtension.TopSongsDateParams) => Promise<Resource.TagItem[]>
      topSongsDetail: (params: IPCExtension.TopSongsDetailParams) => Promise<TopSongsDetailResult>
      findMusic: (params: FindMusicParams) => Promise<Music.MusicInfoOnline | null>
      musicComment: (params: IPCExtension.MusicCommentParams) => Promise<MusicCommentResult>
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ServerActions>
  }
}
