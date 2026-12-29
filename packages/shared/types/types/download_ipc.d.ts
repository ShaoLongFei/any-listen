declare namespace AnyListen {
  namespace IPCDownload {
    type ServerActions = WarpPromiseRecord<{
      downloadEnqueueTracks: (req: DownloadV2.EnqueueTracksRequest) => void
      downloadEnqueueCollection: (req: DownloadV2.EnqueueCollectionRequest) => void
      downloadUpgradeCollectionQuality: (collectionId: string, newQuality: DownloadV2.DownloadQuality) => void
      downloadRetryCollectionFailed: (collectionId: string) => void
      downloadGetOverview: () => DownloadV2.DownloadOverview
      downloadGetCollectionTracks: (collectionId: string) => DownloadV2.DownloadCollectionTrackRecord[]
      downloadPauseTask: (taskId: string | 'all') => void
      downloadResumeTask: (taskId: string | 'all') => void
      downloadRetryTask: (taskId: string | 'all') => void
      downloadCancelTask: (taskId: string | 'all') => void
      downloadRemoveSingleTracks: (trackKeys: string[]) => void
      downloadRemoveCollection: (collectionId: string) => void
      downloadDetachTrackFromCollection: (collectionId: string, trackKey: string) => void
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ServerActions>

    type ClientActions = WarpPromiseRecord<{
      downloadStateChanged: (overview: DownloadV2.DownloadOverview) => void
    }>
    type ClientIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ClientActions>
  }
}
