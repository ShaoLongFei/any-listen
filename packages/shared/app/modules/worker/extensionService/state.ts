import { DEFAULT_LANG, EXTENSION_ENGINE } from '@koda/common/constants'

const empty = {}
export const extensionState = {
  version: EXTENSION_ENGINE,
  clientType: '' as Koda.ClientType,
  locale: DEFAULT_LANG as Koda.Locale,
  onlineExtensionHost: '',
  extensionI18nMessage: empty as Record<string, string>,
  proxy: {
    host: '',
    port: '',
  },
  enableDebug: false,
  configFilePath: '',
  extensionDir: '',
  dataDir: '',
  tempDir: '',
  extensions: [] as Koda.Extension.Extension[],
  // prettier-ignore
  // vmContexts: new Map<string, {
  //   extension: Koda.Extension.Extension
  //   key: string
  //   vmContext: Koda.ExtensionVM.VMContext
  // }>(),
  preloadScript: '',
  resourceList: {
    commands: [],
    resources: {},
    listProvider: [],
  } as Koda.Extension.ResourceList,
  extensionSettings: null as Koda.Extension.ExtensionSetting[] | null,
  remoteFuncs: empty as Koda.IPCExtension.MainIPCActions & {
    inited: () => void
  },
  newExtensionVersions: empty as Record<string, string>,
}
