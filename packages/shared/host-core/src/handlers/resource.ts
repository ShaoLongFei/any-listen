import {
  findMusic,
  getLyric,
  hotSearch,
  lyricSearch,
  musicComment,
  musicPicSearch,
  musicSearch,
  songlist,
  songlistDetail,
  songlistSearch,
  songlistSorts,
  songlistTags,
  tipSearch,
  topSongs,
  topSongsDate,
  topSongsDetail,
} from '@any-listen/app/modules/resources'

export function createExposeResource<TSession>() {
  return {
    async tipSearch(_session: TSession, info: AnyListen.IPCExtension.TipSearchParams) {
      return tipSearch(info)
    },
    async hotSearch(_session: TSession, info: AnyListen.IPCExtension.CommonParams) {
      return hotSearch(info)
    },
    async musicSearch(_session: TSession, info: AnyListen.IPCExtension.MusicSearchParams) {
      return musicSearch(info)
    },
    async musicPicSearch(_session: TSession, info: AnyListen.IPCExtension.PicSearchParams) {
      return musicPicSearch(info)
    },
    async lyricSearch(_session: TSession, info: AnyListen.IPCExtension.LyricSearchParams) {
      return lyricSearch(info)
    },
    async lyricDetail(_session: TSession, info: AnyListen.IPCExtension.LyricDetailParams) {
      return getLyric(info)
    },
    async songlistSearch(_session: TSession, info: AnyListen.IPCExtension.CommonSearchParams) {
      return songlistSearch(info)
    },
    async songlistSorts(_session: TSession, info: AnyListen.IPCExtension.CommonParams) {
      return songlistSorts(info)
    },
    async songlistTags(_session: TSession, info: AnyListen.IPCExtension.CommonParams) {
      return songlistTags(info)
    },
    async songlist(_session: TSession, info: AnyListen.IPCExtension.SonglistListParams) {
      return songlist(info)
    },
    async songlistDetail(_session: TSession, info: AnyListen.IPCExtension.ListDetailParams) {
      return songlistDetail(info)
    },
    async topSongs(_session: TSession, info: AnyListen.IPCExtension.CommonParams) {
      return topSongs(info)
    },
    async topSongsDate(_session: TSession, info: AnyListen.IPCExtension.TopSongsDateParams) {
      return topSongsDate(info)
    },
    async topSongsDetail(_session: TSession, info: AnyListen.IPCExtension.TopSongsDetailParams) {
      return topSongsDetail(info)
    },
    async findMusic(_session: TSession, info: AnyListen.IPCResource.FindMusicParams) {
      return findMusic(info)
    },
    async musicComment(_session: TSession, info: AnyListen.IPCExtension.MusicCommentParams) {
      return musicComment(info)
    },
  }
}
