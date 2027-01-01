// 可调用的客户端通用方法

export declare type ClientCommonActions = WrapPromiseRecord<{
  /** 深链接 */
  deeplink: (deeplink: string) => void
  /** 设置更新 */
  settingChanged: (keys: Array<keyof Koda.AppSetting>, setting: Partial<Koda.AppSetting>) => void
  /** 快捷键配置更新 */
  hotKeyConfigUpdated: (config: Koda.HotKey.Config) => void
  /** 快捷键启用状态变更 */
  hotKeyEnabled: (config: Koda.HotKey.Enable) => void
  /** 窗口显示变更 */
  winShow: (show: boolean) => void
  /** 全屏模式变更 */
  fullscreen: (fullscreen: boolean) => void
  /** 显示消息弹窗 */
  showMessageBox: (key: string, extensionId: string, options: Koda.IPCCommon.MessageDialogOptions) => Promise<number>
  showInputBox: (
    key: string,
    extensionId: string,
    options: Omit<Koda.IPCCommon.InputDialogOptions, 'validateInput'>,
    validateInput: Koda.IPCCommon.InputDialogOptions['validateInput']
  ) => Promise<string>
  showOpenBox: (key: string, extensionId: string, options: Koda.IPCCommon.OpenDialogOptions) => Promise<string[]>
  showSaveBox: (key: string, extensionId: string, options: Koda.IPCCommon.SaveDialogOptions) => Promise<string>
  closeMessageBox: (key: string) => void
  appLog: (type: Koda.LogType, log: string) => void
  /** 强类型缓存变更事件（取代原 executeCommand('cacheUpdated', ...)） */
  cacheUpdated: (kind: Koda.IPCCommon.CacheUpdateKind) => void
  /** 强类型音频解析阶段事件（取代原 executeCommand('audioResolveStage', ...)） */
  audioResolveStage: (traceId: string, stage: Koda.IPCMusic.AudioResolveStage) => void
  executeCommand: (commandName: string, args: unknown[]) => Promise<unknown>
}>

declare global {
  namespace Koda {
    namespace IPCCommon {
      type CacheUpdateKind = 'musicUrl' | 'lyric' | 'resource'
      interface MessageButton {
        /** A short title like 'Retry', 'Open Log' etc. */
        text: string
        link?: string
      }
      interface MessageDialogOptions {
        type?: 'info' | 'warning' | 'error'
        title?: string
        textSelect?: boolean
        buttons?: MessageButton[]
        /** Human-readable detail message that is rendered less prominent. Note that detail is only shown for modal messages. */
        detail?: string
        /** Indicates that this message should be modal. */
        modal?: boolean
      }

      interface InputDialogOptions {
        /** Controls if a password input is shown. Password input hides the typed text. */
        password?: boolean
        /** An optional string to show as placeholder in the input box to guide the user what to type. */
        placeholder?: string
        /** The text to display underneath the input box. */
        prompt?: string
        /** An optional string that represents the title of the input box. */
        title?: string
        /** The value to pre-fill in the input box. */
        value?: string
        /** An optional function that will be called to validate input and to give a hint to the user. */
        validateInput?: (value: string) => Promise<null | undefined | string>
      }

      interface OpenDialogOptions {
        /** The resource the dialog shows when opened. */
        defaultPath?: string
        /** A human-readable string for the open button. */
        openLabel?: string
        /** Allow to select files, defaults to `true`. */
        canSelectFiles?: boolean
        /** Allow to select folders, defaults to `false`. */
        canSelectFolders?: boolean
        /** Allow to select many files or folders. */
        canSelectMany?: boolean
        /**
         *  A set of file filters that are used by the dialog. Each entry is a human-readable label,
         * like "TypeScript", and an array of extensions, for example:
         * ```ts
         * {
         *   'Images': ['png', 'jpg'],
         *   'TypeScript': ['ts', 'tsx']
         * }
         * ```
         */
        filters?: Record<string, string[]>
        /**
         * Dialog title.
         *
         * This parameter might be ignored, as not all operating systems display a title on open dialogs
         * (for example, macOS).
         */
        title: string
      }

      interface SaveDialogOptions {
        /** The resource the dialog shows when opened. */
        defaultFileName?: string
        /** A human-readable string for the save button. */
        saveLabel?: string
        /**
         * A set of file filters that are used by the dialog. Each entry is a human-readable label,
         * like "TypeScript", and an array of extensions, for example:
         * ```ts
         * {
         *   'Images': ['png', 'jpg'],
         *   'TypeScript': ['ts', 'tsx']
         * }
         * ```
         */
        filters?: Record<string, string[]>
        /**
         * Dialog title.
         *
         * This parameter might be ignored, as not all operating systems display a title on save dialogs
         * (for example, macOS).
         */
        title: string
        /** Allow to select folder, defaults to `false`. */
        canSelectFolder?: boolean
      }
    }
  }
}
