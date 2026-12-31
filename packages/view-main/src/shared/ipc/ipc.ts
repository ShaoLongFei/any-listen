import app from './app/remote'
import command from './command/remote'
import dislike from './dislike/remote'
import { downloadClientRemote } from './download'
import extension from './extension/remote'
import hotkey from './hotkey/remote'
import list from './list/remote'
import player from './player/remote'

let connectIPCService: Koda.IPC.ConnectIPCSrivice | null
let ipc: Koda.IPC.ServerIPC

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
      ipc = _ipc
      window.testData = ipc
      onConnected()
    },
    onDisconnected,
    onFailed,
    onLogout,
    pwd,
  })
}

const _ipc = new Proxy(
  {},
  {
    get(target, property, receiver) {
      return ipc[property as keyof Koda.IPC.ServerIPC]
    },
  }
) as Koda.IPC.ServerIPC

export { _ipc as ipc }
