import type Store from '@any-listen/nodejs/Store'

import type {
  HostAdapter,
  HostAppInfo,
  HostBroadcastChannel,
  HostCacheExtras,
  HostExtensionAdapter,
  HostProxyConfig,
  HostWorkers,
} from './index'

export interface MockHostOptions<TSession = { id: string }> {
  kind: 'web' | 'desktop'
  accountId: string | null
  dataPath: string
  appInfo: Partial<HostAppInfo>
  setting: Partial<AnyListen.AppSetting>
  updateSettingFilter: (setting: Partial<AnyListen.AppSetting>) => Partial<AnyListen.AppSetting>
  workers: Partial<HostWorkers>
  client: Partial<AnyListen.IPC.ClientIPC>
  assertMainSession: (session: TSession) => void
  extension: Partial<HostExtensionAdapter>
  cacheExtras: HostCacheExtras
  getThemeExtra: () => Promise<unknown>
}

export interface MockTransportRecords<TSession = { id: string }> {
  sessionCommands: Array<{ session: TSession; command: string; args: unknown[] }>
  sessionInited: TSession[]
  accountBroadcasts: Array<{ accountId: string; channel: HostBroadcastChannel }>
  scopeBroadcasts: Array<{ accountScope: string; channel: HostBroadcastChannel }>
  allBroadcasts: Array<{ channel: HostBroadcastChannel }>
}

export interface MockLogEntry {
  level: 'info' | 'warn' | 'error'
  args: unknown[]
}

export interface MockHostHarness<TSession = { id: string }> {
  adapter: HostAdapter<TSession>
  records: MockTransportRecords<TSession>
  logs: MockLogEntry[]
  setAccountId: (id: string | null) => void
  triggerSessionClose: (session: TSession) => void
  emitAppInited: () => void
  emitConfigUpdated: (keys: Array<keyof AnyListen.AppSetting>, setting: Partial<AnyListen.AppSetting>) => void
  emitLocaleChanged: (locale: AnyListen.Locale) => void
  emitProxyChanged: (proxy: HostProxyConfig) => void
  emitClientConnected: () => void
  getStoreData: (name: string, accountId?: string | null) => Record<string, unknown>
}

const DEFAULT_VERSION: AnyListen.CurrentVersionInfo = {
  version: '0.0.0-test',
  commit: 'test',
  commitDate: 0,
  newVersion: null,
  isUnknown: false,
  isLatest: true,
  reCheck: false,
  status: 'idle',
  ignoreVersion: null,
  progress: null,
}

const createInMemoryStore = (backing: Record<string, unknown>): Store => {
  let state = backing
  const memoryStore = {
    get<V>(key: string): V | null {
      return (state[key] as V) ?? null
    },
    getAll<V extends object>() {
      return state as V
    },
    has(key: string): boolean {
      return key in state
    },
    set<V = unknown>(key: string, value: V) {
      state[key] = value
    },
    delete(key: string) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete state[key]
    },
    override(value: object) {
      state = value as Record<string, unknown>
    },
  }
  return memoryStore as unknown as Store
}

const createUnstubbedWorkerProxy = <T extends object>(workerName: string): T => {
  return new Proxy({} as T, {
    get(_target, prop) {
      if (prop === 'then') return undefined
      return () => {
        throw new Error(`MockHostAdapter: unstubbed worker call ${workerName}.${String(prop)}`)
      }
    },
  })
}

const createMockClientProxy = (overrides?: Partial<AnyListen.IPC.ClientIPC>): AnyListen.IPC.ClientIPC => {
  const overrideRecord = (overrides ?? {}) as Record<string, unknown>
  return new Proxy({} as AnyListen.IPC.ClientIPC, {
    get(_target, prop) {
      if (prop === 'then') return undefined
      if (typeof prop === 'string' && prop in overrideRecord) {
        return overrideRecord[prop]
      }
      return async () => undefined
    },
  })
}

