import type { QueueOriginKind } from '@koda/domain/queue'

export type { QueueOriginKind }

export interface LibraryQueueOrigin {
  readonly kind: 'library'
  readonly playlistId: string
  readonly linked: boolean
}

export interface OnlinePlaylistQueueOrigin {
  readonly kind: 'online_playlist'
  readonly platform: string
  readonly listId: string
  readonly extensionId?: string
  readonly name?: string
}

export interface ChartQueueOrigin {
  readonly kind: 'chart'
  readonly platform: string
  readonly boardId: string
  readonly extensionId?: string
  readonly date?: string
  readonly name?: string
}

export interface SearchQueueOrigin {
  readonly kind: 'search'
  readonly query: string
  readonly platform?: string
  readonly extensionId?: string
  readonly artist?: string
  readonly page?: number
}

export interface RoamQueueOrigin {
  readonly kind: 'roam'
  readonly sessionId: string
  readonly mode: Koda.IPCPlayer.RoamMode
}

export interface DownloadQueueOrigin {
  readonly kind: 'download'
  readonly scope: 'singles' | 'collection'
  readonly collectionId: string | null
}

export interface ManualQueueOrigin {
  readonly kind: 'manual'
}

export type QueueOrigin =
  | LibraryQueueOrigin
  | OnlinePlaylistQueueOrigin
  | ChartQueueOrigin
  | SearchQueueOrigin
  | RoamQueueOrigin
  | DownloadQueueOrigin
  | ManualQueueOrigin

export const ROAM_LIST_ID_PREFIX = 'roam:'
export const DOWNLOAD_SINGLES_LIST_ID = 'download:singles'
export const DOWNLOAD_COLLECTION_LIST_ID_PREFIX = 'download:col:'

export interface EncodedSearchOriginPayload {
  readonly extId: string
  readonly source: string
  readonly text: string
  readonly artist?: string
  readonly page?: number
}

export const encodeSearchOriginListId = (payload: EncodedSearchOriginPayload): string => {
  return JSON.stringify({
    extId: payload.extId,
    source: payload.source,
    text: payload.text,
    ...(payload.artist ? { artist: payload.artist } : {}),
    ...(payload.page != null ? { page: payload.page } : {}),
  })
}

export const decodeSearchOriginListId = (listId: string | null | undefined): EncodedSearchOriginPayload | null => {
  if (!listId) return null
  try {
    const parsed = JSON.parse(listId) as Record<string, unknown>
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof parsed.text !== 'string' ||
      typeof parsed.source !== 'string'
    ) {
      return null
    }
    const extId = typeof parsed.extId === 'string' ? parsed.extId : ''
    const artist = typeof parsed.artist === 'string' && parsed.artist.length > 0 ? parsed.artist : undefined
    const page = typeof parsed.page === 'number' && Number.isFinite(parsed.page) ? parsed.page : undefined
    return {
      extId,
      source: parsed.source,
      text: parsed.text,
      ...(artist !== undefined ? { artist } : {}),
      ...(page !== undefined ? { page } : {}),
    }
  } catch {
    return null
  }
}

export const isLibraryOrigin = (origin: QueueOrigin | null | undefined): origin is LibraryQueueOrigin =>
  origin?.kind === 'library'

export const isLinkedLibraryOrigin = (origin: QueueOrigin | null | undefined): boolean =>
  origin?.kind === 'library' && origin.linked

export const isRoamOrigin = (origin: QueueOrigin | null | undefined): origin is RoamQueueOrigin =>
  origin?.kind === 'roam'

export const isDownloadOrigin = (origin: QueueOrigin | null | undefined): origin is DownloadQueueOrigin =>
  origin?.kind === 'download'

