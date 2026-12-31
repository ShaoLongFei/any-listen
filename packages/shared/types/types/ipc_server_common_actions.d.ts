// 可调用的服务端通用方法

export declare type ServerCommonActions = WarpPromiseRecord<{
  /** UI 初始完成 */
  inited: () => void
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
  setSystemThemeMode: (isDark: boolean) => void

  /** 获取应用信息 */
  getAppInfo: () => { machineId: string; proxyServerHost: string }
  /** 获取配置 */
  getSetting: () => Koda.AppSetting
  /** 更新配置 */
  setSetting: (setting: Partial<Koda.AppSetting>) => void

  /** 获取快捷键配置 */
  getHotKey: () => Koda.HotKey.HotKeyConfigAll
  /** 获取快捷键状态（是否占用） */
  getHotkeyStatus: () => Koda.HotKey.HotKeyState
  /** 快捷键配置更新操作 */
  hotkeyConfigAction: (action: Koda.HotKey.HotKeyActions) => void

  /** 获取 web 登录的设备 */
  getLoginDevices: () => Promise<{ list: Koda.LoginDevice[]; currentId: string }>
  /** 移除 web 登录设备 */
  removeLoginDevice: (id: string) => void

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

  /** 文件系统操作 */
  fileSystemAction: <T extends keyof Koda.FileSystem.Actions>(
    action: Koda.FileSystem.Actions[T][0]
  ) => Promise<Koda.FileSystem.Actions[T][1]>

  /** 获取当前版本信息 */
  getCurrentVersionInfo: () => Koda.CurrentVersionInfo
  /** 获取系统字体列表 */
  getSystemFonts: () => string[]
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
  executeCommand: (commandName: string, args: unknown[]) => Promise<unknown>
}>
