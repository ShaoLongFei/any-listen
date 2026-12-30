import type { PreloadRemoteChannels } from '.'

export const createClientSoundEffect = (channels: PreloadRemoteChannels) => {
  const { remote } = channels
  return {
    async getUserSoundEffectEQPresetList() {
      return remote.getUserSoundEffectEQPresetList()
    },
    async saveUserSoundEffectEQPresetList(list) {
      return remote.saveUserSoundEffectEQPresetList(list)
    },
    async getUserSoundEffectConvolutionPresetList() {
      return remote.getUserSoundEffectConvolutionPresetList()
    },
    async saveUserSoundEffectConvolutionPresetList(list) {
      return remote.saveUserSoundEffectConvolutionPresetList(list)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
