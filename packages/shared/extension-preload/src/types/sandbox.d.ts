import '@koda/types'

declare global {
  namespace AnyListen_API {
    type Locale = Koda.Locale
    type Platform = Koda.ExtensionVM.Env['platform']
    type Architecture = Koda.ExtensionVM.Env['arch']
    type ClientType = Koda.ClientType
    type Quality = Koda.Music.Quality
    type MusicInfo = Koda.Music.MusicInfo
    type MusicInfoOnline = Koda.Music.MusicInfoOnline
    type SongListItem = Koda.Resource.SongListItem
    type SongListDetailInfo = Koda.Resource.SongListDetailInfo
    type CommonItem = Koda.Resource.CommonItem
    type TagItem = Koda.Resource.TagItem
    type TagGroupItem = Koda.Resource.TagGroupItem
    type TopSongsItem = Koda.Resource.TopSongsItem
    type TopSongsDetailInfo = Koda.Resource.TopSongsDetailInfo
    type MusicCommentItem = Koda.Resource.MusicCommentItem
    type PlayInfo = Koda.IPCPlayer.PlayInfo
    type ListDataFull = Koda.List.ListDataFull

    type ParamsData = NonNullable<Koda.IPCExtension.RequestOptions['query']>
    type RequestOptions = Omit<Koda.IPCExtension.RequestOptions, 'signal'> & { signal?: unknown }
    type Response<Resp> = Koda.IPCExtension.Response<Resp>

    type ConverterFormatFrom = Koda.ExtensionVM.ConverterFormatFrom
    type ConverterFormatTo = Koda.ExtensionVM.ConverterFormatTo
    type ConverterBinaryFormatTo = Koda.ExtensionVM.ConverterBinaryFormatTo

    type AES_MODE = Koda.ExtensionVM.AES_MODE
    type RSA_PADDING = Koda.ExtensionVM.RSA_PADDING

    type MessageButton = Koda.IPCCommon.MessageButton
    type MessageDialogOptions = Omit<Koda.IPCCommon.MessageDialogOptions, 'title'> & { signal?: unknown }
    type InputDialogOptions = Koda.IPCCommon.InputDialogOptions & { signal?: unknown }
    type OpenDialogOptions = Omit<Koda.IPCCommon.OpenDialogOptions, 'defaultPath'>
    type SaveDialogOptions = Koda.IPCCommon.SaveDialogOptions

    /** 环境相关 */
    interface Env {
      /** 客户端类型 */
      readonly clientType: ClientType
      /** 扩展系统版本号 */
      readonly version: Koda.ExtensionVM.Env['version']
      /** 运行平台 */
      readonly platform: Platform
      /** 架构 */
      readonly arch: Architecture
      /** 语言 */
      readonly locale: Locale
      /** 扩展公钥 */
      readonly publicKey: Koda.ExtensionVM.Extension['publicKey']
      /** 扩展版本号 */
      readonly extensionVersion: Koda.ExtensionVM.Extension['version']

      readonly onLocaleChanged: (callback: (locale: Locale) => void) => () => void
    }

    interface Constants {
      readonly storageDir: string
      readonly extensionDir: string
    }

    /** 应用相关 */
    interface App {
      showMessage: (message: string, options?: MessageDialogOptions) => Promise<number>
      showInputDialog: (options: InputDialogOptions) => Promise<string>
      showOpenDialog: (options: OpenDialogOptions) => Promise<string[]>
      showSaveDialog: (options: SaveDialogOptions) => Promise<string>
      readOpenDialogFile: Koda.IPCExtension.PreloadIPCActions['readOpenBoxFile']
      writeSaveDialogFile: Koda.IPCExtension.PreloadIPCActions['writeSaveBoxFile']
    }

    interface MusicList extends Pick<Koda.IPCExtension.PreloadIPCActions, 'getAllUserLists' | 'getListMusics' | 'listAction'> {
      onListAction: (handler: (action: Koda.IPCList.ActionList) => unknown) => () => void
    }

    interface Player extends Pick<
      Koda.IPCExtension.PreloadIPCActions,
      'getPlayInfo' | 'playListAction' | 'playerAction' | 'playHistoryListAction'
    > {
      onPlayerEvent: (callback: (event: Koda.IPCPlayer.PlayerEvent) => unknown) => () => void
      onPlayListEvent: (callback: (action: Koda.IPCPlayer.PlayListAction) => unknown) => () => void
      onPlayHistoryEvent: (callback: (action: Koda.IPCPlayer.PlayHistoryListAction) => unknown) => () => void
    }

    type MusicUrlInfo = Koda.IPCExtension.MusicUrlInfo
    type MusicSearchResult = Koda.IPCExtension.ListCommonResult<Koda.Music.MusicInfoOnline>
    type ResourceAction = Koda.IPCExtension.ResourceAction

    type Logcat = Record<Koda.Extension.LogInfo['type'], (...args: unknown[]) => void>

    type Storage = Pick<
      Koda.IPCExtension.PreloadIPCActions,
      'writeFile' | 'readFile' | 'removeFile' | 'fileExists' | 'listFiles' | 'statFile'
    >

    type Crypto = Pick<
      Koda.IPCExtension.PreloadIPCActions,
      'aesEncrypt' | 'aesDecrypt' | 'rsaEncrypt' | 'rsaDecrypt' | 'randomBytes' | 'md5' | 'sha1' | 'sha256' | 'sha512'
    >

    interface Iconv {
      decode: Koda.IPCExtension.PreloadIPCActions['iconvDecode']
      encode: Koda.IPCExtension.PreloadIPCActions['iconvEncode']
    }

    type Zlib = Pick<Koda.IPCExtension.PreloadIPCActions, 'deflate' | 'inflate' | 'gzip' | 'gunzip'>

    interface Configuration extends Pick<Koda.IPCExtension.PreloadIPCActions, 'getConfigs' | 'setConfigs'> {
      onConfigChanged: (callback: (keys: string[], configuration: Record<string, unknown>) => void) => () => void
    }

    interface MusicUtils extends Pick<Koda.IPCExtension.PreloadIPCActions, 'writeProxyCache'> {
      createProxyUrl: (url: string, options?: RequestOptions, enabledCache?: boolean) => Promise<string>
    }

    interface IsolateContext {
      sendMessage: (message: unknown) => Promise<void>
      run: (code: string) => Promise<void>
      runFile: (filePath: string) => Promise<void>
      destroy: () => Promise<void>
    }

    interface Command extends Pick<Koda.IPCExtension.PreloadIPCActions, 'getCommands'> {
      registerCommand: (command: string, callback: (...args: unknown[]) => Promise<unknown>) => Promise<() => void>
      executeCommand: (command: string, ...args: unknown[]) => Promise<unknown>
    }

    interface API {
      env: Env
      app: App
      musicList?: MusicList
      player?: Player
      musicUtils: MusicUtils
      /** http 请求 */
      request?: <Resp = unknown>(url: string, options?: RequestOptions) => Promise<Response<Resp>>
      t: (key: string, data?: Record<string, string | number | null | undefined>) => string
      logcat: Logcat
      storage: Storage
      configuration: Configuration
      registerResourceAction: (actions: Partial<ResourceAction>) => void
      utils: {
        crypto: Crypto
        iconv: Iconv
        zlib: Zlib
        createIsolateContext?: (onMessage: (message: unknown) => void) => Promise<IsolateContext>
        dataConverter: {
          <R extends ConverterFormatTo = 'binary'>(
            input: string,
            fromEncoding?: ConverterFormatFrom,
            toEncoding?: R
          ): Promise<R extends 'binary' ? Uint8Array : string>
          <R extends ConverterBinaryFormatTo = 'utf-8'>(
            input: Uint8Array,
            toEncoding?: R
          ): Promise<R extends 'binary' ? Uint8Array : string>
        }
      }
      command: Command
      constants: Constants
    }
  }
}

export {}
