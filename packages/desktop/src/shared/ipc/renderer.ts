import { parseIpcMessagePayload } from '@koda/app/utils/boundarySchemas'
import { ipcRenderer } from 'electron'
import { createMessage2Call } from 'message2call'

import { createName } from './names'

export const createMainCall = <T>(
  namespace: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  exposeObj: Record<string, (...args: any[]) => Promise<unknown>>
) => {
  const eventStack: Electron.IpcRendererEvent[] = []
  const channelName = createName(namespace)
  const message2call = createMessage2Call<T>({
    exposeObj,
    sendMessage(data) {
      ipcRenderer.send(channelName, data)
    },
    onCallBeforeParams(rawArgs) {
      const currentEvent = eventStack[eventStack.length - 1]
      return [currentEvent, ...rawArgs]
    },
    isSendErrorStack: true,
    timeout: 0,
  })
  ipcRenderer.on(channelName, (event, data) => {
    const validated = parseIpcMessagePayload(data)
    if (!validated.ok) {
      console.error(`[desktop-ipc-renderer] rejected invalid IPC payload on ${namespace}:`, validated.error)
      return
    }
    eventStack.push(event)
    try {
      message2call.message(validated.value)
    } finally {
      eventStack.pop()
    }
  })

  return {
    remote: message2call.remote,
    destroy: message2call.destroy,
  }
}
