import defaultSetting from '@koda/common/defaultSetting'

export interface InitState {
  setting: Koda.AppSetting
}

// const empty = {}
export const settingState: InitState = {
  setting: { ...defaultSetting },
}
