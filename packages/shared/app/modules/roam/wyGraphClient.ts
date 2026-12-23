import crypto from 'node:crypto'

import { CATALOG_EXTENSION_ID, getBuiltInCatalog } from '../catalog'
import { RoamGraphCache } from './graphCache'
import { formatDurationMs, normalizeTitle, primaryArtist, trackFingerprint } from './normalize'

const WEAPI_PRESET_KEY = Buffer.from('0CoJUm6Qyw8W8jud')
const WEAPI_IV = Buffer.from('0102030405060708')
const WEAPI_PUBLIC_KEY =
  '-----BEGIN PUBLIC KEY-----\n' +
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB\n' +
  '-----END PUBLIC KEY-----'
const BASE62 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

const DEFAULT_TIMEOUT_MS = 6500

const aesCbcEncrypt = (input: Buffer, key: Buffer, iv: Buffer): Buffer => {
  const cipher = crypto.createCipheriv('aes-128-cbc', key, iv)
  return Buffer.concat([cipher.update(input), cipher.final()])
}

export const encryptWeapiPayload = (payload: Record<string, unknown>): string => {
  const text = JSON.stringify(payload)
  const secretKey = Buffer.alloc(16)
  const rand = crypto.randomBytes(16)
  for (let i = 0; i < 16; i++) {
    secretKey[i] = BASE62.charCodeAt(rand[i] % 62)
  }
  const firstPass = aesCbcEncrypt(Buffer.from(text, 'utf8'), WEAPI_PRESET_KEY, WEAPI_IV).toString('base64')
  const params = aesCbcEncrypt(Buffer.from(firstPass, 'utf8'), secretKey, WEAPI_IV).toString('base64')
  const reversed = Buffer.from(secretKey).reverse()
  const padded = Buffer.concat([Buffer.alloc(128 - reversed.length), reversed])
  const encSecKey = crypto
    .publicEncrypt({ key: WEAPI_PUBLIC_KEY, padding: crypto.constants.RSA_NO_PADDING }, padded)
    .toString('hex')
  return new URLSearchParams({ params, encSecKey }).toString()
}

const formatSize = (size: number | null | undefined): string | null => {
  if (!size || !Number.isFinite(size) || size <= 0) return null
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)}MB`
  return `${Math.round(size / 1024)}KB`
}

const formatPicUrl = (url: string | null | undefined): string | null => {
  if (!url) return null
  const httpsUrl = url.replace(/^http:\/\//i, 'https://')
  if (httpsUrl.includes('param=')) return httpsUrl
  return `${httpsUrl}${httpsUrl.includes('?') ? '&' : '?'}param=500y500`
}

export const normalizeWySong = (
  item: Record<string, any>,
  privilege?: Record<string, any>
): AnyListen.Music.MusicInfoOnline | null => {
  if (!item || item.id == null || !item.name) return null
  const idStr = String(item.id)
  const artistsRaw: Array<{ id?: number | string; name?: string }> = item.ar ?? item.artists ?? []
  const singer = artistsRaw
    .map((a) => a?.name?.trim())
    .filter(Boolean)
    .join('、')
  const album = item.al ?? item.album ?? {}
  const qualitys: AnyListen.Music.MusicQualityType = {}

  const maxbr = privilege?.maxbr ?? 320000
  if (privilege?.maxBrLevel === 'hires') {
    qualitys.flac24bit = { sizeStr: formatSize(item.hr?.size) }
  }
  if (maxbr >= 999000) {
    qualitys.flac = { sizeStr: formatSize(item.sq?.size) }
  }
  if (maxbr >= 320000) {
    qualitys['320k'] = { sizeStr: formatSize(item.h?.size ?? item.hMusic?.size) }
  }
  qualitys['128k'] = { sizeStr: formatSize(item.l?.size ?? item.lMusic?.size) }

  return {
    id: `wy_${idStr}`,
    name: String(item.name),
    singer: singer || '未知歌手',
    interval: formatDurationMs(item.dt ?? item.duration),
    isLocal: false,
    meta: {
      source: 'wy',
      musicId: idStr,
      albumName: String(album.name ?? ''),
      albumId: album.id != null ? String(album.id) : undefined,
      wyArtistId: artistsRaw[0]?.id != null ? String(artistsRaw[0].id) : undefined,
      picUrl: formatPicUrl(album.picUrl ?? album.blurPicUrl),
      qualitys,
      createTime: 0,
      posTime: 0,
      updateTime: 0,
    },
  }
}

export interface WyGraphFetcher {
  postWeapi: (path: string, payload: Record<string, unknown>) => Promise<Record<string, any> | null>
  searchWySong: (keyword: string) => Promise<AnyListen.Music.MusicInfoOnline[]>
  fetchTagPlaylists: (tag: string, source?: string) => Promise<Array<{ id: string; name: string; source: string }>>
  fetchPlaylistTracks: (playlistId: string, source?: string) => Promise<AnyListen.Music.MusicInfoOnline[]>
}

const createDefaultFetcher = (): WyGraphFetcher => ({
  async postWeapi(path, payload) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS)
    try {
      const res = await fetch(`https://music.163.com${path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Referer: 'https://music.163.com/',
        },
        body: encryptWeapiPayload(payload),
        signal: controller.signal,
      })
      if (!res.ok) return null
      const json = (await res.json()) as Record<string, any>
      if (json?.code !== 200) return null
      return json
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  },
  async searchWySong(keyword) {
    try {
      const catalog = getBuiltInCatalog()
      const res = await catalog.resourceAction('musicSearch', {
        extensionId: CATALOG_EXTENSION_ID,
        source: 'wy',
        str: keyword,
        page: 1,
        limit: 8,
      })
      return (res?.list ?? []) as AnyListen.Music.MusicInfoOnline[]
    } catch {
      return []
    }
  },
  async fetchTagPlaylists(tag, source = 'wy') {
    try {
      const catalog = getBuiltInCatalog()
      const res = await catalog.resourceAction('songlist', {
        extensionId: CATALOG_EXTENSION_ID,
        source,
        sort: 'hot',
        tag,
        page: 1,
        limit: 12,
      })
      return (res?.list ?? []).map((item: any) => ({
        id: String(item.id),
        name: String(item.name ?? ''),
        source,
      }))
    } catch {
      return []
    }
  },
  async fetchPlaylistTracks(playlistId, source = 'wy') {
    try {
      const catalog = getBuiltInCatalog()
      const res = await catalog.resourceAction('songlistDetail', {
        extensionId: CATALOG_EXTENSION_ID,
        source,
        id: playlistId,
        page: 1,
      })
      return (res?.list ?? []) as AnyListen.Music.MusicInfoOnline[]
    } catch {
      return []
    }
  },
})

