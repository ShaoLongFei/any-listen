import fs from 'node:fs/promises'

import { buildTrackIdFromMusicInfo } from '@koda/common/trackId'
import { writeJsonAtomic } from '@koda/nodejs/atomicJson'

import { parsePersistedTrackCacheBundles } from '../../utils/boundarySchemas'
import type { SharedCacheEntry, SharedCacheEntrySummary } from '../proxyServer/cache'
import type { TrackCacheMetaRow, TrackHotCommentsRow } from '../worker/dbService/modules/cache_stores'

export const TRACK_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000

export interface TrackCacheBundle {
  trackKey: string
  musicId: string
  name: string
  singer: string
  source: string
  quality: string
  audioKeys: string[]
  playUrlKeys: string[]
  coverUrl?: string
  hasLyric: boolean
  hotComments?: Koda.IPCResource.MusicCommentResult
  hotCommentsAggregated?: boolean
  createdAt: number
  lastAccess: number
}

export interface TrackCacheDbBackend {
  loadAllMeta: () => Promise<TrackCacheMetaRow[]> | TrackCacheMetaRow[]
  loadAllComments: () => Promise<TrackHotCommentsRow[]> | TrackHotCommentsRow[]
  upsertMeta: (row: TrackCacheMetaRow) => Promise<void> | void
  touchMeta: (trackKey: string, lastAccessAt: number) => Promise<void> | void
  upsertComments: (row: TrackHotCommentsRow) => Promise<void> | void
  deleteTracks: (trackKeys: string[]) => Promise<void> | void
  pruneExpired: (cutoff: number) => Promise<string[]> | string[]
  clear: () => Promise<void> | void
}

export interface TrackCacheDbHooks {
  removeRawLyrics?: (musicIds: string[]) => Promise<void> | void
  removeMusicUrls?: (ids: string[]) => Promise<void> | void
  clearRawLyrics?: () => Promise<void> | void
  clearMusicUrls?: () => Promise<void> | void
  getDbCounts?: () => Promise<{ lyricCount: number; urlCount: number }>
  deleteAudioEntry?: (audioKey: string) => Promise<boolean>
  pruneExpiredAudio?: (ttlMs: number, now?: number) => Promise<SharedCacheEntry[]>
  listAudioEntries?: () => SharedCacheEntrySummary[]
}

export const buildTrackBundleKey = (musicInfo: Koda.Music.MusicInfo): string => {
  try {
    return buildTrackIdFromMusicInfo(musicInfo)
  } catch {
    return `${musicInfo.meta.source}:${musicInfo.meta.musicId || musicInfo.id}`
  }
}

export class UnifiedTrackCacheStore {
  private readonly bundles = new Map<string, TrackCacheBundle>()
  private readonly audioKeyToTrackKey = new Map<string, string>()
  private readonly musicIdToTrackKey = new Map<string, string>()
  private readonly pendingTouchMeta = new Map<string, number>()
  private indexPath: string | null = null
  private dbBackend: TrackCacheDbBackend | null = null
  private hooks: TrackCacheDbHooks = {}
  private persistTimer: ReturnType<typeof setTimeout> | null = null
  private touchTimer: ReturnType<typeof setTimeout> | null = null
  private pruneTimer: ReturnType<typeof setInterval> | null = null
  private ttlMs: number

  constructor(ttlMs = TRACK_CACHE_TTL_MS) {
    this.ttlMs = ttlMs
  }

  configure(options: {
    indexPath?: string
    dbBackend?: TrackCacheDbBackend
    hooks?: TrackCacheDbHooks
    ttlMs?: number
  }) {
    if (options.indexPath !== undefined) this.indexPath = options.indexPath
    if (options.dbBackend !== undefined) this.dbBackend = options.dbBackend
    if (options.hooks) this.hooks = { ...this.hooks, ...options.hooks }
    if (options.ttlMs !== undefined) this.ttlMs = options.ttlMs
  }

