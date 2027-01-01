declare namespace Koda {
  namespace IPCTheme {
    type ServerActions = WrapPromiseRecord<{
      /** 获取主题配置（固定 B1 唱片月刊主题） */
      getThemeSetting: () => ThemeSetting
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ServerActions>
  }
}