export class WyGraphClient {
  private readonly cache: RoamGraphCache
  private readonly fetcher: WyGraphFetcher

  constructor(cache: RoamGraphCache, fetcher?: WyGraphFetcher) {
    this.cache = cache
    this.fetcher = fetcher ?? createDefaultFetcher()
  }

  /**
   * Resolve any track (from wy, tx, kg, kw, mg, or local) to its NetEase songId + optional artistId.
   */
  async resolveWySong(
    track: Pick<AnyListen.Music.MusicInfo, 'name' | 'singer' | 'isLocal' | 'meta'>
  ): Promise<{ wySongId: string; wyArtistId?: string } | null> {
    if (!track.isLocal && track.meta.source === 'wy' && track.meta.musicId) {
      const wyArtistId = typeof track.meta.wyArtistId === 'string' ? track.meta.wyArtistId : undefined
      return { wySongId: String(track.meta.musicId), wyArtistId }
    }

    const fp = trackFingerprint(track.name, track.singer)
    const cached = this.cache.getWyMapping(fp)
    if (cached) return { wySongId: cached.wySongId, wyArtistId: cached.wyArtistId }

    const keyword = `${track.name} ${track.singer}`.trim()
    if (!keyword) return null
    const list = await this.fetcher.searchWySong(keyword)
    if (!list.length) return null

    const targetTitle = normalizeTitle(track.name)
    const targetArtist = primaryArtist(track.singer)
    const exact =
      list.find((item) => normalizeTitle(item.name) === targetTitle && primaryArtist(item.singer) === targetArtist) ??
      list.find((item) => normalizeTitle(item.name) === targetTitle) ??
      list[0]

    const wySongId = exact?.meta?.musicId ? String(exact.meta.musicId) : ''
    if (!wySongId) return null
    const wyArtistId = typeof exact.meta?.wyArtistId === 'string' ? exact.meta.wyArtistId : undefined
    this.cache.setWyMapping(fp, { wySongId, wyArtistId })
    return { wySongId, wyArtistId }
  }

  async getSimiPlaylists(wySongId: string): Promise<Array<{ id: string; name: string; trackCount: number }>> {
    const cached = this.cache.getSimiPlaylists(wySongId)
    if (cached) return cached.playlists

    const body = await this.fetcher.postWeapi('/weapi/discovery/simiPlaylist', {
      songid: Number(wySongId) || wySongId,
      limit: 5,
      offset: 0,
    })
    const playlists = Array.isArray(body?.playlists)
      ? body.playlists
          .filter((p: any) => p && p.id != null)
          .map((p: any) => ({
            id: String(p.id),
            name: String(p.name ?? ''),
            trackCount: Number(p.trackCount ?? 0),
          }))
      : []

    if (playlists.length) {
      this.cache.setSimiPlaylists(wySongId, playlists)
    }
    return playlists
  }

