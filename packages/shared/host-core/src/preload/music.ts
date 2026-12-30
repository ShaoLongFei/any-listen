import type { PreloadRemoteChannels } from '.'

export const createClientMusic = (channels: PreloadRemoteChannels) => {
  const { remote } = channels
  return {
    async getMusicUrl(id) {
      return remote.getMusicUrl(id)
    },
    async getMusicUrlCount() {
      return remote.getMusicUrlCount()
    },
    async clearMusicUrl() {
      return remote.clearMusicUrl()
    },
    async setAudioPrefetch(owner, tracks) {
      return remote.setAudioPrefetch(owner, tracks)
    },
    async getAudioPreparation(musicInfo) {
      return remote.getAudioPreparation(musicInfo)
    },
    async getAudioPreparedUrl(musicInfo) {
      return remote.getAudioPreparedUrl(musicInfo)
    },
    async listTrackSourceCandidates(musicInfo) {
      return remote.listTrackSourceCandidates(musicInfo)
    },
    async getTrackSourcePreference(musicInfo) {
      return remote.getTrackSourcePreference(musicInfo)
    },
    async saveTrackSourcePreference(params) {
      return remote.saveTrackSourcePreference(params)
    },
    async clearTrackSourcePreference(musicInfo) {
      return remote.clearTrackSourcePreference(musicInfo)
    },
    async getMusicPic(info) {
      return remote.getMusicPic(info)
    },
    async getMusicLyric(id) {
      return remote.getMusicLyric(id)
    },
    async setMusicLyric(id, info) {
      return remote.setMusicLyric(id, info)
    },
    async removeMusicLyric(id) {
      return remote.removeMusicLyric(id)
    },
    async getMusicLyricCount() {
      return remote.getMusicLyricCount()
    },
    async clearMusicLyric() {
      return remote.clearMusicLyric()
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
