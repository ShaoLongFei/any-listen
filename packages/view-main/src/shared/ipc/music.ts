import { ipc } from './ipc'

export const getMusicUrl: Koda.IPC.ServerIPC['getMusicUrl'] = async (id) => {
  return ipc.getMusicUrl(id)
}
export const setAudioPrefetch: Koda.IPC.ServerIPC['setAudioPrefetch'] = async (owner, tracks) =>
  ipc.setAudioPrefetch(owner, tracks)
export const getAudioPreparation: Koda.IPC.ServerIPC['getAudioPreparation'] = async (track) => ipc.getAudioPreparation(track)
export const getAudioPreparedUrl: Koda.IPC.ServerIPC['getAudioPreparedUrl'] = async (track) => ipc.getAudioPreparedUrl(track)

export const getMusicUrlCount: Koda.IPC.ServerIPC['getMusicUrlCount'] = async () => {
  return ipc.getMusicUrlCount()
}
export const clearMusicUrl: Koda.IPC.ServerIPC['clearMusicUrl'] = async () => {
  return ipc.clearMusicUrl()
}

export const getMusicPic: Koda.IPC.ServerIPC['getMusicPic'] = async (id) => {
  return ipc.getMusicPic(id)
}

export const getMusicLyric: Koda.IPC.ServerIPC['getMusicLyric'] = async (id) => {
  return ipc.getMusicLyric(id)
}
export const setMusicLyric: Koda.IPC.ServerIPC['setMusicLyric'] = async (id, info) => {
  await ipc.setMusicLyric(id, info)
}
export const removeMusicLyric: Koda.IPC.ServerIPC['removeMusicLyric'] = async (id) => {
  await ipc.removeMusicLyric(id)
}
export const getMusicLyricCount: Koda.IPC.ServerIPC['getMusicLyricCount'] = async () => {
  return ipc.getMusicLyricCount()
}
export const clearMusicLyric: Koda.IPC.ServerIPC['clearMusicLyric'] = async () => {
  return ipc.clearMusicLyric()
}
