import { ipc } from './ipc'

export const tipSearch: Koda.IPC.ServerIPC['tipSearch'] = async (info) => {
  return ipc.tipSearch(info)
}
export const hotSearch: Koda.IPC.ServerIPC['hotSearch'] = async (info) => {
  return ipc.hotSearch(info)
}

export const musicSearch: Koda.IPC.ServerIPC['musicSearch'] = async (info) => {
  return ipc.musicSearch(info)
}

export const musicPicSearch: Koda.IPC.ServerIPC['musicPicSearch'] = async (info) => {
  return ipc.musicPicSearch(info)
}

export const lyricSearch: Koda.IPC.ServerIPC['lyricSearch'] = async (info) => {
  return ipc.lyricSearch(info)
}
export const lyricDetail: Koda.IPC.ServerIPC['lyricDetail'] = async (info) => {
  return ipc.lyricDetail(info)
}

export const songlistSearch: Koda.IPC.ServerIPC['songlistSearch'] = async (info) => {
  return ipc.songlistSearch(info)
}
export const songlistSorts: Koda.IPC.ServerIPC['songlistSorts'] = async (info) => {
  return ipc.songlistSorts(info)
}
export const songlistTags: Koda.IPC.ServerIPC['songlistTags'] = async (info) => {
  return ipc.songlistTags(info)
}
export const songlist: Koda.IPC.ServerIPC['songlist'] = async (info) => {
  return ipc.songlist(info)
}
export const songlistDetail: Koda.IPC.ServerIPC['songlistDetail'] = async (info) => {
  return ipc.songlistDetail(info)
}

export const topSongs: Koda.IPC.ServerIPC['topSongs'] = async (info) => {
  return ipc.topSongs(info)
}
export const topSongsDate: Koda.IPC.ServerIPC['topSongsDate'] = async (info) => {
  return ipc.topSongsDate(info)
}
export const topSongsDetail: Koda.IPC.ServerIPC['topSongsDetail'] = async (info) => {
  return ipc.topSongsDetail(info)
}

export const findMusic: Koda.IPC.ServerIPC['findMusic'] = async (info) => {
  return ipc.findMusic(info)
}

export const musicComment: Koda.IPC.ServerIPC['musicComment'] = async (info) => {
  return ipc.musicComment(info)
}
