import { LIST_IDS } from '@any-listen/common/constants'

import type { ListInfo } from '@/components/common/MusicList/type'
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

import { getCollectionDownloadState, refreshDownloadOverview, setDownloadModalRequest } from './store.svelte'

export const DOWNLOAD_QUALITY_RANK: Record<AnyListen.DownloadV2.DownloadQuality, number> = {
  '128k': 1,
  '320k': 2,
  flac: 3,
  flac24bit: 4,
}

export const DOWNLOAD_QUALITIES: readonly AnyListen.DownloadV2.DownloadQuality[] = [
  '128k',
  '320k',
  'flac',
  'flac24bit',
]

export const normalizeDownloadQuality = (raw?: string | null): AnyListen.DownloadV2.DownloadQuality => {
  if (raw === '128k' || raw === '320k' || raw === 'flac' || raw === 'flac24bit') return raw
  if (raw === '192k') return '128k'
  if (raw === 'wav' || raw === 'dolby') return 'flac'
  if (raw === 'master') return 'flac24bit'
  return '320k'
}

export const formatDownloadQualityBadge = (quality: AnyListen.DownloadV2.DownloadQuality): string => {
  switch (quality) {
    case '128k':
      return '128K'
    case '320k':
      return '320K'
    case 'flac':
      return 'FLAC'
    case 'flac24bit':
      return 'Hi-Res'
  }
}

export interface DownloadCollectionTarget {
  collection: AnyListen.DownloadV2.EnqueueCollectionMeta
  autoSync: boolean
}

export const buildDownloadCollectionMetaFromMyList = (
  list: AnyListen.List.MyListInfo,
  coverUrl?: string | null
): DownloadCollectionTarget | null => {
  if (!list.id || list.id === LIST_IDS.DEFAULT || list.id === LIST_IDS.LAST_PLAYED) return null
  if (list.type !== 'online') {
    return {
      collection: {
        collectionId: `user:${list.id}`,
        kind: 'user',
        sourceListId: list.id,
        sourcePlatform: null,
        name: list.name,
        description: list.meta.desc || null,
        coverUrl: coverUrl || list.meta.pic || null,
      },
      autoSync: true,
    }
  }
  const source = list.meta.source || ''
  const sourceListId = list.meta.syncId || list.id
  return {
    collection: {
      collectionId: `online:${source}:${sourceListId}`,
      kind: 'online',
      sourceListId,
      sourcePlatform: source || null,
      name: list.name,
      description: list.meta.desc || null,
      coverUrl: coverUrl || list.meta.pic || null,
    },
    autoSync: false,
  }
}

export const buildDownloadCollectionMetaFromListInfo = (listInfo: ListInfo): DownloadCollectionTarget | null => {
  if (!listInfo.id || listInfo.id === LIST_IDS.DEFAULT || listInfo.id === LIST_IDS.LAST_PLAYED) return null
  if (listInfo.type !== 'online') {
    return {
      collection: {
        collectionId: `user:${listInfo.id}`,
        kind: 'user',
        sourceListId: listInfo.id,
        sourcePlatform: null,
        name: listInfo.name,
        description: listInfo.desc || null,
        coverUrl: listInfo.pic || null,
      },
      autoSync: true,
    }
  }
  const source = listInfo.listMeta.source || ''
  const syncIdRaw = listInfo.listMeta.syncId
  const sourceListId = typeof syncIdRaw === 'string' && syncIdRaw ? syncIdRaw : listInfo.id
  return {
    collection: {
      collectionId: `online:${source}:${sourceListId}`,
      kind: 'online',
      sourceListId,
      sourcePlatform: source || null,
      name: listInfo.name,
      description: listInfo.desc || null,
      coverUrl: listInfo.pic || null,
    },
    autoSync: false,
  }
}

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
  autoSync?: boolean,
  merge?: boolean
): void => {
  const existingCol = getCollectionDownloadState(collectionInfo.collectionId)
  if (!tracks.length && !(collectionInfo.kind === 'user' && existingCol?.autoSync)) return
  setDownloadModalRequest({
    kind: 'collection',
    collection: collectionInfo,
    tracks,
    autoSync,
    merge,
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
