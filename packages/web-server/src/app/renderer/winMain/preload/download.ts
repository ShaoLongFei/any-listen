import type { IPCSocket } from '@/preload/ws'

import type { ClientCall, ExposeFunctions } from '.'

// 暴露给后端的方法
export const createExposeDownload = (client: ClientCall) => {
  return {
    async downloadStateChanged(socket: IPCSocket, overview: AnyListen.DownloadV2.DownloadOverview) {
      return client.downloadStateChanged(overview)
    },
  } satisfies Partial<ExposeFunctions>
}

// 暴露给前端的方法
export const createClientDownload = (ipcSocket: IPCSocket) => {
  return {
    async downloadEnqueueTracks(req) {
      return ipcSocket.remoteQueueDownload.downloadEnqueueTracks(req)
    },
    async downloadEnqueueCollection(req) {
      return ipcSocket.remoteQueueDownload.downloadEnqueueCollection(req)
    },
    async downloadUpgradeCollectionQuality(collectionId, newQuality) {
      return ipcSocket.remoteQueueDownload.downloadUpgradeCollectionQuality(collectionId, newQuality)
    },
    async downloadRetryCollectionFailed(collectionId) {
      return ipcSocket.remoteQueueDownload.downloadRetryCollectionFailed(collectionId)
    },
    async downloadGetOverview() {
      return ipcSocket.remoteQueueDownload.downloadGetOverview()
    },
    async downloadGetCollectionTracks(collectionId) {
      return ipcSocket.remoteQueueDownload.downloadGetCollectionTracks(collectionId)
    },
    async downloadPauseTask(taskId) {
      return ipcSocket.remoteQueueDownload.downloadPauseTask(taskId)
    },
    async downloadResumeTask(taskId) {
      return ipcSocket.remoteQueueDownload.downloadResumeTask(taskId)
    },
    async downloadRetryTask(taskId) {
      return ipcSocket.remoteQueueDownload.downloadRetryTask(taskId)
    },
    async downloadCancelTask(taskId) {
      return ipcSocket.remoteQueueDownload.downloadCancelTask(taskId)
    },
    async downloadRemoveSingleTracks(trackKeys) {
      return ipcSocket.remoteQueueDownload.downloadRemoveSingleTracks(trackKeys)
    },
    async downloadRemoveCollection(collectionId) {
      return ipcSocket.remoteQueueDownload.downloadRemoveCollection(collectionId)
    },
    async downloadDetachTrackFromCollection(collectionId, trackKey) {
      return ipcSocket.remoteQueueDownload.downloadDetachTrackFromCollection(collectionId, trackKey)
    },
  } satisfies Partial<AnyListen.IPC.ServerIPC>
}
