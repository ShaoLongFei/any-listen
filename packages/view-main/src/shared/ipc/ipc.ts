import app from './app/remote'
import command from './command/remote'
import dislike from './dislike/remote'
import { downloadClientRemote } from './download'
import extension from './extension/remote'
import hotkey from './hotkey/remote'
import list from './list/remote'
import player from './player/remote'

let connectIPCService: Koda.IPC.ConnectIPCService | null
let hostRpc: Koda.IPC.HostServerRpc | null = null

export const connectIPC = (
  onConnected: () => void,
  onDisconnected: () => void,
  onFailed: (message: string) => void,
  onLogout: () => void,
  pwd = ''
) => {
  if (!connectIPCService) {
    if (!window.__anylisten_ipc_init__) throw new Error('ipc is not available')
    connectIPCService = window.__anylisten_ipc_init__
    delete window.__anylisten_ipc_init__
  }
  const exposeFuncs: Koda.IPC.ClientIPC = {
    ...app,
    ...dislike,
    ...downloadClientRemote,
    ...extension,
    ...hotkey,
    ...list,
    ...player,
    ...command,
  }
  connectIPCService({
    clientCall: exposeFuncs,
    onConnected: (_ipc) => {
      hostRpc = _ipc
      window.testData = hostRpc
      onConnected()
    },
    onDisconnected,
    onFailed,
    onLogout,
    pwd,
  })
}

const createSliceProxy = <T extends object>(sliceName: string): T =>
  new Proxy({} as T, {
    get(_target, property) {
      if (property === 'then') return undefined
      if (!hostRpc) {
        throw new Error(`IPC (${sliceName}) is not connected`)
      }
      const record = hostRpc as unknown as Record<PropertyKey, unknown>
      const member = record[property]
      if (typeof member !== 'function') {
        throw new Error(`RPC method "${String(property)}" is not available on current host (${sliceName})`)
      }
      return member
    },
  })

export const ipc = createSliceProxy<Koda.IPC.CoreRpc>('core')
export const desktopIpc = createSliceProxy<Koda.IPC.DesktopHostRpc>('desktop')
export const webIpc = createSliceProxy<Koda.IPC.WebHostRpc & Koda.IPC.WebPreloadExtraRpc>('web')