export function createMockHostAdapter<TSession = { id: string }>(
  overrides: Partial<MockHostOptions<TSession>> = {}
): MockHostHarness<TSession> {
  let currentAccountId: string | null = overrides.accountId === undefined ? '__default__' : overrides.accountId
  let setting: AnyListen.AppSetting = { ...(overrides.setting ?? {}) } as AnyListen.AppSetting

  const storeDataMap = new Map<string, Record<string, unknown>>()
  const storeInstances = new Map<string, Store>()

  const getStoreKey = (name: string, accountId: string | null) => `${accountId ?? '__default__'}:${name}`
  const ensureStore = (name: string, accountId: string | null): Store => {
    const key = getStoreKey(name, accountId)
    let store = storeInstances.get(key)
    if (!store) {
      const data: Record<string, unknown> = {}
      storeDataMap.set(key, data)
      store = createInMemoryStore(data)
      storeInstances.set(key, store)
    }
    return store
  }

  const sessionKeys = new WeakMap<object, object>()
  const sessionCloseHandlers = new Map<object, Array<() => void>>()
  const getSessionKey = (session: TSession): object => {
    if (session != null && typeof session === 'object') {
      let key = sessionKeys.get(session)
      if (!key) {
        key = {}
        sessionKeys.set(session, key)
      }
      return key
    }
    return { session }
  }

  const records: MockTransportRecords<TSession> = {
    sessionCommands: [],
    sessionInited: [],
    accountBroadcasts: [],
    scopeBroadcasts: [],
    allBroadcasts: [],
  }
  const logs: MockLogEntry[] = []

  const appInitedListeners: Array<() => void> = []
  const configUpdatedListeners: Array<(keys: Array<keyof AnyListen.AppSetting>, setting: Partial<AnyListen.AppSetting>) => void> =
    []
  const localeChangedListeners: Array<(locale: AnyListen.Locale) => void> = []
  const proxyChangedListeners: Array<(proxy: HostProxyConfig) => void> = []
  const clientConnectedListeners: Array<() => void> = []

  const clientProxy = createMockClientProxy(overrides.client)
  const appInfo: HostAppInfo = {
    machineId: overrides.appInfo?.machineId ?? 'mock-machine-id',
    proxyServerHost: overrides.appInfo?.proxyServerHost ?? '',
    version: overrides.appInfo?.version ?? { ...DEFAULT_VERSION },
  }

  const workers: HostWorkers = {
    dbService: overrides.workers?.dbService ?? createUnstubbedWorkerProxy('dbService'),
    extensionService: overrides.workers?.extensionService ?? createUnstubbedWorkerProxy('extensionService'),
    utilService: overrides.workers?.utilService ?? createUnstubbedWorkerProxy('utilService'),
  }

  const defaultExtensionUI: HostExtensionAdapter['ui'] = {
    async showMessageBox() {
      return 0
    },
    closeMessageBox() {},
    async showInputBox() {
      return ''
    },
    async showOpenBox() {
      return []
    },
    async showSaveBox() {
      return ''
    },
  }

  const extension: HostExtensionAdapter = {
    getSetupConfig: overrides.extension?.getSetupConfig ?? (() => ({ preloadPath: '/mock/extension-preload.js' })),
    restartExtensionWorker: overrides.extension?.restartExtensionWorker ?? (async () => {}),
    createIconPublicPath: overrides.extension?.createIconPublicPath,
    removeIconPublicPath: overrides.extension?.removeIconPublicPath,
    onLogOutput: overrides.extension?.onLogOutput,
    ui: overrides.extension?.ui ?? defaultExtensionUI,
    fileSystem: overrides.extension?.fileSystem,
  }

  const adapter: HostAdapter<TSession> = {
    kind: overrides.kind ?? 'web',
    getAccountId: () => currentAccountId,
    runInAccountContext<T>(accountId: string, fn: () => T): T {
      const prev = currentAccountId
      currentAccountId = accountId
      try {
        return fn()
      } finally {
        currentAccountId = prev
      }
    },
    getDataPath: () => overrides.dataPath ?? '/mock/data',
    getAppInfo: () => appInfo,
    getSetting: () => setting,
    async updateSetting(partial) {
      const filtered = overrides.updateSettingFilter ? overrides.updateSettingFilter({ ...partial }) : { ...partial }
      const keys = Object.keys(filtered) as Array<keyof AnyListen.AppSetting>
      setting = { ...setting, ...filtered }
      for (const listener of configUpdatedListeners) {
        listener(keys, filtered)
      }
      return filtered
    },
    workers,
    stores: {
      getStore(name: string) {
        return ensureStore(name, currentAccountId)
      },
    },
    transport: {
      getSessionKey,
      onSessionClose(session, cleanup) {
        const key = getSessionKey(session)
        let list = sessionCloseHandlers.get(key)
        if (!list) {
          list = []
          sessionCloseHandlers.set(key, list)
        }
        list.push(cleanup)
      },
      assertMainSession(session) {
        if (overrides.assertMainSession) {
          overrides.assertMainSession(session)
        }
      },
      onSessionInited(session) {
        records.sessionInited.push(session)
      },
      async sendCommandToSession(session, command, args) {
        records.sessionCommands.push({ session, command, args })
      },
      broadcastToAccount(channel, invoke) {
        if (currentAccountId === null) return
        records.accountBroadcasts.push({ accountId: currentAccountId, channel })
        void invoke(clientProxy)
      },
      broadcastToScope(accountScope, channel, invoke) {
        if (!accountScope) return
        records.scopeBroadcasts.push({ accountScope, channel })
        void invoke(clientProxy)
      },
      broadcastToAll(channel, invoke) {
        records.allBroadcasts.push({ channel })
        void invoke(clientProxy)
      },
    },
    events: {
      onAppInited(listener) {
        appInitedListeners.push(listener)
      },
      onConfigUpdated(listener) {
        configUpdatedListeners.push(listener)
      },
      onLocaleChanged(listener) {
        localeChangedListeners.push(listener)
      },
      onProxyChanged(listener) {
        proxyChangedListeners.push(listener)
      },
      onClientConnected(listener) {
        clientConnectedListeners.push(listener)
      },
    },
    extension,
    logger: {
      info(...args) {
        logs.push({ level: 'info', args })
      },
      warn(...args) {
        logs.push({ level: 'warn', args })
      },
      error(...args) {
        logs.push({ level: 'error', args })
      },
    },
    cacheExtras: overrides.cacheExtras,
    getThemeExtra: overrides.getThemeExtra,
  }

  return {
    adapter,
    records,
    logs,
    setAccountId(id) {
      currentAccountId = id
    },
    triggerSessionClose(session) {
      const key = getSessionKey(session)
      const list = sessionCloseHandlers.get(key)
      if (!list) return
      sessionCloseHandlers.delete(key)
      for (const cleanup of list) {
        cleanup()
      }
    },
    emitAppInited() {
      for (const listener of appInitedListeners) listener()
    },
    emitConfigUpdated(keys, partial) {
      for (const listener of configUpdatedListeners) listener(keys, partial)
    },
    emitLocaleChanged(locale) {
      for (const listener of localeChangedListeners) listener(locale)
    },
    emitProxyChanged(proxy) {
      for (const listener of proxyChangedListeners) listener(proxy)
    },
    emitClientConnected() {
      for (const listener of clientConnectedListeners) listener()
    },
    getStoreData(name, accountId = currentAccountId) {
      ensureStore(name, accountId)
      return storeDataMap.get(getStoreKey(name, accountId))!
    },
  }
}
