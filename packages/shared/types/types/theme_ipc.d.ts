declare namespace AnyListen {
  namespace IPCTheme {
    type ServerActions = WarpPromiseRecord<{
      /** 获取主题配置（固定 B1 唱片月刊主题） */
      getThemeSetting: () => ThemeSetting
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ServerActions>
  }
}
