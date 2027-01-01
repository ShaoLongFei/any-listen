declare namespace Koda {
  namespace IPCDesktopLyric {
    type ServerActions = WrapPromiseRecord<{
      showDesktopLyric: () => void
      hideDesktopLyric: () => void
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ServerActions>

    // type ClientActions = WrapPromiseRecord<{
    //   dislikeAction: (action: IPCDislikeList.ActionList) => void
    // }>
    // type ClientIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ClientActions>
  }
}
