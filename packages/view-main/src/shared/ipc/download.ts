import SingleEvent from '@koda/web/SimpleSingleEvent'

import { ipc } from './ipc'

export const downloadStateChangedEvent = new SingleEvent<[overview: Koda.DownloadV2.DownloadOverview]>()

export const downloadClientRemote = {
  async downloadStateChanged(overview) {
    downloadStateChangedEvent.emit(overview)
  },
} satisfies Partial<Koda.IPC.ClientIPC>

export const enqueueTracks: Koda.IPC.ServerIPC['downloadEnqueueTracks'] = async (req) => {
  return ipc.downloadEnqueueTracks(req)
}

export const enqueueCollection: Koda.IPC.ServerIPC['downloadEnqueueCollection'] = async (req) => {
  return ipc.downloadEnqueueCollection(req)
}

export const upgradeCollectionQuality: Koda.IPC.ServerIPC['downloadUpgradeCollectionQuality'] = async (
  collectionId,
  newQuality
) => {
  return ipc.downloadUpgradeCollectionQuality(collectionId, newQuality)
}

export const retryCollectionFailed: Koda.IPC.ServerIPC['downloadRetryCollectionFailed'] = async (collectionId) => {
  return ipc.downloadRetryCollectionFailed(collectionId)
}

export const getOverview: Koda.IPC.ServerIPC['downloadGetOverview'] = async () => {
  return ipc.downloadGetOverview()
}

export const getCollectionTracks: Koda.IPC.ServerIPC['downloadGetCollectionTracks'] = async (collectionId) => {
  return ipc.downloadGetCollectionTracks(collectionId)
}

export const pauseTask: Koda.IPC.ServerIPC['downloadPauseTask'] = async (taskId) => {
  return ipc.downloadPauseTask(taskId)
}

export const resumeTask: Koda.IPC.ServerIPC['downloadResumeTask'] = async (taskId) => {
  return ipc.downloadResumeTask(taskId)
}

export const retryTask: Koda.IPC.ServerIPC['downloadRetryTask'] = async (taskId) => {
  return ipc.downloadRetryTask(taskId)
}

export const cancelTask: Koda.IPC.ServerIPC['downloadCancelTask'] = async (taskId) => {
  return ipc.downloadCancelTask(taskId)
}

export const removeSingleTracks: Koda.IPC.ServerIPC['downloadRemoveSingleTracks'] = async (trackKeys) => {
  return ipc.downloadRemoveSingleTracks(trackKeys)
}

export const removeCollection: Koda.IPC.ServerIPC['downloadRemoveCollection'] = async (collectionId) => {
  return ipc.downloadRemoveCollection(collectionId)
}

export const detachTrackFromCollection: Koda.IPC.ServerIPC['downloadDetachTrackFromCollection'] = async (
  collectionId,
  trackKey
) => {
  return ipc.downloadDetachTrackFromCollection(collectionId, trackKey)
}

export const onStateChanged = (listener: (overview: Koda.DownloadV2.DownloadOverview) => void): (() => void) => {
  return downloadStateChangedEvent.on(listener)
}
