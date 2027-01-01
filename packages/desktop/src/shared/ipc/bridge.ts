import { AsyncLocalStorage } from 'node:async_hooks'

import { parseIpcMessagePayload } from '@koda/app/utils/boundarySchemas'
import { createMessage2Call } from 'message2call'

import { createName } from './names'

export interface IpcMainLike<TEvent = Electron.IpcMainEvent> {
  on(channel: string, listener: (event: TEvent, data: unknown) => void): unknown
  off?(channel: string, listener: (event: TEvent, data: unknown) => void): unknown
}

export interface CreateIpcMainBridgeOptions<TEvent = Electron.IpcMainEvent> {
  ipc: IpcMainLike<TEvent>
  onInvalidPayload?: (reason: string) => void
}

export type IpcExposeHandlers = Record<string, (...args: never[]) => Promise<unknown>>

export const createIpcMainBridge = <TRemote, TEvent = Electron.IpcMainEvent>(
  namespace: string,
  exposeObj: IpcExposeHandlers,
  sendEvent: (channelName: string, data: unknown) => void,
  options: CreateIpcMainBridgeOptions<TEvent>
) => {
  const eventStorage = new AsyncLocalStorage<TEvent>()
  const channelName = createName(namespace)
  const message2call = createMessage2Call<TRemote>({
    exposeObj,
    sendMessage(data) {
      sendEvent(channelName, data)
    },
    onCallBeforeParams(rawArgs) {
      const event = eventStorage.getStore()
      if (event === undefined) {
        throw new Error(`Missing IPC event context on channel ${channelName}`)
      }
      return [event, ...rawArgs]
    },
    isSendErrorStack: true,
    timeout: 0,
  })

  const listener = (event: TEvent, data: unknown) => {
    const validated = parseIpcMessagePayload(data)
    if (!validated.ok) {
      options.onInvalidPayload?.(validated.error)
      return
    }
    eventStorage.run(event, () => {
      message2call.message(validated.value)
    })
  }

  options.ipc.on(channelName, listener)

  return {
    channelName,
    remote: message2call.remote,
    destroy() {
      options.ipc.off?.(channelName, listener)
      message2call.destroy()
    },
  }
}
