declare namespace Koda {
  namespace IPCDownload {
    type ServerActions = WrapPromiseRecord<{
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
    type ServerIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ServerActions>

    type ClientActions = WrapPromiseRecord<{
      downloadEvent: (event: DownloadV2.DownloadEvent) => void
    }>
    type ClientIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ClientActions>
  }
}
