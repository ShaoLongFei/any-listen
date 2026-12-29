import { createMessage2Call } from 'message2call'

import { runWithAccountContext } from '@/app/shared/accountContext'
import { socketEvent } from '@/modules/ipc/event'
import type { ServerSocketWinMain } from '@/modules/ipc/websocket'
import { appLog } from '@/shared/log4js'

import { createExposeApp, createServerApp } from './app'
import { createExposeData } from './data'
import { createExposeDiagnostics } from './diagnostics'
import { createExposeDislike, createServerDislike } from './dislike'
import { createExposeDownload, createServerDownload } from './download'
import { createExposeExtension, createServerExtension } from './extension'
import { createExposeHotkey, createServerHotkey } from './hotkey'
import { createExposeList, createServerList } from './list'
import { createExposeMusic } from './music'
import { createExposePlayer, createServerPlayer } from './player'
import { createExposeResource } from './resource'
import { createExposeSoundEffect } from './soundEffect'
import { createExposeTheme } from './theme'

export type ExposeServerFunctions = Omit<
  AnyListen.IPC.ClientIPCActions,
  'winShow' | 'hotKeyDown' | 'showMessageBox' | 'showInputBox' | 'showOpenBox' | 'showSaveBox' | 'fullscreen'
>

export type ExposeClientFunctions = Omit<
  AnyListen.IPC.ServerIPCActions<ServerSocketWinMain>,
  | 'closeWindow'
  | 'exitApp'
  | 'minWindow'
  | 'fullscreenWindow'
  | 'getHotkeyStatus'
  | 'createDesktopLyricProcess'
  | 'showOpenDialog'
  | 'showSaveDialog'
  | 'openDirInExplorer'
  | 'clipboardReadText'
  | 'clipboardWriteText'
  | 'openDevTools'
  | 'openUrl'
  | 'messageBoxConfirm'
  | 'getSystemFonts'
  | 'showDesktopLyric'
  | 'hideDesktopLyric'
>

let isInitialized = false
export const init = () => {
  if (isInitialized) return
  isInitialized = true

  const exposeObj: ExposeClientFunctions = {
    ...createExposeApp(),
    ...createExposePlayer(),
    ...createExposeData(),
    ...createExposeDiagnostics(),
    ...createExposeHotkey(),
    ...createExposeList(),
    ...createExposeMusic(),
    ...createExposeResource(),
    ...createExposeDislike(),
    ...createExposeDownload(),
    ...createExposeTheme(),
    ...createExposeExtension(),
    ...createExposeSoundEffect(),
  }

  socketEvent.on('new_socket', (socket) => {
    if (socket.winType != 'main') return
    const msg2call = createMessage2Call<AnyListen.IPC.ClientCommonActions>({
      exposeObj,
      timeout: 0,
      isSendErrorStack: import.meta.env.DEV,
      sendMessage(data) {
        socket.sendMessage(data)
      },
      onCallBeforeParams(rawArgs) {
        return [socket, ...rawArgs]
      },
      onError(error, path, groupName) {
        if (error?.message === 'destroy' || error?.message === 'disconnected') return
        const name = groupName ?? ''
        // const userName = socket.userInfo?.name ?? ''
        // const deviceName = socket.keyInfo?.deviceName ?? ''
        appLog.error(`call ${name} ${path.join('.')} error:`, error)
        // if (groupName == null) return
        // // TODO
        // socket.close(IPC_CLOSE_CODE.failed)
      },
    })
    socket.remote = msg2call.remote
    socket.remoteQueuePlayer = msg2call.createRemoteGroup('player', { queue: true, timeout: 0 })
    socket.remoteQueueList = msg2call.createRemoteGroup('list', { queue: true, timeout: 0 })
    socket.remoteQueueDislike = msg2call.createRemoteGroup('dislike', { queue: true, timeout: 0 })
    socket.remoteQueueDownload = msg2call.createRemoteGroup('download', { queue: true, timeout: 0 })
    socket.remoteQueueExtension = msg2call.createRemoteGroup('extension_q', { queue: true, timeout: 0 })
    socket.remoteExtension = msg2call.createRemoteGroup('extension', { timeout: 60_000 })
    socket.onMessage = (message) => {
      runWithAccountContext(socket.keyInfo.accountId, () => {
        msg2call.message(message)
      })
    }
    socket.onClose(() => {
      msg2call.destroy()
    })
  })
}

export const rendererIPC: ExposeServerFunctions = {
  ...createServerApp(),
  ...createServerPlayer(),
  ...createServerHotkey(),
  ...createServerList(),
  ...createServerDislike(),
  ...createServerDownload(),
  ...createServerExtension(),
}
