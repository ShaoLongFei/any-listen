import { ipc } from './ipc'

export const getMusicUrl: AnyListen.IPC.ServerIPC['getMusicUrl'] = async (id) => {
  return ipc.getMusicUrl(id)
}
export const setAudioPrefetch: AnyListen.IPC.ServerIPC['setAudioPrefetch'] = async (owner, tracks) =>
  ipc.setAudioPrefetch(owner, tracks)
export const getAudioPreparation: AnyListen.IPC.ServerIPC['getAudioPreparation'] = async (track) => ipc.getAudioPreparation(track)
export const getAudioPreparedUrl: AnyListen.IPC.ServerIPC['getAudioPreparedUrl'] = async (track) => ipc.getAudioPreparedUrl(track)
export const listTrackSourceCandidates: AnyListen.IPC.ServerIPC['listTrackSourceCandidates'] = async (musicInfo) =>
  ipc.listTrackSourceCandidates(musicInfo)
export const getTrackSourcePreference: AnyListen.IPC.ServerIPC['getTrackSourcePreference'] = async (musicInfo) =>
  ipc.getTrackSourcePreference(musicInfo)
export const saveTrackSourcePreference: AnyListen.IPC.ServerIPC['saveTrackSourcePreference'] = async (params) =>
  ipc.saveTrackSourcePreference(params)
export const clearTrackSourcePreference: AnyListen.IPC.ServerIPC['clearTrackSourcePreference'] = async (musicInfo) =>
  ipc.clearTrackSourcePreference(musicInfo)

export const getMusicUrlCount: AnyListen.IPC.ServerIPC['getMusicUrlCount'] = async () => {
  return ipc.getMusicUrlCount()
}
export const clearMusicUrl: AnyListen.IPC.ServerIPC['clearMusicUrl'] = async () => {
  return ipc.clearMusicUrl()
}

export const getMusicPic: AnyListen.IPC.ServerIPC['getMusicPic'] = async (id) => {
  return ipc.getMusicPic(id)
}

export const getMusicLyric: AnyListen.IPC.ServerIPC['getMusicLyric'] = async (id) => {
  return ipc.getMusicLyric(id)
}
export const setMusicLyric: AnyListen.IPC.ServerIPC['setMusicLyric'] = async (id, info) => {
  await ipc.setMusicLyric(id, info)
}
export const removeMusicLyric: AnyListen.IPC.ServerIPC['removeMusicLyric'] = async (id) => {
  await ipc.removeMusicLyric(id)
}
export const getMusicLyricCount: AnyListen.IPC.ServerIPC['getMusicLyricCount'] = async () => {
  return ipc.getMusicLyricCount()
}
export const clearMusicLyric: AnyListen.IPC.ServerIPC['clearMusicLyric'] = async () => {
  return ipc.clearMusicLyric()
}
