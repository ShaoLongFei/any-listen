declare namespace Koda {
  interface IpcMainEvent {
    event: Electron.IpcMainEvent
  }
  interface IpcMainEventParams<T> {
    event: Electron.IpcMainEvent
    params: T
  }
  type IpcMainEventListener = (params: Koda.IpcMainEvent) => void
  type IpcMainEventListenerParams<T> = (params: Koda.IpcMainEventParams<T>) => void

  interface IpcMainInvokeEvent {
    event: Electron.IpcMainInvokeEvent
  }
  interface IpcMainInvokeEventParams<T> {
    event: Electron.IpcMainInvokeEvent
    params: T
  }

  type IpcMainInvokeEventListener = (params: Koda.IpcMainInvokeEvent) => Promise<void>
  type IpcMainInvokeEventListenerParams<T> = (params: Koda.IpcMainInvokeEventParams<T>) => Promise<void>
  type IpcMainInvokeEventListenerValue<V> = (params: Koda.IpcMainInvokeEvent) => Promise<V>
  type IpcMainInvokeEventListenerParamsValue<T, V> = (params: Koda.IpcMainInvokeEventParams<T>) => Promise<V>
}
