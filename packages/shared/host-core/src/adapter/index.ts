import type { KvStoreLike } from '@koda/app/modules/storage/accountKvStore'
import type { DBServiceTypes, ExtensionServiceTypes, UtilServiceTypes } from '@koda/app/modules/worker/utils'

export type HostBroadcastChannel = 'default' | 'player' | 'list' | 'dislike' | 'download' | 'extension_q'

export interface HostProxyConfig {
  host: string
  port: string
}

export interface HostAppInfo {
  machineId: string
  proxyServerHost: string
  version: Koda.CurrentVersionInfo
}

export interface HostWorkers {
  dbService: DBServiceTypes
  extensionService: ExtensionServiceTypes
  utilService: UtilServiceTypes
}

export interface HostStoreAccess {
  /** 获取与当前账号作用域绑定的 KV Store（Web 按 accountId 隔离于 account_kv，Desktop 默认作用域） */
  getStore(name: string): KvStoreLike
}

export interface HostLogger {
  info(...args: unknown[]): void
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

/**
 * 严格区分账号内广播 vs 显式作用域广播 vs 全局广播，且支持指定通道（保留 Web extension_q 串行队列）
 */
export interface HostTransport<TSession = unknown> {
  /** 返回会话唯一对象句柄，用于 preparationSession 绑定 */
  getSessionKey(session: TSession): object
  onSessionClose(session: TSession, cleanup: () => void): void

  /**
   * 主会话权限断言（供 getSourceDiagnostics 等敏感接口调用）：
   * - Web：断言 socket.winType === 'main' && Boolean(socket.keyInfo?.clientId)
   * - Desktop：断言 event.sender === getWebContents() && event.senderFrame === event.sender.mainFrame
   * 校验失败抛出 Error('Forbidden')。
   */
  assertMainSession(session: TSession): void

  /** 前端完成初始化握手时触发（Web 置 socket.isInited=true 并触发 new_socket_inited；Desktop 触发 winMainEvent.inited） */
  onSessionInited(session: TSession): void

  /** 向发起请求的当前会话发送强类型客户端事件（例如 audioResolveStage） */
  sendToSession(session: TSession, invoke: (client: Koda.IPC.ClientIPC) => Promise<unknown> | void): void

  /** 将 view-main 发来的原子歌词窗口快照转发给对应的 view-lyric 窗口 */
  relayLyricWindowSnapshot(session: TSession, snapshot: Koda.DesktopLyric.LyricWindowSnapshot): Promise<void> | void

  /**
   * 广播给当前账号作用域下的所有已就绪主窗口/客户端：
   * - 若 host.getAccountId() 返回 null（Web 端无 ALS 上下文），严格丢弃，绝不回退为全员广播（防跨账号泄漏）
   * - Desktop 恒定发送给主窗口
   */
  broadcastToAccount(channel: HostBroadcastChannel, invoke: (client: Koda.IPC.ClientIPC) => Promise<unknown> | void): void

  /**
   * 广播给显式指定的 accountScope（供下载管理器等脱离 ALS 的后台异步回调使用）：
   * - Web 端若 accountScope 为空/null，严格丢弃（保持 downloadStateChanged 既有隔离语义）
   * - Desktop 恒定发送给主窗口
   */
  broadcastToScope(
    accountScope: string | null,
    channel: HostBroadcastChannel,
    invoke: (client: Koda.IPC.ClientIPC) => Promise<unknown> | void
  ): void

