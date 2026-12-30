import SingleEvent from '@any-listen/web/SimpleSingleEvent'

import { ipc } from './ipc'

export const downloadStateChangedEvent = new SingleEvent<[overview: AnyListen.DownloadV2.DownloadOverview]>()

export const downloadClientRemote = {
  async downloadStateChanged(overview) {
    downloadStateChangedEvent.emit(overview)
  },
} satisfies Partial<AnyListen.IPC.ClientIPC>

export const enqueueTracks: AnyListen.IPC.ServerIPC['downloadEnqueueTracks'] = async (req) => {
  return ipc.downloadEnqueueTracks(req)
}

export const enqueueCollection: AnyListen.IPC.ServerIPC['downloadEnqueueCollection'] = async (req) => {
  return ipc.downloadEnqueueCollection(req)
}

export const upgradeCollectionQuality: AnyListen.IPC.ServerIPC['downloadUpgradeCollectionQuality'] = async (
  collectionId,
  newQuality
) => {
  return ipc.downloadUpgradeCollectionQuality(collectionId, newQuality)
}

export const retryCollectionFailed: AnyListen.IPC.ServerIPC['downloadRetryCollectionFailed'] = async (collectionId) => {
  return ipc.downloadRetryCollectionFailed(collectionId)
}

export const getOverview: AnyListen.IPC.ServerIPC['downloadGetOverview'] = async () => {
  return ipc.downloadGetOverview()
}

export const getCollectionTracks: AnyListen.IPC.ServerIPC['downloadGetCollectionTracks'] = async (collectionId) => {
  return ipc.downloadGetCollectionTracks(collectionId)
}

export const pauseTask: AnyListen.IPC.ServerIPC['downloadPauseTask'] = async (taskId) => {
  return ipc.downloadPauseTask(taskId)
}

export const resumeTask: AnyListen.IPC.ServerIPC['downloadResumeTask'] = async (taskId) => {
  return ipc.downloadResumeTask(taskId)
}

export const retryTask: AnyListen.IPC.ServerIPC['downloadRetryTask'] = async (taskId) => {
  return ipc.downloadRetryTask(taskId)
}

export const cancelTask: AnyListen.IPC.ServerIPC['downloadCancelTask'] = async (taskId) => {
  return ipc.downloadCancelTask(taskId)
}

export const removeSingleTracks: AnyListen.IPC.ServerIPC['downloadRemoveSingleTracks'] = async (trackKeys) => {
  return ipc.downloadRemoveSingleTracks(trackKeys)
}

export const removeCollection: AnyListen.IPC.ServerIPC['downloadRemoveCollection'] = async (collectionId) => {
  return ipc.downloadRemoveCollection(collectionId)
}

export const detachTrackFromCollection: AnyListen.IPC.ServerIPC['downloadDetachTrackFromCollection'] = async (
  collectionId,
  trackKey
) => {
  return ipc.downloadDetachTrackFromCollection(collectionId, trackKey)
}

export const onStateChanged = (listener: (overview: AnyListen.DownloadV2.DownloadOverview) => void): (() => void) => {
  return downloadStateChangedEvent.on(listener)
}
