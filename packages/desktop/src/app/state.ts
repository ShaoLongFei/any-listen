import { createDefaultSettings, layeredToFlatSettings, type OsPlatform } from '@koda/domain/settings'

const detectOsPlatform = (): OsPlatform => {
  if (import.meta.env?.VITE_IS_WINDOWS || process.platform === 'win32') return 'windows'
  if (import.meta.env?.VITE_IS_MAC || process.platform === 'darwin') return 'mac'
  return 'linux'
}

export const appState: {
  machineId: string
  envParams: Koda.EnvParams
  staticPath: string
  dataPath: string
  cacheDataPath: string
  tempDataPath: string
  appSetting: Koda.AppSetting
  isSkipTrayQuit: boolean
  version: Koda.CurrentVersionInfo
  shouldUseDarkColors: boolean
  proxy: {
    host: string
    port: string
  }
  'electronParams.ozonePlatform': string
} = {
  machineId: '',
  envParams: {
    cmdParams: {},
    workAreaSize: {
      height: 0,
      width: 0,
    },
  },
  proxy: {
    host: '',
    port: '',
  },
  staticPath: '',
  dataPath: '',
  cacheDataPath: '',
  tempDataPath: '',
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
  appSetting: layeredToFlatSettings(createDefaultSettings('desktop', { osPlatform: detectOsPlatform() }), {
    osPlatform: detectOsPlatform(),
  }),
  isSkipTrayQuit: false,
  shouldUseDarkColors: false,
  'electronParams.ozonePlatform': '',
}
