declare namespace Koda {
  namespace IPCDislikeList {
    interface ListInfo {
      lastSyncDate?: number
      snapshotKey: string
    }

    type ActionList =
      | IPCAction<'dislike_data_overwrite', Dislike.DislikeRules>
      | IPCAction<'dislike_music_add', Dislike.DislikeMusicInfo[]>
      | IPCAction<'dislike_music_clear'>

    type SyncMode = Dislike.MergeMode

    type ServerActions = WrapPromiseRecord<{
      getDislikeInfo: () => Dislike.DislikeInfo
      dislikeAction: (action: ActionList) => void
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ServerActions>

    type ClientActions = WrapPromiseRecord<{
      dislikeAction: (action: ActionList) => void
    }>
    type ClientIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ClientActions>
  }
}
