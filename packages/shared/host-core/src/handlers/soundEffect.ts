import { STORE_NAMES } from '@koda/common/constants'

import type { HostAdapter } from '../adapter'

export function createExposeSoundEffect<TSession>(host: HostAdapter<TSession>) {
  return {
    async getUserSoundEffectEQPresetList(_session: TSession) {
      return host.stores.getStore(STORE_NAMES.SOUND_EFFECT).get<Koda.SoundEffect.EQPreset[]>('eqPreset') ?? []
    },
    async saveUserSoundEffectEQPresetList(_session: TSession, list: Koda.SoundEffect.EQPreset[]) {
      host.stores.getStore(STORE_NAMES.SOUND_EFFECT).set('eqPreset', list)
    },
    async getUserSoundEffectConvolutionPresetList(_session: TSession) {
      return (
        host.stores
          .getStore(STORE_NAMES.SOUND_EFFECT)
          .get<Koda.SoundEffect.ConvolutionPreset[]>('convolutionPreset') ?? []
      )
    },
    async saveUserSoundEffectConvolutionPresetList(_session: TSession, list: Koda.SoundEffect.ConvolutionPreset[]) {
      host.stores.getStore(STORE_NAMES.SOUND_EFFECT).set('convolutionPreset', list)
    },
  }
}
