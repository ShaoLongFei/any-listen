// Capability-sliced server common RPC actions (Core / Desktop / Web)

/**
 * Core common actions implemented identically across both Desktop and Web hosts.
 */
export declare type CoreCommonActions = WrapPromiseRecord<{
  /** UI 初始完成 */
  inited: () => void
  /** 获取应用信息 */
  getAppInfo: () => { machineId: string; proxyServerHost: string }
  /** 获取配置 */
  getSetting: () => Koda.AppSetting
  /** 更新配置 */
  setSetting: (setting: Partial<Koda.AppSetting>) => void

  /** 获取快捷键配置 */
  getHotKey: () => Koda.HotKey.HotKeyConfigAll
  /** 快捷键配置更新操作 */
  hotkeyConfigAction: (action: Koda.HotKey.HotKeyActions) => void

  /** 获取上一次启动的版本号 */
  getLastStartInfo: () => Koda.LastStartInfo | null
  /** 保存上一次启动的版本号 */
  saveLastStartInfo: () => void
  /** 获取上一次选中的列表id */
  getListPrevSelectId: () => string | null
  /** 保存上一次选中的列表id */
  saveListPrevSelectId: (id: string) => void
  /** 获取搜索历史列表 */
  getSearchHistoryList: () => Koda.List.SearchHistoryList | null
  /** 保存搜索历史列表 */
  saveSearchHistoryList: (list: Koda.List.SearchHistoryList) => void

  /** 获取当前版本信息 */
  getCurrentVersionInfo: () => Koda.CurrentVersionInfo
  /** 获取缓存大小 */
  getCacheSize: () => number
  /** 获取资源缓存详情与曲目清单 */
  getResourceCacheDetail: () => Koda.ResourceCacheDetail
  /** 删除单条资源缓存 */
  deleteResourceCacheItem: (key: string) => boolean
  /** 清理缓存 */
  clearCache: () => void
  getAppLogs: (type: Koda.LogType) => Promise<string>
  clearAppLog: (type: Koda.LogType) => Promise<void>
  /** 向宿主转发原子歌词窗口快照至 view-lyric */
  sendLyricWindowSnapshot: (snapshot: Koda.DesktopLyric.LyricWindowSnapshot) => void
  executeCommand: (commandName: string, args: unknown[]) => Promise<unknown>
}>

/**
 * Desktop-only host actions (Electron main process). Never exposed on Web server.
 */
export declare type DesktopCommonActions = WrapPromiseRecord<{
  /** 最小化窗口 */
  minWindow: () => void
  /** 关闭窗口 */
  closeWindow: (isForce?: boolean) => void
  /** 退出应用 */
  exitApp: () => void
  /** 全屏窗口 */
  fullscreenWindow: (isFull: boolean) => void
  showOpenDialog: (options: Koda.OpenDialogOptions) => Promise<Koda.OpenDialogResult>
  showSaveDialog: (options: Koda.SaveDialogOptions) => Promise<Koda.SaveDialogResult>
  openDirInExplorer: (path: string) => void
  clipboardReadText: () => string
  clipboardWriteText: (text: string) => void
  openDevTools: () => void
  openUrl: (url: string) => void
  /** 获取系统字体列表 */
  getSystemFonts: () => string[]
  /** 获取快捷键状态（是否占用） */
  getHotkeyStatus: () => Koda.HotKey.HotKeyState
}>

/**
 * Web-only server actions (Koa/WS host). Never exposed on Desktop main process.
 */
export declare type WebCommonActions = WrapPromiseRecord<{
  setSystemThemeMode: (isDark: boolean) => void
  /** 获取 web 登录的设备 */
  getLoginDevices: () => Promise<{ list: Koda.LoginDevice[]; currentId: string }>
  /** 移除 web 登录设备 */
  removeLoginDevice: (id: string) => void
}>

/**
 * Browser-side preload helpers exposed locally on Web preload without hitting web-server.
 */
export declare type WebPreloadBrowserActions = WrapPromiseRecord<{
  closeWindow: (isForce?: boolean) => void
  openDirInExplorer: (path: string) => void
  clipboardReadText: () => string
  clipboardWriteText: (text: string) => void
  openUrl: (url: string) => void
  getHotkeyStatus: () => Koda.HotKey.HotKeyState
}>

/**
 * Union of all common actions across hosts (kept for renderer dispatch typing).
 */
export declare type ServerCommonActions = CoreCommonActions & DesktopCommonActions & WebCommonActions