  /**
   * 广播给所有已就绪的主窗口/客户端（供全局共享缓存更新、全局扩展事件、全局日志等使用）：
   * - 支持指定 channel（例如 extensionEvent 必须走 'extension_q' 保持 Web 端 FIFO 队列语义）
   */
  broadcastToAll(channel: HostBroadcastChannel, invoke: (client: Koda.IPC.ClientIPC) => Promise<unknown> | void): void
}

/**
 * 宿主生命周期事件订阅契约：
 * Layer 3 共享模块统一通过此契约监听宿主事件，不把平台私有 appEvent 强搬出宿主包。
 */
export interface HostLifecycleEvents {
  onAppInited(listener: () => void): void
  onConfigUpdated(listener: (keys: Array<keyof Koda.AppSetting>, setting: Partial<Koda.AppSetting>) => void): void
  onLocaleChanged(listener: (locale: Koda.Locale) => void): void
  onProxyChanged(listener: (proxy: HostProxyConfig) => void): void
  onClientConnected?(listener: () => void): void
}

/**
 * 扩展宿主运行时与 UI 桥接：
 * 平台侧 clientTools（Web 的多连接 connectTools/boxTools/fileSystem；Desktop 的非模态 showMessageBox）
 * 各自保留在宿主包内，通过此适配器注入给共享 extension 模块。
 */
export interface HostExtensionAdapter {
  getSetupConfig(): {
    preloadPath: string
    proxy?: HostProxyConfig
    ghMirrorHosts?: string[]
    allowRuntimeMirrorUpdate?: boolean
  }
  restartExtensionWorker(exposedFuncs: unknown): Promise<void>
  createIconPublicPath?(extId: string, iconPath: string): Promise<string>
  removeIconPublicPath?(extId: string): Promise<void>
  onLogOutput?(info: Koda.Extension.LogInfo): void
  ui: {
    showMessageBox(extId: string, options: unknown): Promise<unknown>
    closeMessageBox(key: string): void
    showInputBox(extId: string, options: unknown): Promise<unknown>
    showOpenBox(extId: string, options: unknown): Promise<unknown>
    showSaveBox(extId: string, options: unknown): Promise<unknown>
    /** Optional keyed UI dialog methods preserving MainIPCActions key & validateInput proxy-callback semantics */
    showMessageBoxWithKey?(key: string, extId: string, options: Koda.IPCCommon.MessageDialogOptions): Promise<number>
    showInputBoxWithKey?(
      key: string,
      extId: string,
      options: Omit<Koda.IPCCommon.InputDialogOptions, 'validateInput'>,
      validateInput: Koda.IPCCommon.InputDialogOptions['validateInput']
    ): Promise<string>
    showOpenBoxWithKey?(key: string, extId: string, options: Koda.IPCCommon.OpenDialogOptions): Promise<string[]>
    showSaveBoxWithKey?(key: string, extId: string, options: Koda.IPCCommon.SaveDialogOptions): Promise<string>
  }
  /** 仅 Web 端提供虚拟文件系统扩展桥接；Desktop 可省略（走原生文件对话框/FS） */
  fileSystem?: {
    handleExtensionRequest?(...args: unknown[]): Promise<unknown>
  }
}

export interface HostCacheExtras {
  getExtraCacheSize(): Promise<number>
  clearExtraCache(): Promise<void>
}

export interface HostAdapter<TSession = unknown> {
  readonly kind: 'web' | 'desktop'

  /**
   * 账号上下文：
   * - Web：来自 AsyncLocalStorage，处于请求外时返回 null（不折叠为 '__default__'，杜绝隐式串号）
   * - Desktop：恒定返回 '__default__'
   */
  getAccountId(): string | null
  runInAccountContext<T>(accountId: string, fn: () => T): T

  /** 路径与运行态信息 */
  getDataPath(): string
  getAppInfo(): HostAppInfo

  /**
   * 配置读写：
   * - Web 端按 WEB_WRITABLE_SETTINGS_SECTIONS 白名单执行安全过滤（拒绝写 desktop/network 域段），
   *   下沉到 Web HostAdapter.updateSetting() 与 saveSetting() 内执行纵深防御。
   */
  getSetting(): Koda.AppSetting
  updateSetting(setting: Partial<Koda.AppSetting>): Promise<Partial<Koda.AppSetting>>

  readonly workers: HostWorkers
  readonly stores: HostStoreAccess
  readonly transport: HostTransport<TSession>
  readonly events: HostLifecycleEvents
  readonly extension: HostExtensionAdapter
  readonly logger: HostLogger

  /** Desktop 可选注入 Electron 浏览器缓存统计/清理钩子 */
  readonly cacheExtras?: HostCacheExtras
  /** 可选主题扩展钩子（Desktop 联动 nativeTheme 等） */
  getThemeExtra?(): Promise<unknown>
}
