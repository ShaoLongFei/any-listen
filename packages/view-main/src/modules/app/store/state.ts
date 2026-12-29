export interface InitState {
  machineId: string
  proxyServerHost: string
  rootOffsetX: number
  rootOffsetY: number
  isShowPact: boolean
  isShowChangeLog: boolean
  isFullscreen: boolean

  workerInitPromiseMain: Promise<void>
  os: 'windows' | 'linux' | 'mac'
}

export const appState: InitState = {
  machineId: '',
  proxyServerHost: '',
  rootOffsetX: import.meta.env.VITE_IS_WEB || window.dt ? 0 : 8,
  rootOffsetY: import.meta.env.VITE_IS_WEB || window.dt ? 0 : 8,
  isShowPact: false,
  isShowChangeLog: false,
  isFullscreen: Boolean(import.meta.env.VITE_IS_WEB),
  workerInitPromiseMain: Promise.resolve(),
  os: window.os,
}