  async init(): Promise<void> {
    if (this.dbBackend) {
      try {
        const [metaRows, commentRows] = await Promise.all([
          Promise.resolve(this.dbBackend.loadAllMeta()),
          Promise.resolve(this.dbBackend.loadAllComments()),
        ])
        this.bundles.clear()
        this.audioKeyToTrackKey.clear()
        this.musicIdToTrackKey.clear()

        const commentsByKey = new Map<string, TrackHotCommentsRow>()
        for (const row of commentRows) commentsByKey.set(row.track_key, row)

        for (const meta of metaRows) {
          const commentRow = commentsByKey.get(meta.track_key)
          let hotComments: Koda.IPCResource.MusicCommentResult | undefined
          if (commentRow) {
            try {
              const parsed = JSON.parse(commentRow.comments_json) as Koda.IPCResource.MusicCommentResult
              if (parsed && Array.isArray(parsed.list)) {
                hotComments = parsed
              }
            } catch {
              // Ignore malformed cached comments
            }
          }
          const bundle: TrackCacheBundle = {
            trackKey: meta.track_key,
            musicId: meta.track_key,
            name: meta.name,
            singer: meta.singer,
            source: meta.platform,
            quality: '',
            audioKeys: [],
            playUrlKeys: [],
            coverUrl: meta.cover_url ?? undefined,
            hasLyric: meta.has_lyric === 1,
            hotComments,
            hotCommentsAggregated: commentRow ? commentRow.is_aggregated === 1 : undefined,
            createdAt: meta.created_at,
            lastAccess: Math.max(meta.last_access_at, commentRow?.last_access_at ?? 0),
          }
          this.bundles.set(bundle.trackKey, bundle)
          this.musicIdToTrackKey.set(bundle.musicId, bundle.trackKey)
        }
      } catch {
        // Fresh store; cache.db tables empty or unavailable.
      }
    } else if (this.indexPath) {
      try {
        const raw: unknown = JSON.parse(await fs.readFile(this.indexPath, 'utf8'))
        const parsed = parsePersistedTrackCacheBundles(raw)
        if (parsed.ok) {
          this.bundles.clear()
          this.audioKeyToTrackKey.clear()
          this.musicIdToTrackKey.clear()
          for (const [key, bundle] of Object.entries(parsed.value.entries)) {
            this.bundles.set(key, bundle)
            if (bundle.musicId) this.musicIdToTrackKey.set(bundle.musicId, bundle.trackKey)
            for (const ak of bundle.audioKeys) this.audioKeyToTrackKey.set(ak, bundle.trackKey)
          }
        }
      } catch {
        // Fresh store; index file does not exist yet.
      }
    }

    await this.pruneExpired()
    if (!this.pruneTimer) {
      this.pruneTimer = setInterval(() => {
        void this.pruneExpired()
      }, 24 * 60 * 60 * 1000)
      this.pruneTimer.unref?.()
    }
  }

  stopTimers(): void {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    if (this.touchTimer) {
      clearTimeout(this.touchTimer)
      this.touchTimer = null
    }
    if (this.pruneTimer) {
      clearInterval(this.pruneTimer)
      this.pruneTimer = null
    }
  }

  private persistMetaRow(bundle: TrackCacheBundle): void {
    if (!this.dbBackend) {
      this.schedulePersist()
      return
    }
    void Promise.resolve(
      this.dbBackend.upsertMeta({
        track_key: bundle.trackKey,
        platform: bundle.source,
        name: bundle.name,
        singer: bundle.singer,
        cover_url: bundle.coverUrl ?? null,
        has_lyric: bundle.hasLyric ? 1 : 0,
        created_at: bundle.createdAt,
        last_access_at: bundle.lastAccess,
      })
    ).catch(() => {})
  }

