export interface InitState {
  userEqPresetList: Koda.SoundEffect.EQPreset[] | null
  userConvolutionPresetList: Koda.SoundEffect.ConvolutionPreset[] | null
}

export const soundEffectState: InitState = {
  userEqPresetList: null,
  userConvolutionPresetList: null,
}
