import { getCurrentAccountScope } from '@any-listen/app/common/accountScope'
import { getDownloadManager, onDownloadStateChanged } from '@any-listen/app/modules/download'

import { getCurrentAccountId } from '@/app/shared/accountContext'
import { broadcast, broadcastAll } from '@/modules/ipc/websocket'

import type { ExposeClientFunctions, ExposeServerFunctions } from '.'

// 暴露给前端的方法
export const createExposeDownload = () => {
  return {
    async downloadEnqueueTracks(event, req) {
      return getDownloadManager().enqueueTracks(getCurrentAccountScope(), req)
    },
    async downloadEnqueueCollection(event, req) {
      return getDownloadManager().enqueueCollection(getCurrentAccountScope(), req)
    },
    async downloadUpgradeCollectionQuality(event, collectionId, newQuality) {
      return getDownloadManager().upgradeCollectionQuality(getCurrentAccountScope(), collectionId, newQuality)
    },
    async downloadRetryCollectionFailed(event, collectionId) {
      return getDownloadManager().retryCollectionFailed(getCurrentAccountScope(), collectionId)
    },
    async downloadGetOverview() {
      return getDownloadManager().getOverview(getCurrentAccountScope())
    },
    async downloadGetCollectionTracks(event, collectionId) {
      return getDownloadManager().getCollectionTracks(getCurrentAccountScope(), collectionId)
    },
    async downloadPauseTask(event, taskId) {
      return getDownloadManager().pauseTask(getCurrentAccountScope(), taskId)
    },
    async downloadResumeTask(event, taskId) {
      return getDownloadManager().resumeTask(getCurrentAccountScope(), taskId)
    },
    async downloadRetryTask(event, taskId) {
      return getDownloadManager().retryTask(getCurrentAccountScope(), taskId)
    },
    async downloadCancelTask(event, taskId) {
      return getDownloadManager().cancelTask(getCurrentAccountScope(), taskId)
    },
    async downloadRemoveSingleTracks(event, trackKeys) {
      return getDownloadManager().removeSingleTracks(getCurrentAccountScope(), trackKeys)
    },
    async downloadRemoveCollection(event, collectionId) {
      return getDownloadManager().removeCollection(getCurrentAccountScope(), collectionId)
    },
    async downloadDetachTrackFromCollection(event, collectionId, trackKey) {
      return getDownloadManager().detachTrackFromCollection(getCurrentAccountScope(), collectionId, trackKey)
    },
  } satisfies Partial<ExposeClientFunctions>
}

// 暴露给后端的方法
export const createServerDownload = () => {
  const pushToScope = (changedScope: string, overview: AnyListen.DownloadV2.DownloadOverview) => {
    broadcastAll((socket) => {
      if (socket.winType != 'main' || !socket.isInited) return
      if (socket.keyInfo.accountId !== changedScope) return
      void socket.remoteQueueDownload.downloadStateChanged(overview).catch(() => {})
    })
  }

  const actions = {
    async downloadStateChanged(overview) {
      const accountId = getCurrentAccountId()
      if (!accountId) return
      broadcast((socket) => {
        if (socket.winType != 'main' || !socket.isInited) return
        if (socket.keyInfo.accountId !== accountId) return
        void socket.remoteQueueDownload.downloadStateChanged(overview).catch(() => {})
      })
    },
  } satisfies Partial<ExposeServerFunctions>

  onDownloadStateChanged(pushToScope)

  return actions
}