  private persistCommentsRow(bundle: TrackCacheBundle, now: number): void {
    if (!bundle.hotComments) return
    if (!this.dbBackend) {
      this.schedulePersist()
      return
    }
    void Promise.resolve(
      this.dbBackend.upsertComments({
        track_key: bundle.trackKey,
        comments_json: JSON.stringify(bundle.hotComments),
        total_count: bundle.hotComments.total ?? bundle.hotComments.list.length,
        is_aggregated: bundle.hotCommentsAggregated ? 1 : 0,
        updated_at: now,
        last_access_at: now,
      })
    ).catch(() => {})
  }

  /**
   * Lightweight debounced touch on `track_cache_meta` ONLY — never touches `track_hot_comments`
   * and NEVER triggers a full JSON rewrite on reads.
   */
  private scheduleTouchMeta(trackKey: string, now: number): void {
    if (!this.dbBackend) return
    this.pendingTouchMeta.set(trackKey, now)
    if (this.touchTimer) return
    this.touchTimer = setTimeout(() => {
      this.touchTimer = null
      const batch = [...this.pendingTouchMeta.entries()]
      this.pendingTouchMeta.clear()
      for (const [k, ts] of batch) {
        void Promise.resolve(this.dbBackend?.touchMeta(k, ts)).catch(() => {})
      }
    }, 500)
    this.touchTimer.unref?.()
  }

