import { getCurrentAccountScope } from '@any-listen/app/common/accountScope'
import { type DownloadManager, waitForDownloadModuleReady } from '@any-listen/app/modules/download'

import type { HostAdapter } from '../adapter'

export interface DownloadHandlerOptions {
  getDownloadManager?: () => Promise<DownloadManager>
}

export function createExposeDownload<TSession>(host: HostAdapter<TSession>, options: DownloadHandlerOptions = {}) {
  const getReadyManager = options.getDownloadManager ?? waitForDownloadModuleReady
  const getScope = () => host.getAccountId() ?? getCurrentAccountScope()

  return {
    async downloadEnqueueTracks(_session: TSession, req: AnyListen.DownloadV2.EnqueueTracksRequest) {
      return (await getReadyManager()).enqueueTracks(getScope(), req)
    },
    async downloadEnqueueCollection(_session: TSession, req: AnyListen.DownloadV2.EnqueueCollectionRequest) {
      return (await getReadyManager()).enqueueCollection(getScope(), req)
    },
    async downloadUpgradeCollectionQuality(
      _session: TSession,
      collectionId: string,
      newQuality: AnyListen.DownloadV2.DownloadQuality
    ) {
      return (await getReadyManager()).upgradeCollectionQuality(getScope(), collectionId, newQuality)
    },
    async downloadRetryCollectionFailed(_session: TSession, collectionId: string) {
      return (await getReadyManager()).retryCollectionFailed(getScope(), collectionId)
    },
    async downloadGetOverview(_session: TSession) {
      return (await getReadyManager()).getOverview(getScope())
    },
    async downloadGetCollectionTracks(_session: TSession, collectionId: string) {
      return (await getReadyManager()).getCollectionTracks(getScope(), collectionId)
    },
    async downloadPauseTask(_session: TSession, taskId: string | 'all') {
      return (await getReadyManager()).pauseTask(getScope(), taskId)
    },
    async downloadResumeTask(_session: TSession, taskId: string | 'all') {
      return (await getReadyManager()).resumeTask(getScope(), taskId)
    },
    async downloadRetryTask(_session: TSession, taskId: string | 'all') {
      return (await getReadyManager()).retryTask(getScope(), taskId)
    },
    async downloadCancelTask(_session: TSession, taskId: string | 'all') {
      return (await getReadyManager()).cancelTask(getScope(), taskId)
    },
    async downloadRemoveSingleTracks(_session: TSession, trackKeys: string[]) {
      return (await getReadyManager()).removeSingleTracks(getScope(), trackKeys)
    },
    async downloadRemoveCollection(_session: TSession, collectionId: string) {
      return (await getReadyManager()).removeCollection(getScope(), collectionId)
    },
    async downloadDetachTrackFromCollection(_session: TSession, collectionId: string, trackKey: string) {
      return (await getReadyManager()).detachTrackFromCollection(getScope(), collectionId, trackKey)
    },
  }
}
