import {
  cancelTask,
  detachTrackFromCollection,
  enqueueCollection,
  enqueueTracks,
  getCollectionTracks,
  getOverview,
  pauseTask,
  removeCollection,
  removeSingleTracks,
  resumeTask,
  retryCollectionFailed,
  retryTask,
  upgradeCollectionQuality,
} from '@/shared/ipc/download'

import { refreshDownloadOverview, setDownloadModalRequest } from './store.svelte'

export const openSingleDownloadModal = (tracks: AnyListen.Music.MusicInfo[]): void => {
  if (!tracks.length) return
  setDownloadModalRequest({
    kind: 'single',
    tracks,
  })
}

export const openCollectionDownloadModal = (
  collectionInfo: AnyListen.DownloadV2.EnqueueCollectionMeta,
  tracks: AnyListen.Music.MusicInfo[],
  autoSync?: boolean
): void => {
  if (!tracks.length) return
  setDownloadModalRequest({
    kind: 'collection',
    collection: collectionInfo,
    tracks,
    autoSync,
  })
}

export const closeDownloadModal = (): void => {
  setDownloadModalRequest(null)
}

export {
  cancelTask,
  detachTrackFromCollection,
  enqueueCollection,
  enqueueTracks,
  getCollectionTracks,
  getOverview,
  pauseTask,
  refreshDownloadOverview,
  removeCollection,
  removeSingleTracks,
  resumeTask,
  retryCollectionFailed,
  retryTask,
  upgradeCollectionQuality,
}