export const isSameQueueOrigin = (a: QueueOrigin | null | undefined, b: QueueOrigin | null | undefined): boolean => {
  if (!a || !b || a.kind !== b.kind) return false
  switch (a.kind) {
    case 'library':
      return a.playlistId === (b as LibraryQueueOrigin).playlistId
    case 'online_playlist': {
      const other = b as OnlinePlaylistQueueOrigin
      const platformMatches = !a.platform || !other.platform || a.platform === other.platform
      return a.listId === other.listId && platformMatches
    }
    case 'chart': {
      const other = b as ChartQueueOrigin
      const platformMatches = !a.platform || !other.platform || a.platform === other.platform
      return a.boardId === other.boardId && platformMatches && (a.date ?? '') === (other.date ?? '')
    }
    case 'search': {
      const other = b as SearchQueueOrigin
      return (
        a.query === other.query &&
        (a.platform ?? '') === (other.platform ?? '') &&
        (a.extensionId ?? '') === (other.extensionId ?? '') &&
        (a.artist ?? '') === (other.artist ?? '') &&
        (a.page ?? 1) === (other.page ?? 1)
      )
    }
    case 'roam': {
      const other = b as RoamQueueOrigin
      return a.sessionId === other.sessionId && a.mode === other.mode
    }
    case 'download': {
      const other = b as DownloadQueueOrigin
      return a.scope === other.scope && (a.collectionId ?? null) === (other.collectionId ?? null)
    }
    case 'manual':
      return true
  }
}

export const toLegacyListIdAndSource = (
  origin: QueueOrigin
): { readonly listId: string | null; readonly source: Koda.Player.SourceType } => {
  switch (origin.kind) {
    case 'library':
      return { listId: origin.playlistId, source: 'local' }
    case 'online_playlist':
      return { listId: origin.listId, source: 'songlist' }
    case 'chart':
      return { listId: origin.boardId, source: 'topSongs' }
    case 'search':
      return {
        listId: encodeSearchOriginListId({
          extId: origin.extensionId ?? '',
          source: origin.platform ?? 'all',
          text: origin.query,
          artist: origin.artist,
          page: origin.page,
        }),
        source: 'search',
      }
    case 'roam':
      return { listId: `${ROAM_LIST_ID_PREFIX}${origin.mode}:${origin.sessionId}`, source: 'local' }
    case 'download':
      return {
        listId:
          origin.scope === 'collection' && origin.collectionId
            ? `${DOWNLOAD_COLLECTION_LIST_ID_PREFIX}${origin.collectionId}`
            : DOWNLOAD_SINGLES_LIST_ID,
        source: 'local',
      }
    case 'manual':
      return { listId: null, source: 'local' }
  }
}

export const inferQueueOriginFromLegacy = (
  listId: string | null | undefined,
  source: Koda.Player.SourceType | null | undefined,
  options: {
    readonly isLinkedList?: boolean
    readonly platform?: string
    readonly extensionId?: string
    readonly date?: string
  } = {}
): QueueOrigin => {
  if (!listId) {
    return { kind: 'manual' }
  }

  // Virtual queues must NEVER be misclassified as local library playlists.
  if (listId.startsWith(ROAM_LIST_ID_PREFIX)) {
    const rest = listId.slice(ROAM_LIST_ID_PREFIX.length)
    const colonIdx = rest.indexOf(':')
    const rawMode = colonIdx >= 0 ? rest.slice(0, colonIdx) : 'default'
    const sessionId = colonIdx >= 0 ? rest.slice(colonIdx + 1) : rest
    const mode: Koda.IPCPlayer.RoamMode =
      rawMode === 'familiar' || rawMode === 'explore' || rawMode === 'seed' ? rawMode : 'default'
    return { kind: 'roam', sessionId, mode }
  }

  if (listId === DOWNLOAD_SINGLES_LIST_ID) {
    return { kind: 'download', scope: 'singles', collectionId: null }
  }

  if (listId.startsWith(DOWNLOAD_COLLECTION_LIST_ID_PREFIX)) {
    return {
      kind: 'download',
      scope: 'collection',
      collectionId: listId.slice(DOWNLOAD_COLLECTION_LIST_ID_PREFIX.length) || null,
    }
  }

  switch (source) {
    case 'songlist':
      return {
        kind: 'online_playlist',
        platform: options.platform ?? '',
        listId,
        ...(options.extensionId ? { extensionId: options.extensionId } : {}),
      }
    case 'topSongs':
      return {
        kind: 'chart',
        platform: options.platform ?? '',
        boardId: listId,
        ...(options.extensionId ? { extensionId: options.extensionId } : {}),
        ...(options.date ? { date: options.date } : {}),
      }
    case 'search': {
      const decoded = decodeSearchOriginListId(listId)
      if (decoded) {
        return {
          kind: 'search',
          query: decoded.text,
          platform: decoded.source,
          ...(decoded.extId ? { extensionId: decoded.extId } : {}),
          ...(decoded.artist ? { artist: decoded.artist } : {}),
          ...(decoded.page != null ? { page: decoded.page } : {}),
        }
      }
      return {
        kind: 'search',
        query: listId,
        platform: options.platform,
        ...(options.extensionId ? { extensionId: options.extensionId } : {}),
      }
    }
    case 'album':
      return {
        kind: 'online_playlist',
        platform: options.platform ?? '',
        listId,
        ...(options.extensionId ? { extensionId: options.extensionId } : {}),
      }
    case 'local':
    default:
      return {
        kind: 'library',
        playlistId: listId,
        linked: Boolean(options.isLinkedList),
      }
  }
}

