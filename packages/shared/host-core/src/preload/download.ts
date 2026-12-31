import type { PreloadRemoteChannels } from '.'

export const createExposeDownload = (client: Koda.IPC.ClientIPC) => {
  return {
    async downloadStateChanged(_event, overview) {
      return client.downloadStateChanged(overview)
    },
  } satisfies Partial<Koda.IPC.ClientIPCActions<unknown>>
}

export const createClientDownload = (channels: PreloadRemoteChannels) => {
  const download = channels.queueDownload ?? channels.remote
  return {
    async downloadEnqueueTracks(req) {
      return download.downloadEnqueueTracks(req)
    },
    async downloadEnqueueCollection(req) {
      return download.downloadEnqueueCollection(req)
    },
    async downloadUpgradeCollectionQuality(collectionId, newQuality) {
      return download.downloadUpgradeCollectionQuality(collectionId, newQuality)
    },
    async downloadRetryCollectionFailed(collectionId) {
      return download.downloadRetryCollectionFailed(collectionId)
    },
    async downloadGetOverview() {
      return download.downloadGetOverview()
    },
    async downloadGetCollectionTracks(collectionId) {
      return download.downloadGetCollectionTracks(collectionId)
    },
    async downloadPauseTask(taskId) {
      return download.downloadPauseTask(taskId)
    },
    async downloadResumeTask(taskId) {
      return download.downloadResumeTask(taskId)
    },
    async downloadRetryTask(taskId) {
      return download.downloadRetryTask(taskId)
    },
    async downloadCancelTask(taskId) {
      return download.downloadCancelTask(taskId)
    },
    async downloadRemoveSingleTracks(trackKeys) {
      return download.downloadRemoveSingleTracks(trackKeys)
    },
    async downloadRemoveCollection(collectionId) {
      return download.downloadRemoveCollection(collectionId)
    },
    async downloadDetachTrackFromCollection(collectionId, trackKey) {
      return download.downloadDetachTrackFromCollection(collectionId, trackKey)
    },
  } satisfies Partial<Koda.IPC.ServerIPC>
}
