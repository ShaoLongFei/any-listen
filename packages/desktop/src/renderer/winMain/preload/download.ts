import type { ClientCall, ExposeFunctions, MainCall } from '.'

// 暴露给后端的方法
export const createExposeDownload = (client: ClientCall) => {
  return {
    async downloadStateChanged(event, overview) {
      return client.downloadStateChanged(overview)
    },
  } satisfies Partial<ExposeFunctions>
}

// 暴露给前端的方法
export const createClientDownload = (main: MainCall) => {
  return {
    async downloadEnqueueTracks(req) {
      return main.downloadEnqueueTracks(req)
    },
    async downloadEnqueueCollection(req) {
      return main.downloadEnqueueCollection(req)
    },
    async downloadUpgradeCollectionQuality(collectionId, newQuality) {
      return main.downloadUpgradeCollectionQuality(collectionId, newQuality)
    },
    async downloadRetryCollectionFailed(collectionId) {
      return main.downloadRetryCollectionFailed(collectionId)
    },
    async downloadGetOverview() {
      return main.downloadGetOverview()
    },
    async downloadGetCollectionTracks(collectionId) {
      return main.downloadGetCollectionTracks(collectionId)
    },
    async downloadPauseTask(taskId) {
      return main.downloadPauseTask(taskId)
    },
    async downloadResumeTask(taskId) {
      return main.downloadResumeTask(taskId)
    },
    async downloadRetryTask(taskId) {
      return main.downloadRetryTask(taskId)
    },
    async downloadCancelTask(taskId) {
      return main.downloadCancelTask(taskId)
    },
    async downloadRemoveSingleTracks(trackKeys) {
      return main.downloadRemoveSingleTracks(trackKeys)
    },
    async downloadRemoveCollection(collectionId) {
      return main.downloadRemoveCollection(collectionId)
    },
    async downloadDetachTrackFromCollection(collectionId, trackKey) {
      return main.downloadDetachTrackFromCollection(collectionId, trackKey)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
