import './dislike_list_ipc'
import './download_ipc'
import './extension_ipc'
import type { ClientCommonActions as _ClientCommonActions } from './ipc_client_common_actions'
import type {
  CoreCommonActions as _CoreCommonActions,
  DesktopCommonActions as _DesktopCommonActions,
  ServerCommonActions as _ServerCommonActions,
  WebCommonActions as _WebCommonActions,
  WebPreloadBrowserActions as _WebPreloadBrowserActions,
} from './ipc_server_common_actions'
import './list_ipc'
import './player_ipc'
import './sound_effect_ipc'
import './theme_ipc'
import './resource_ipc'
import './desktop_lyric_ipc'
import './diagnostics_ipc'

type ClientAllActions = Koda.IPC.ClientCommonActions &
  Koda.IPCPlayer.ClientActions &
  Koda.IPCList.ClientActions &
  Koda.IPCDislikeList.ClientActions &
  Koda.IPCDownload.ClientActions &
  Koda.IPCExtension.ClientActions

type CoreAllActions = _CoreCommonActions &
  Koda.IPCDiagnostics.ServerActions &
  Koda.IPCMusic.ServerActions &
  Koda.IPCResource.ServerActions &
  Koda.IPCTheme.ServerActions &
  Koda.IPCPlayer.ServerActions &
  Koda.IPCList.ServerActions &
  Koda.IPCDislikeList.ServerActions &
  Koda.IPCDownload.ServerActions &
  Koda.IPCExtension.CoreServerActions &
  Koda.IPCSoundEffect.ServerActions

type DesktopHostOnlyActions = _DesktopCommonActions & Koda.IPCExtension.DesktopManagementActions
type WebHostOnlyActions = _WebCommonActions
type WebPreloadExtraActions = _WebPreloadBrowserActions & Koda.IPCDesktopLyric.ServerActions

type ServerAllActions = CoreAllActions & DesktopHostOnlyActions & WebHostOnlyActions & Koda.IPCDesktopLyric.ServerActions

declare global {
  namespace Koda {
    namespace IPC {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      type WrapIPCHandlerActions<Socket, Actions extends Record<string, (...args: any[]) => Promise<any>>> = {
        [K in keyof Actions]: Socket extends undefined
          ? Actions[K]
          : (...args: [Socket, ...Parameters<Actions[K]>]) => ReturnType<Actions[K]>
      }

      /** Static capability slices per #13 */
      type CoreRpc = CoreAllActions
      type DesktopHostRpc = DesktopHostOnlyActions
      type WebHostRpc = WebHostOnlyActions
      type WebPreloadExtraRpc = WebPreloadExtraActions

      type DesktopServerRpc = CoreRpc & DesktopHostRpc
      type WebServerRpc = CoreRpc & WebHostRpc
      type WebPreloadRpc = WebServerRpc & WebPreloadExtraRpc
      type HostServerRpc = DesktopServerRpc | WebPreloadRpc

      type CoreRpcActions<Socket = undefined> = WrapIPCHandlerActions<Socket, CoreRpc>
      type DesktopHostRpcActions<Socket = undefined> = WrapIPCHandlerActions<Socket, DesktopHostRpc>
      type WebHostRpcActions<Socket = undefined> = WrapIPCHandlerActions<Socket, WebHostRpc>
      type DesktopServerRpcActions<Socket = undefined> = WrapIPCHandlerActions<Socket, DesktopServerRpc>
      type WebServerRpcActions<Socket = undefined> = WrapIPCHandlerActions<Socket, WebServerRpc>

      type ConnectIPCService = (options: {
        onConnected: (ipc: HostServerRpc) => void
        onDisconnected: () => void
        onFailed: (message: string) => void
        onLogout: () => void
        pwd: string
        clientCall: ClientIPC
      }) => void

      type WinType = 'main' | 'desktopLyric'
      type ServerCommonActions = _ServerCommonActions &
        IPCDiagnostics.ServerActions &
        IPCMusic.ServerActions &
        IPCResource.ServerActions &
        IPCSoundEffect.ServerActions &
        IPCTheme.ServerActions
      type ClientCommonActions = _ClientCommonActions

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
