import { STORE_NAMES } from '@any-listen/common/constants'

import type { HostAdapter } from '../adapter'

export function createExposeSoundEffect<TSession>(host: HostAdapter<TSession>) {
  return {
    async getUserSoundEffectEQPresetList(_session: TSession) {
      return host.stores.getStore(STORE_NAMES.SOUND_EFFECT).get<AnyListen.SoundEffect.EQPreset[]>('eqPreset') ?? []
    },
    async saveUserSoundEffectEQPresetList(_session: TSession, list: AnyListen.SoundEffect.EQPreset[]) {
      host.stores.getStore(STORE_NAMES.SOUND_EFFECT).set('eqPreset', list)
    },
    async getUserSoundEffectConvolutionPresetList(_session: TSession) {
      return (
        host.stores
          .getStore(STORE_NAMES.SOUND_EFFECT)
          .get<AnyListen.SoundEffect.ConvolutionPreset[]>('convolutionPreset') ?? []
      )
    },
    async saveUserSoundEffectConvolutionPresetList(_session: TSession, list: AnyListen.SoundEffect.ConvolutionPreset[]) {
      host.stores.getStore(STORE_NAMES.SOUND_EFFECT).set('convolutionPreset', list)
    },
  }
}