  async getPlaylistTrackIds(
    playlistId: string
  ): Promise<{ id: string; name: string; trackIds: string[]; tags: string[] } | null> {
    const cached = this.cache.getPlaylistIds(playlistId)
    if (cached) {
      return { id: playlistId, name: cached.name, trackIds: cached.trackIds, tags: cached.tags }
    }

    const body = await this.fetcher.postWeapi('/weapi/v3/playlist/detail', {
      id: Number(playlistId) || playlistId,
      n: 1000,
      s: 0,
    })
    const pl = body?.playlist
    if (!pl) return null
    const rawIds: Array<{ id?: number | string }> = Array.isArray(pl.trackIds)
      ? pl.trackIds
      : Array.isArray(pl.tracks)
        ? pl.tracks
        : []
    const trackIds = rawIds
      .map((t) => (t?.id != null ? String(t.id) : ''))
      .filter(Boolean)
      .slice(0, 400)
    const tags = Array.isArray(pl.tags) ? pl.tags.map((t: unknown) => String(t)).filter(Boolean) : []
    const name = String(pl.name ?? '')
    if (trackIds.length) {
      this.cache.setPlaylistIds(playlistId, { trackIds, tags, name })
    }
    return { id: playlistId, name, trackIds, tags }
  }

  async getSongsDetailBatch(wySongIds: string[]): Promise<AnyListen.Music.MusicInfoOnline[]> {
    const numericIds = [...new Set(wySongIds.map((id) => Number(id)).filter((n) => Number.isFinite(n) && n > 0))].slice(
      0,
      40
    )
    if (!numericIds.length) return []

    const body = await this.fetcher.postWeapi('/weapi/v3/song/detail', {
      c: `[${numericIds.map((id) => `{"id":${id}}`).join(',')}]`,
      ids: `[${numericIds.join(',')}]`,
    })
    const songs: any[] = Array.isArray(body?.songs) ? body.songs : []
    const privileges: any[] = Array.isArray(body?.privileges) ? body.privileges : []
    const privMap = new Map<string, any>()
    for (const p of privileges) {
      if (p?.id != null) privMap.set(String(p.id), p)
    }

    const result: AnyListen.Music.MusicInfoOnline[] = []
    for (const song of songs) {
      const normalized = normalizeWySong(song, privMap.get(String(song?.id)))
      if (normalized) result.push(normalized)
    }
    return result
  }

  async getSimiSongs(wySongId: string): Promise<AnyListen.Music.MusicInfoOnline[]> {
    const cached = this.cache.getSimiSongs(wySongId)
    if (cached) return cached.tracks

    const body = await this.fetcher.postWeapi('/weapi/v1/discovery/simiSong', {
      songid: Number(wySongId) || wySongId,
      limit: 10,
      offset: 0,
    })
    const raw: any[] = Array.isArray(body?.songs) ? body.songs : []
    const tracks = raw.map((item) => normalizeWySong(item)).filter((t): t is AnyListen.Music.MusicInfoOnline => Boolean(t))
    if (tracks.length) {
      this.cache.setSimiSongs(wySongId, tracks)
    }
    return tracks
  }

  async getArtistTopSongs(wyArtistId: string): Promise<AnyListen.Music.MusicInfoOnline[]> {
    const cached = this.cache.getArtistTop(wyArtistId)
    if (cached) return cached.tracks

    const body = await this.fetcher.postWeapi(`/weapi/v1/artist/${encodeURIComponent(wyArtistId)}`, {})
    const raw: any[] = Array.isArray(body?.hotSongs) ? body.hotSongs : []
    const tracks = raw
      .map((item) => normalizeWySong(item, item?.privilege))
      .filter((t): t is AnyListen.Music.MusicInfoOnline => Boolean(t))
    if (tracks.length) {
      this.cache.setArtistTop(wyArtistId, tracks)
    }
    return tracks
  }

  async getTagDiscoveryTracks(tag: string): Promise<{ tracks: AnyListen.Music.MusicInfoOnline[]; playlistId?: string }> {
    const sources = ['wy', 'tx', 'kg']
    for (const source of sources) {
      const playlists = await this.fetcher.fetchTagPlaylists(tag, source)
      if (!playlists.length) continue
      const picked = playlists[Math.floor(Math.random() * Math.min(playlists.length, 6))]
      if (!picked) continue
      const tracks = await this.fetcher.fetchPlaylistTracks(picked.id, source)
      if (tracks.length) {
        return { tracks: tracks.slice(0, 40), playlistId: `${source}:${picked.id}` }
      }
    }
    return { tracks: [] }
  }
}
