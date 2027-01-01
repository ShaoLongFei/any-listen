import { createDefaultSettings, layeredToFlatSettings } from '@koda/domain/settings'

export const appState: {
  machineId: string
  envParams: Koda.EnvParams
  staticPath: string
  dataPath: string
  cacheDataPath: string
  tempDataPath: string
  version: Koda.CurrentVersionInfo
  appSetting: Koda.AppSetting
  shouldUseDarkColors: boolean
  proxy: {
    host: string
    port: string
  }
} = {
  machineId: '',
  envParams: {
    cmdParams: {},
  },
  proxy: {
    host: '',
    port: '',
  },
  staticPath: '',
  dataPath: '',
  version: {
    version: '',
    commit: '',
    commitDate: 0,
    newVersion: null,
    isUnknown: false,
    isLatest: false,
    reCheck: false,
    status: 'idle',
    ignoreVersion: null,
    progress: null,
  },
  cacheDataPath: '',
  tempDataPath: '',
  appSetting: layeredToFlatSettings(createDefaultSettings('web')),
  shouldUseDarkColors: false,
}