  private schedulePersist(): void {
    if (this.dbBackend || !this.indexPath || this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      void this.persistNow()
    }, 300)
    this.persistTimer.unref?.()
  }

  async persistNow(): Promise<void> {
    if (this.dbBackend || !this.indexPath) return
    try {
      const payload = Object.fromEntries(this.bundles.entries())
      await writeJsonAtomic(this.indexPath, payload)
    } catch {
      // Best-effort persistence.
    }
  }

  private ensureBundle(musicInfo: Koda.Music.MusicInfo, now = Date.now()): TrackCacheBundle {
    const trackKey = buildTrackBundleKey(musicInfo)
    let bundle = this.bundles.get(trackKey)
    if (!bundle) {
      bundle = {
        trackKey,
        musicId: musicInfo.id,
        name: musicInfo.name || '',
        singer: musicInfo.singer || '',
        source: musicInfo.meta.source,
        quality: '',
        audioKeys: [],
        playUrlKeys: [],
        coverUrl: musicInfo.meta.picUrl ? musicInfo.meta.picUrl : undefined,
        hasLyric: false,
        createdAt: now,
        lastAccess: now,
      }
      this.bundles.set(trackKey, bundle)
    } else {
      bundle.lastAccess = now
      if (!bundle.name && musicInfo.name) bundle.name = musicInfo.name
      if (!bundle.singer && musicInfo.singer) bundle.singer = musicInfo.singer
      if (!bundle.musicId && musicInfo.id) bundle.musicId = musicInfo.id
      if (!bundle.coverUrl && musicInfo.meta.picUrl) {
        bundle.coverUrl = musicInfo.meta.picUrl
      }
    }
    if (bundle.musicId) this.musicIdToTrackKey.set(bundle.musicId, trackKey)
    return bundle
  }

  recordAudio(musicInfo: Koda.Music.MusicInfo, audioKey: string, quality?: string, now = Date.now()): TrackCacheBundle {
    const bundle = this.ensureBundle(musicInfo, now)
    if (audioKey && !bundle.audioKeys.includes(audioKey)) bundle.audioKeys.push(audioKey)
    if (quality) bundle.quality = quality
    if (audioKey) this.audioKeyToTrackKey.set(audioKey, bundle.trackKey)
    this.persistMetaRow(bundle)
    return bundle
  }

  recordPlayUrl(musicInfo: Koda.Music.MusicInfo, playUrlKey: string, quality?: string, now = Date.now()): TrackCacheBundle {
    const bundle = this.ensureBundle(musicInfo, now)
    if (playUrlKey && !bundle.playUrlKeys.includes(playUrlKey)) bundle.playUrlKeys.push(playUrlKey)
    if (quality && !bundle.quality) bundle.quality = quality
    this.persistMetaRow(bundle)
    return bundle
  }

  recordCover(musicInfo: Koda.Music.MusicInfo, coverUrl: string, now = Date.now()): TrackCacheBundle {
    const bundle = this.ensureBundle(musicInfo, now)
    if (coverUrl) bundle.coverUrl = coverUrl
    this.persistMetaRow(bundle)
    return bundle
  }

  recordLyric(musicInfo: Koda.Music.MusicInfo, now = Date.now()): TrackCacheBundle {
    const bundle = this.ensureBundle(musicInfo, now)
    bundle.hasLyric = true
    this.persistMetaRow(bundle)
    return bundle
  }

  recordHotComments(
    musicInfo: Koda.Music.MusicInfo,
    comments: Koda.IPCResource.MusicCommentResult,
    now = Date.now(),
    aggregated = false
  ): TrackCacheBundle {
    const bundle = this.ensureBundle(musicInfo, now)
    bundle.hotComments = {
      list: comments.list ?? [],
      total: comments.total ?? 0,
      limit: comments.limit ?? 50,
      page: comments.page ?? 1,
    }
    if (aggregated) bundle.hotCommentsAggregated = true
    this.persistMetaRow(bundle)
    this.persistCommentsRow(bundle, now)
    return bundle
  }

  getBundle(trackKey: string, now = Date.now()): TrackCacheBundle | null {
    const bundle = this.bundles.get(trackKey)
    if (!bundle) return null
    if (bundle.lastAccess < now - this.ttlMs) {
      void this.evictBundles([bundle], true)
      return null
    }
    bundle.lastAccess = now
    // Read path NEVER triggers full JSON persistence or rewrites hotComments!
    this.scheduleTouchMeta(trackKey, now)
    return bundle
  }

  getCoverUrl(musicInfo: Koda.Music.MusicInfo, now = Date.now()): string | null {
    const bundle = this.getBundle(buildTrackBundleKey(musicInfo), now)
    return bundle?.coverUrl || null
  }

  getHotComments(
    musicInfo: Koda.Music.MusicInfo,
    now = Date.now(),
    options?: { requireAggregated?: boolean; minLimit?: number }
  ): Koda.IPCResource.MusicCommentResult | null {
    const bundle = this.getBundle(buildTrackBundleKey(musicInfo), now)
    if (!bundle?.hotComments) return null
    if (options?.requireAggregated && !bundle.hotCommentsAggregated) return null
    if (options?.minLimit && (bundle.hotComments.limit ?? 0) < options.minLimit) return null
    return bundle.hotComments
  }

  hasCompleteAssets(musicInfo: Koda.Music.MusicInfo, now = Date.now()): {
    cover: boolean
    lyric: boolean
    comments: boolean
  } {
    const bundle = this.bundles.get(buildTrackBundleKey(musicInfo))
    if (!bundle || bundle.lastAccess < now - this.ttlMs) {
      return {
        cover: Boolean(musicInfo.meta.picUrl),
        lyric: false,
        comments: false,
      }
    }
    return {
      cover: Boolean(bundle.coverUrl || musicInfo.meta.picUrl),
      lyric: bundle.hasLyric,
      comments: Boolean(bundle.hotComments && bundle.hotCommentsAggregated && (bundle.hotComments.limit ?? 0) >= 50),
    }
  }

  private async evictBundles(targets: TrackCacheBundle[], deleteAudio: boolean): Promise<void> {
    if (!targets.length) return
    const lyricIds: string[] = []
    const playUrlKeys: string[] = []
    const evictedTrackKeys: string[] = []

    for (const bundle of targets) {
      if (deleteAudio && this.hooks.deleteAudioEntry) {
        let hasActiveAudio = false
        for (const audioKey of [...bundle.audioKeys]) {
          const deleted = await this.hooks.deleteAudioEntry(audioKey).catch(() => false)
          if (!deleted) {
            const entry = this.hooks.listAudioEntries?.().find((item) => item.key === audioKey)
            if (entry?.active) {
              hasActiveAudio = true
              continue
            }
          }
          this.audioKeyToTrackKey.delete(audioKey)
        }
        if (hasActiveAudio) continue
      } else {
        for (const audioKey of bundle.audioKeys) {
          this.audioKeyToTrackKey.delete(audioKey)
        }
      }
      this.bundles.delete(bundle.trackKey)
      evictedTrackKeys.push(bundle.trackKey)
      if (bundle.musicId) {
        this.musicIdToTrackKey.delete(bundle.musicId)
        lyricIds.push(bundle.musicId)
      }
      for (const urlKey of bundle.playUrlKeys) playUrlKeys.push(urlKey)
    }

    if (evictedTrackKeys.length && this.dbBackend) {
      await Promise.resolve(this.dbBackend.deleteTracks(evictedTrackKeys)).catch(() => {})
    }
    if (lyricIds.length && this.hooks.removeRawLyrics) {
      await Promise.resolve(this.hooks.removeRawLyrics(lyricIds)).catch(() => {})
    }
    if (playUrlKeys.length && this.hooks.removeMusicUrls) {
      await Promise.resolve(this.hooks.removeMusicUrls(playUrlKeys)).catch(() => {})
    }
    await this.persistNow()
  }

  async onAudioEvicted(entries: SharedCacheEntry[]): Promise<void> {
    const affectedBundles = new Map<string, TrackCacheBundle>()
    const orphanLyricIds: string[] = []

    for (const entry of entries) {
      const trackKey = entry.meta?.trackKey ?? this.audioKeyToTrackKey.get(entry.key)
      this.audioKeyToTrackKey.delete(entry.key)
      if (trackKey) {
        const bundle = this.bundles.get(trackKey)
        if (bundle) {
          bundle.audioKeys = bundle.audioKeys.filter((k) => k !== entry.key)
          if (bundle.audioKeys.length === 0) {
            affectedBundles.set(bundle.trackKey, bundle)
          }
          continue
        }
      }
      if (entry.meta?.musicId) {
        const byMusicId = this.musicIdToTrackKey.get(entry.meta.musicId)
        const bundle = byMusicId ? this.bundles.get(byMusicId) : undefined
        if (bundle) {
          affectedBundles.set(bundle.trackKey, bundle)
        } else {
          orphanLyricIds.push(entry.meta.musicId)
        }
      }
    }

    if (affectedBundles.size) {
      await this.evictBundles([...affectedBundles.values()], false)
    }
    if (orphanLyricIds.length && this.hooks.removeRawLyrics) {
      await Promise.resolve(this.hooks.removeRawLyrics(orphanLyricIds)).catch(() => {})
    }
  }

  async pruneExpired(now = Date.now()): Promise<number> {
    const cutoff = now - this.ttlMs
    if (this.hooks.pruneExpiredAudio) {
      await this.hooks.pruneExpiredAudio(this.ttlMs, now).catch(() => [])
    }
    if (this.dbBackend) {
      await Promise.resolve(this.dbBackend.pruneExpired(cutoff)).catch(() => [])
    }
    const expired = [...this.bundles.values()].filter((bundle) => bundle.lastAccess < cutoff)
    if (expired.length) {
      await this.evictBundles(expired, true)
    }
    return expired.length
  }

  async deleteByKey(key: string): Promise<boolean> {
    const directBundle = this.bundles.get(key)
    if (directBundle) {
      await this.evictBundles([directBundle], true)
      return !this.bundles.has(key)
    }
    const mappedTrackKey = this.audioKeyToTrackKey.get(key)
    if (mappedTrackKey) {
      const bundle = this.bundles.get(mappedTrackKey)
      if (bundle) {
        await this.evictBundles([bundle], true)
        return !this.bundles.has(mappedTrackKey)
      }
    }
    if (this.hooks.deleteAudioEntry) {
      return this.hooks.deleteAudioEntry(key)
    }
    return false
  }

  async clearAll(): Promise<void> {
    this.bundles.clear()
    this.audioKeyToTrackKey.clear()
    this.musicIdToTrackKey.clear()
    this.pendingTouchMeta.clear()
    if (this.dbBackend) {
      await Promise.resolve(this.dbBackend.clear()).catch(() => {})
    }
    await this.persistNow()
    if (this.hooks.clearRawLyrics) {
      await Promise.resolve(this.hooks.clearRawLyrics()).catch(() => {})
    }
    if (this.hooks.clearMusicUrls) {
      await Promise.resolve(this.hooks.clearMusicUrls()).catch(() => {})
    }
  }

  async buildUnifiedDetail(base: {
    totalSize: number
    quotaBytes: number
    audioSize: number
    audioCount: number
    legacySize: number
    legacyCount: number
    items: SharedCacheEntrySummary[]
  }): Promise<Koda.ResourceCacheDetail> {
    const dbCounts = (await this.hooks.getDbCounts?.().catch(() => null)) ?? { lyricCount: 0, urlCount: 0 }
    const mergedByKey = new Map<string, Koda.ResourceCacheItem>()

    for (const audio of base.items) {
      const trackKey = audio.trackKey ?? this.audioKeyToTrackKey.get(audio.key)
      const bundle = trackKey ? this.bundles.get(trackKey) : undefined
      const rowKey = bundle?.trackKey ?? audio.key
      const existing = mergedByKey.get(rowKey)
      if (existing) {
        existing.size += audio.size
        existing.lastAccess = Math.max(existing.lastAccess, audio.lastAccess)
        existing.active = existing.active || audio.active
        continue
      }
      mergedByKey.set(rowKey, {
        key: rowKey,
        trackKey: bundle?.trackKey ?? trackKey,
        musicId: bundle?.musicId ?? audio.musicId,
        name: bundle?.name || audio.name,
        singer: bundle?.singer || audio.singer,
        source: bundle?.source || audio.source,
        quality: bundle?.quality || audio.quality,
        ext: audio.ext,
        size: audio.size,
        status: audio.status,
        lastAccess: Math.max(audio.lastAccess, bundle?.lastAccess ?? 0),
        active: audio.active,
        hasAudio: true,
        hasCover: Boolean(bundle?.coverUrl),
        hasLyric: Boolean(bundle?.hasLyric),
        hasComments: Boolean(bundle?.hotComments && bundle.hotComments.list.length > 0),
        commentCount: bundle?.hotComments?.list.length ?? 0,
      })
    }

    for (const bundle of this.bundles.values()) {
      if (mergedByKey.has(bundle.trackKey)) continue
      mergedByKey.set(bundle.trackKey, {
        key: bundle.trackKey,
        trackKey: bundle.trackKey,
        musicId: bundle.musicId,
        name: bundle.name,
        singer: bundle.singer,
        source: bundle.source,
        quality: bundle.quality,
        ext: '',
        size: 0,
        status: 'complete',
        lastAccess: bundle.lastAccess,
        active: false,
        hasAudio: false,
        hasCover: Boolean(bundle.coverUrl),
        hasLyric: bundle.hasLyric,
        hasComments: Boolean(bundle.hotComments && bundle.hotComments.list.length > 0),
        commentCount: bundle.hotComments?.list.length ?? 0,
      })
    }

    const items = [...mergedByKey.values()].sort((a, b) => b.lastAccess - a.lastAccess)
    let coverCount = 0
    let commentTrackCount = 0
    let bundleLyricCount = 0
    for (const item of items) {
      if (item.hasCover) coverCount++
      if (item.hasComments) commentTrackCount++
      if (item.hasLyric) bundleLyricCount++
    }

    return {
      ...base,
      trackCount: items.length,
      coverCount,
      lyricCount: Math.max(dbCounts.lyricCount, bundleLyricCount),
      commentTrackCount,
      urlCount: dbCounts.urlCount,
      items,
    }
  }
}

export const trackCacheStore = new UnifiedTrackCacheStore()