export interface ScrollRouteTarget {
  readonly base: string
  readonly path: string
  readonly listId: string
  readonly musicId: string
  readonly exactPathMatch?: boolean
}

export const buildScrollRouteForOrigin = (
  origin: QueueOrigin,
  musicInfo: Pick<Koda.Music.MusicInfo, 'id' | 'meta'>,
  helpers: {
    readonly buildQueryParams: (params: Record<string, string>) => string
    readonly urlParamKeys: {
      readonly type: string
      readonly source: string
      readonly queryType: string
      readonly query: string
      readonly page: string
    }
    readonly musicSearchType: string
    readonly formatSourceId: (info: { extensionId: string; id: string; name: string }) => string
  }
): ScrollRouteTarget | null => {
  switch (origin.kind) {
    case 'library':
      return {
        base: '/library',
        path: `/library?id=${encodeURIComponent(origin.playlistId)}&mid=${encodeURIComponent(musicInfo.id)}`,
        listId: origin.playlistId,
        musicId: musicInfo.id,
      }
    case 'online_playlist': {
      const platform = origin.platform || musicInfo.meta.source
      return {
        base: '/online',
        path: `/online/songlist?${helpers.urlParamKeys.source}=${encodeURIComponent(platform)}&id=${encodeURIComponent(origin.listId)}&mid=${encodeURIComponent(musicInfo.id)}`,
        listId: origin.listId,
        musicId: musicInfo.id,
      }
    }
    case 'chart': {
      const platform = origin.platform || musicInfo.meta.source
      return {
        base: '/online',
        path: `/online/topSongs?${helpers.urlParamKeys.source}=${encodeURIComponent(platform)}&id=${encodeURIComponent(origin.boardId)}&mid=${encodeURIComponent(musicInfo.id)}`,
        listId: origin.boardId,
        musicId: musicInfo.id,
      }
    }
    case 'search': {
      if (!origin.query.trim()) return null
      const params: Record<string, string> = {}
      params[helpers.urlParamKeys.type] = 'search'
      const platform = origin.platform || musicInfo.meta.source
      if (origin.extensionId && platform && platform !== 'all') {
        params[helpers.urlParamKeys.source] = helpers.formatSourceId({
          extensionId: origin.extensionId,
          id: platform,
          name: '',
        })
      } else if (platform && platform !== 'all') {
        params[helpers.urlParamKeys.source] = platform
      }
      params[helpers.urlParamKeys.queryType] = helpers.musicSearchType
      params[helpers.urlParamKeys.query] = origin.query
      if (origin.page != null && origin.page > 0) {
        params[helpers.urlParamKeys.page] = String(origin.page)
      }
      params.mid = musicInfo.id
      const encodedListId = encodeSearchOriginListId({
        extId: origin.extensionId ?? '',
        source: platform || 'all',
        text: origin.query,
        artist: origin.artist,
        page: origin.page,
      })
      return {
        base: '/online',
        path: `/online?${helpers.buildQueryParams(params)}`,
        listId: encodedListId,
        musicId: musicInfo.id,
        exactPathMatch: true,
      }
    }
    case 'roam':
      return {
        base: '/discover',
        path: '/discover',
        listId: `${ROAM_LIST_ID_PREFIX}${origin.mode}:${origin.sessionId}`,
        musicId: musicInfo.id,
      }
    case 'download': {
      const path =
        origin.scope === 'collection' && origin.collectionId
          ? `/downloads?tab=collections&collectionId=${encodeURIComponent(origin.collectionId)}`
          : '/downloads?tab=singles'
      return {
        base: '/downloads',
        path,
        listId:
          origin.scope === 'collection' && origin.collectionId
            ? `${DOWNLOAD_COLLECTION_LIST_ID_PREFIX}${origin.collectionId}`
            : DOWNLOAD_SINGLES_LIST_ID,
        musicId: musicInfo.id,
      }
    }
    case 'manual':
      return null
  }
}
