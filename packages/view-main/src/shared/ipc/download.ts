import SingleEvent from '@koda/web/SimpleSingleEvent'

import { ipc } from './ipc'

export const downloadEventStream = new SingleEvent<[event: Koda.DownloadV2.DownloadEvent]>()

export const downloadClientRemote = {
  async downloadEvent(event) {
    downloadEventStream.emit(event)
  },
} satisfies Partial<Koda.IPC.ClientIPC>

export const enqueueTracks: Koda.IPC.CoreRpc['downloadEnqueueTracks'] = async (req) => {
  return ipc.downloadEnqueueTracks(req)
}

export const enqueueCollection: Koda.IPC.CoreRpc['downloadEnqueueCollection'] = async (req) => {
  return ipc.downloadEnqueueCollection(req)
}

export const upgradeCollectionQuality: Koda.IPC.CoreRpc['downloadUpgradeCollectionQuality'] = async (
  collectionId,
  newQuality
) => {
  return ipc.downloadUpgradeCollectionQuality(collectionId, newQuality)
}

export const retryCollectionFailed: Koda.IPC.CoreRpc['downloadRetryCollectionFailed'] = async (collectionId) => {
  return ipc.downloadRetryCollectionFailed(collectionId)
}

export const getOverview: Koda.IPC.CoreRpc['downloadGetOverview'] = async () => {
  return ipc.downloadGetOverview()
}

export const getCollectionTracks: Koda.IPC.CoreRpc['downloadGetCollectionTracks'] = async (collectionId) => {
  return ipc.downloadGetCollectionTracks(collectionId)
}

export const pauseTask: Koda.IPC.CoreRpc['downloadPauseTask'] = async (taskId) => {
  return ipc.downloadPauseTask(taskId)
}

export const resumeTask: Koda.IPC.CoreRpc['downloadResumeTask'] = async (taskId) => {
  return ipc.downloadResumeTask(taskId)
}

export const retryTask: Koda.IPC.CoreRpc['downloadRetryTask'] = async (taskId) => {
  return ipc.downloadRetryTask(taskId)
}

export const cancelTask: Koda.IPC.CoreRpc['downloadCancelTask'] = async (taskId) => {
  return ipc.downloadCancelTask(taskId)
}

export const removeSingleTracks: Koda.IPC.CoreRpc['downloadRemoveSingleTracks'] = async (trackKeys) => {
  return ipc.downloadRemoveSingleTracks(trackKeys)
}

export const removeCollection: Koda.IPC.CoreRpc['downloadRemoveCollection'] = async (collectionId) => {
  return ipc.downloadRemoveCollection(collectionId)
}

export const detachTrackFromCollection: Koda.IPC.CoreRpc['downloadDetachTrackFromCollection'] = async (
  collectionId,
  trackKey
) => {
  return ipc.downloadDetachTrackFromCollection(collectionId, trackKey)
}

export const onDownloadEvent = (listener: (event: Koda.DownloadV2.DownloadEvent) => void): (() => void) => {
  return downloadEventStream.on(listener)
}
