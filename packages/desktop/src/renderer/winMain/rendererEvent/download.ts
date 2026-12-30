import { getCurrentAccountScope } from '@any-listen/app/common/accountScope'
import { waitForDownloadModuleReady } from '@any-listen/app/modules/download'

import type { ExposeFunctions } from '.'

// 暴露给前端的方法
export const createExposeDownload = () => {
  return {
    async downloadEnqueueTracks(event, req) {
      return (await waitForDownloadModuleReady()).enqueueTracks(getCurrentAccountScope(), req)
    },
    async downloadEnqueueCollection(event, req) {
      return (await waitForDownloadModuleReady()).enqueueCollection(getCurrentAccountScope(), req)
    },
    async downloadUpgradeCollectionQuality(event, collectionId, newQuality) {
      return (await waitForDownloadModuleReady()).upgradeCollectionQuality(
        getCurrentAccountScope(),
        collectionId,
        newQuality
      )
    },
    async downloadRetryCollectionFailed(event, collectionId) {
      return (await waitForDownloadModuleReady()).retryCollectionFailed(getCurrentAccountScope(), collectionId)
    },
    async downloadGetOverview() {
      return (await waitForDownloadModuleReady()).getOverview(getCurrentAccountScope())
    },
    async downloadGetCollectionTracks(event, collectionId) {
      return (await waitForDownloadModuleReady()).getCollectionTracks(getCurrentAccountScope(), collectionId)
    },
    async downloadPauseTask(event, taskId) {
      return (await waitForDownloadModuleReady()).pauseTask(getCurrentAccountScope(), taskId)
    },
    async downloadResumeTask(event, taskId) {
      return (await waitForDownloadModuleReady()).resumeTask(getCurrentAccountScope(), taskId)
    },
    async downloadRetryTask(event, taskId) {
      return (await waitForDownloadModuleReady()).retryTask(getCurrentAccountScope(), taskId)
    },
    async downloadCancelTask(event, taskId) {
      return (await waitForDownloadModuleReady()).cancelTask(getCurrentAccountScope(), taskId)
    },
    async downloadRemoveSingleTracks(event, trackKeys) {
      return (await waitForDownloadModuleReady()).removeSingleTracks(getCurrentAccountScope(), trackKeys)
    },
    async downloadRemoveCollection(event, collectionId) {
      return (await waitForDownloadModuleReady()).removeCollection(getCurrentAccountScope(), collectionId)
    },
    async downloadDetachTrackFromCollection(event, collectionId, trackKey) {
      return (await waitForDownloadModuleReady()).detachTrackFromCollection(
        getCurrentAccountScope(),
        collectionId,
        trackKey
      )
    },
  } satisfies Partial<ExposeFunctions>
}
