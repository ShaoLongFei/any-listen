interface _ClientCommonActions {
  /** 鼠标离开窗口 */
  mouseLeave: () => void
  /** 原子化歌词窗口快照推送（供 view-lyric 直接消费） */
  onLyricWindowSnapshot?: (snapshot: Koda.DesktopLyric.LyricWindowSnapshot) => void
}
interface _ServerCommonActions {
  /** 窗口初始化完成 */
  inited: () => void
  /** 设置窗口大小 */
  setWinBounds: (bounds: Koda.DesktopLyric.NewBounds) => void
  /** 鼠标进入或离开窗口 */
  mouseEnterLeave: (isEnter: boolean) => void
}

type ClientAllActions = Koda.IPC_Lyric.ClientCommonActions
type ServerAllActions = Koda.IPC_Lyric.ServerCommonActions

declare global {
  namespace Koda {
    namespace IPC_Lyric {
      type WrapIPCHandlerActions<
        Socket,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        Actions extends Record<string, ((...args: any[]) => Promise<any>) | undefined>,
      > = {
        [K in keyof Actions]: NonNullable<Actions[K]> extends (...args: infer P) => infer R
          ? Socket extends undefined
            ? (...args: P) => R
            : (...args: [Socket, ...P]) => R
          : never
      }

      type ConnectIPCService = (options: {
        onConnected: (ipc: ServerIPC) => void
        onDisconnected: () => void
        onFailed: (message: string) => void
        clientCall: ClientIPC
      }) => void
      type WinType = 'main' | 'desktopLyric'
      type ServerCommonActions = WrapPromiseRecord<_ServerCommonActions>
      type ClientCommonActions = WrapPromiseRecord<_ClientCommonActions>

      type ClientIPCCommonActions<Socket = undefined> = WrapIPCHandlerActions<Socket, ClientCommonActions>
      type ClientIPCActions<Socket = undefined> = WrapIPCHandlerActions<Socket, ClientAllActions>

      type ServerIPCCommonActions<Socket = undefined> = WrapIPCHandlerActions<Socket, ServerCommonActions>
      type ServerIPCActions<Socket = undefined> = WrapIPCHandlerActions<Socket, ServerAllActions>

      type ClientIPC = ClientAllActions
      type ServerIPC = ServerAllActions

      interface NodeEnv {
        setTimeout: (callback: () => void, delay?: number) => number
        clearTimeout: (id: number) => void
      }
    }
  }
}

export {}
