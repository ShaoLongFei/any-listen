import type { PreloadRemoteChannels } from '.'

export const createClientResource = (channels: PreloadRemoteChannels) => {
  const { remote } = channels
  return {
    async tipSearch(info) {
      return remote.tipSearch(info)
    },
    async hotSearch(info) {
      return remote.hotSearch(info)
    },
    async musicSearch(info) {
      return remote.musicSearch(info)
    },
    async musicPicSearch(info) {
      return remote.musicPicSearch(info)
    },
    async lyricSearch(info) {
      return remote.lyricSearch(info)
    },
    async lyricDetail(info) {
      return remote.lyricDetail(info)
    },
    async songlistSearch(info) {
      return remote.songlistSearch(info)
    },
    async songlistSorts(info) {
      return remote.songlistSorts(info)
    },
    async songlistTags(info) {
      return remote.songlistTags(info)
    },
    async songlist(info) {
      return remote.songlist(info)
    },
    async songlistDetail(info) {
      return remote.songlistDetail(info)
    },
    async topSongs(info) {
      return remote.topSongs(info)
    },
    async topSongsDate(info) {
      return remote.topSongsDate(info)
    },
    async topSongsDetail(info) {
      return remote.topSongsDetail(info)
    },
    async findMusic(info) {
      return remote.findMusic(info)
    },
    async musicComment(info) {
      return remote.musicComment(info)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
