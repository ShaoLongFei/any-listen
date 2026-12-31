declare namespace Koda {
  interface IpcRendererEvent {
    event: Electron.IpcRendererEvent
  }
  interface IpcRendererEventParams<T> {
    event: Electron.IpcRendererEvent
    params: T
  }
  type IpcRendererEventListener = (params: Koda.IpcRendererEvent) => any
  type IpcRendererEventListenerParams<T> = (params: Koda.IpcRendererEventParams<T>) => any
}
