import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { writeJsonAtomic } from '@koda/nodejs/atomicJson'

import type { AudioCacheEntryRow } from '../worker/dbService/modules/cache_stores'

export type CacheStatus = 'partial' | 'complete' | 'failed'

export interface AudioCacheDbAdapter {
  list: () => Promise<AudioCacheEntryRow[]> | AudioCacheEntryRow[]
  upsert: (entry: AudioCacheEntryRow) => Promise<void> | void
  touch?: (cacheKey: string, lastAccessAt: number) => Promise<void> | void
  delete: (cacheKey: string) => Promise<void> | void
  deleteMany?: (cacheKeys: string[]) => Promise<void> | void
  clear: () => Promise<void> | void
}

export interface CacheOptions {
  dir: string
  quotaBytes?: number
  indexPath?: string
  db?: AudioCacheDbAdapter
  onEvicted?: (entries: SharedCacheEntry[]) => void
}
export interface SharedCacheMeta {
  trackKey?: string
  musicId?: string
  name?: string
  singer?: string
  source?: string
  quality?: string
  ext?: string
}
export interface SharedCacheTailRange {
  start: number
  end: number
  promise: Promise<Uint8Array | null>
  data?: Uint8Array | null
}
export interface SharedCacheEntry {
  key: string
  filePath: string
  tempPath: string
  status: CacheStatus
  bytesWritten: number
  pendingBytes?: number
  size?: number
  priority: number
  refs: number
  lastAccess: number
  createdAt?: number
  meta?: SharedCacheMeta
  tailRange?: SharedCacheTailRange
  evictOnRelease?: boolean
}
export interface SharedCacheEntrySummary {
  key: string
  trackKey?: string
  musicId?: string
  name: string
  singer: string
  source: string
  quality: string
  ext: string
  size: number
  status: CacheStatus
  lastAccess: number
  active: boolean
}

export const SMALL_STUB_MAX_BYTES = 256 * 1024
const DUPLICATE_STUB_THRESHOLD = 3
export const KNOWN_ERROR_AUDIO_HASHES = new Set<string>([
  // Observed 84,972-byte 128kbps Lavc60.3 error/placeholder MP3 returned across 31 distinct tracks.
  '02abc227f1cce24fc02e38b26404442b124f9c8d96dd9c9a85f204c670d40b52',
  // Observed 185,336-byte 11.5s "防盗链打击音频" anti-hotlink placeholder MP3.
  'f1e084c8fb00d0d543ae5264f8265b3821f836672d6561b6eb97a98de9584bb5',
])

export const isKnownPlaceholderAudioHash = (sha256: string) => KNOWN_ERROR_AUDIO_HASHES.has(sha256)

const hashFile = async (filePath: string): Promise<string> => {
  const buf = await fs.readFile(filePath)
  return createHash('sha256').update(buf).digest('hex')
}

const parseMetaFromKey = (key: string): SharedCacheMeta => {
  const parts = key.split('.')
  if (parts.length >= 4) {
    return { quality: parts[1], ext: parts[parts.length - 1] }
  }
  if (parts.length === 2) {
    return { ext: parts[1] }
  }
  return {}
}

export const DEFAULT_SHARED_AUDIO_QUOTA_BYTES = 10 * 1024 * 1024 * 1024

export class SharedDownloadCache {
  readonly entries = new Map<string, SharedCacheEntry>()
  private readonly pending = new WeakMap<
    SharedCacheEntry,
    { promise: Promise<void>; resolve: () => void; reject: (reason: Error) => void }
  >()
  private readonly writerQueues = new WeakMap<SharedCacheEntry, Promise<void>>()
  private readonly progressWaiters = new WeakMap<SharedCacheEntry, Set<() => void>>()
  private readonly metaIndex = new Map<string, SharedCacheMeta>()
  private mutation = Promise.resolve()
  private readonly options: CacheOptions
  private quotaBytes: number
  private persistTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options: CacheOptions) {
    this.options = options
    this.quotaBytes = options.quotaBytes ?? DEFAULT_SHARED_AUDIO_QUOTA_BYTES
  }

  private toDbRow(entry: SharedCacheEntry): AudioCacheEntryRow {
    const parsed = parseMetaFromKey(entry.key)
    const meta = entry.meta ?? this.metaIndex.get(entry.key)
    return {
      cache_key: entry.key,
      track_key: meta?.trackKey ?? null,
      platform: meta?.source ?? null,
      quality: meta?.quality ?? parsed.quality ?? null,
      ext: meta?.ext ?? parsed.ext ?? 'mp3',
      file_path: entry.filePath,
      size_bytes: entry.size ?? entry.bytesWritten,
      status: entry.status,
      last_access_at: entry.lastAccess,
      created_at: entry.createdAt ?? entry.lastAccess,
    }
  }

  private persistEntryToDb(entry: SharedCacheEntry): void {
    if (!this.options.db) return
    void Promise.resolve(this.options.db.upsert(this.toDbRow(entry))).catch(() => {})
  }

  private touchEntryInDb(cacheKey: string, now: number): void {
    if (!this.options.db?.touch) return
    void Promise.resolve(this.options.db.touch(cacheKey, now)).catch(() => {})
  }

  private async deleteEntriesFromDb(keys: string[]): Promise<void> {
    if (!this.options.db || !keys.length) return
    try {
      if (this.options.db.deleteMany) {
        await Promise.resolve(this.options.db.deleteMany(keys))
      } else {
        for (const k of keys) {
          await Promise.resolve(this.options.db.delete(k))
        }
      }
    } catch {
      // Best-effort cache metadata cleanup.
    }
  }

  private notifyProgress(e: SharedCacheEntry) {
    const waiters = this.progressWaiters.get(e)
    if (!waiters || waiters.size === 0) return
    for (const wake of waiters) wake()
    waiters.clear()
  }

  private waitForProgress(e: SharedCacheEntry, out: Readable) {
    return new Promise<void>((resolve) => {
      let waiters = this.progressWaiters.get(e)
      if (!waiters) {
        waiters = new Set()
        this.progressWaiters.set(e, waiters)
      }
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        waiters!.delete(done)
        out.off('close', done)
        resolve()
      }
      const timer = setTimeout(done, 2000)
      timer.unref?.()
      waiters.add(done)
      out.once('close', done)
    })
  }

  private async flushWriterQueue(e: SharedCacheEntry) {
    const q = this.writerQueues.get(e)
    if (q) await q.catch(() => {})
  }

  private run<T>(fn: () => Promise<T>) {
    const result = this.mutation.then(fn)
    this.mutation = result.then(
      () => {},
      () => {}
    )
    return result
  }

  private schedulePersistIndex() {
    if (this.options.db || !this.options.indexPath) return
    if (this.persistTimer) return
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null
      void this.persistIndexNow()
    }, 300)
    this.persistTimer.unref?.()
  }

  private async persistIndexNow() {
    if (this.options.db) return
    const indexPath = this.options.indexPath
    if (!indexPath) return
    try {
      const payload = Object.fromEntries(this.metaIndex.entries())
      await writeJsonAtomic(indexPath, payload)
    } catch {
      // Best-effort metadata index persistence.
    }
  }

  private async loadIndex() {
    if (this.options.db) {
      try {
        const rows = await Promise.resolve(this.options.db.list())
        for (const row of rows) {
          this.metaIndex.set(row.cache_key, {
            trackKey: row.track_key ?? undefined,
            source: row.platform ?? undefined,
            quality: row.quality ?? undefined,
            ext: row.ext,
          })
        }
      } catch {
        // Fresh cache DB or unavailable during standalone test.
      }
      return
    }
    const indexPath = this.options.indexPath
    if (!indexPath) return
    try {
      const raw = JSON.parse(await fs.readFile(indexPath, 'utf8')) as Record<string, SharedCacheMeta> | null
      if (!raw || typeof raw !== 'object') return
      for (const [key, meta] of Object.entries(raw)) {
        if (meta && typeof meta === 'object') this.metaIndex.set(key, meta)
      }
    } catch {
      // Index may not exist yet.
    }
  }

  getQuotaBytes() {
    return this.quotaBytes
  }

  getTotalSize() {
    let total = 0
    for (const e of this.entries.values()) {
      if (e.status !== 'failed') total += e.size ?? e.bytesWritten
    }
    return total
  }

  listEntries(): SharedCacheEntrySummary[] {
    const list: SharedCacheEntrySummary[] = []
    for (const e of this.entries.values()) {
      if (e.status === 'failed') continue
      const parsed = parseMetaFromKey(e.key)
      const meta = e.meta ?? this.metaIndex.get(e.key)
      list.push({
        key: e.key,
        trackKey: meta?.trackKey,
        musicId: meta?.musicId,
        name: meta?.name ?? '',
        singer: meta?.singer ?? '',
        source: meta?.source ?? '',
        quality: meta?.quality ?? parsed.quality ?? '',
        ext: meta?.ext ?? parsed.ext ?? '',
        size: e.size ?? e.bytesWritten,
        status: e.status,
        lastAccess: e.lastAccess,
        active: e.refs > 0,
      })
    }
    return list.sort((a, b) => b.lastAccess - a.lastAccess)
  }

  setQuota(bytes: number) {
    return this.run(async () => {
      if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Invalid cache quota')
      await this.makeRoom(0, bytes)
      this.quotaBytes = bytes
    })
  }

  get(key: string) {
    return this.entries.get(key)
  }

  private async makeRoom(extra: number, quota = this.quotaBytes) {
    const all = [...this.entries.values()]
    let needed = all.reduce((n, e) => n + (e.size ?? (e.bytesWritten + (e.pendingBytes ?? 0))), extra) - quota
    if (needed <= 0) return
    const candidates = all
      .filter((e) => e.status === 'complete' && !e.refs)
      .sort((a, b) => a.priority - b.priority || a.lastAccess - b.lastAccess)
    if (candidates.reduce((n, e) => n + e.bytesWritten, 0) < needed) throw new Error('Cache quota exceeded')
    const evictedEntries: SharedCacheEntry[] = []
    for (const e of candidates) {
      await fs.unlink(e.filePath).catch(() => {})
      this.entries.delete(e.key)
      this.metaIndex.delete(e.key)
      evictedEntries.push(e)
      needed -= e.bytesWritten
      if (needed <= 0) break
    }
    if (evictedEntries.length) {
      await this.deleteEntriesFromDb(evictedEntries.map((e) => e.key))
      this.schedulePersistIndex()
      try {
        this.options.onEvicted?.(evictedEntries)
      } catch {}
    }
  }

  recover() {
    return this.run(async () => {
      await fs.mkdir(this.options.dir, { recursive: true })
      await this.loadIndex()
      const smallByHash = new Map<string, SharedCacheEntry[]>()
      let indexDirty = false
      const staleDbKeys: string[] = []

      for (const file of await fs.readdir(this.options.dir, { withFileTypes: true })) {
        if (!file.isFile() || file.name.startsWith('.')) continue
        const key = file.name
        const filePath = join(this.options.dir, key)
        if (key.endsWith('.part')) {
          if (!this.get(key.slice(0, -5))) await fs.unlink(filePath)
          continue
        }
        if (this.get(key)) continue
        const { size, mtimeMs } = await fs.stat(filePath)
        if (size > 0 && size <= SMALL_STUB_MAX_BYTES) {
          const sha = await hashFile(filePath).catch(() => '')
          if (sha && isKnownPlaceholderAudioHash(sha)) {
            await fs.unlink(filePath).catch(() => {})
            this.metaIndex.delete(key)
            staleDbKeys.push(key)
            indexDirty = true
            continue
          }
          const entry: SharedCacheEntry = {
            key,
            filePath,
            tempPath: `${filePath}.part`,
            status: 'complete',
            size,
            bytesWritten: size,
            priority: 0,
            refs: 0,
            lastAccess: mtimeMs,
            createdAt: mtimeMs,
            meta: this.metaIndex.get(key),
          }
          this.entries.set(key, entry)
          if (sha) {
            const bucket = smallByHash.get(sha) ?? []
            bucket.push(entry)
            smallByHash.set(sha, bucket)
          }
          continue
        }
        const entry: SharedCacheEntry = {
          key,
          filePath,
          tempPath: `${filePath}.part`,
          status: 'complete',
          size,
          bytesWritten: size,
          priority: 0,
          refs: 0,
          lastAccess: mtimeMs,
          createdAt: mtimeMs,
          meta: this.metaIndex.get(key),
        }
        this.entries.set(key, entry)
        this.persistEntryToDb(entry)
      }

      for (const bucket of smallByHash.values()) {
        if (bucket.length < DUPLICATE_STUB_THRESHOLD) {
          for (const entry of bucket) this.persistEntryToDb(entry)
          continue
        }
        for (const entry of bucket) {
          await fs.unlink(entry.filePath).catch(() => {})
          this.entries.delete(entry.key)
          this.metaIndex.delete(entry.key)
          staleDbKeys.push(entry.key)
          indexDirty = true
        }
      }
      for (const key of [...this.metaIndex.keys()]) {
        if (!this.entries.has(key)) {
          this.metaIndex.delete(key)
          staleDbKeys.push(key)
          indexDirty = true
        }
      }
      if (staleDbKeys.length) {
        await this.deleteEntriesFromDb(staleDbKeys)
      }
      await this.makeRoom(0)
      if (indexDirty) await this.persistIndexNow()
    })
  }

  beginWriter(key: string, size?: number, priority = 0, meta?: SharedCacheMeta) {
    return this.run(async () => {
      if (!/^[\w-][\w.-]*$/.test(key) || key.endsWith('.part')) throw new Error('Invalid cache key')
      if (size != null && (!Number.isSafeInteger(size) || size < 0)) throw new Error('Invalid cache length')
      const existing = this.get(key)
      if (existing) {
        existing.refs++
        existing.lastAccess = Date.now()
        existing.priority = Math.max(existing.priority, priority)
        if (meta && !existing.meta?.name && meta.name) {
          existing.meta = { ...existing.meta, ...meta }
          this.metaIndex.set(key, existing.meta)
          this.persistEntryToDb(existing)
          this.schedulePersistIndex()
        } else {
          this.touchEntryInDb(key, existing.lastAccess)
        }
        return {
          entry: existing,
          writer: false,
          completed: this.pending.get(existing)?.promise ?? Promise.resolve(),
        }
      }
      await this.makeRoom(size ?? 0)
      const now = Date.now()
      const filePath = join(this.options.dir, key)
      const entry: SharedCacheEntry = {
        key,
        filePath,
        tempPath: `${filePath}.part`,
        status: 'partial',
        size,
        bytesWritten: 0,
        priority,
        refs: 1,
        lastAccess: now,
        createdAt: now,
        meta,
      }
      await fs.writeFile(entry.tempPath, '', { flag: 'wx' })
      this.writerQueues.set(entry, Promise.resolve())
      this.entries.set(key, entry)
      if (meta) this.metaIndex.set(key, meta)
      this.persistEntryToDb(entry)
      let resolve!: () => void
      let reject!: (reason: Error) => void
      const promise = new Promise<void>((res, rej) => {
        resolve = res
        reject = rej
      })
      void promise.catch(() => {})
      this.pending.set(entry, { promise, resolve, reject })
      return { entry, writer: true, completed: promise }
    })
  }

  release(ref: SharedCacheEntry | string) {
    const e = typeof ref === 'string' ? this.get(ref) : ref
    if (!e) return
    e.refs = Math.max(0, e.refs - 1)
    if (e.refs === 0 && e.evictOnRelease) {
      e.evictOnRelease = false
      if (this.get(e.key) !== e) {
        void fs.unlink(e.filePath).catch(() => {})
      }
    }
  }

  private assertWriter(e: SharedCacheEntry) {
    if (this.get(e.key) !== e || e.status !== 'partial') throw new Error('Cache writer no longer active')
  }

  async append(e: SharedCacheEntry, chunk: Uint8Array) {
    if (e.size === undefined) {
      // Reserve quota briefly under the global mutation lock, then perform disk I/O
      // on the per-entry writer queue so concurrent cache reads are never blocked.
      await this.run(async () => {
        this.assertWriter(e)
        await this.makeRoom(chunk.byteLength)
        e.pendingBytes = (e.pendingBytes ?? 0) + chunk.byteLength
      })
      const prev = this.writerQueues.get(e) ?? Promise.resolve()
      const nextOp = prev.then(async () => {
        try {
          this.assertWriter(e)
          await fs.appendFile(e.tempPath, chunk)
          e.bytesWritten += chunk.byteLength
          this.notifyProgress(e)
        } finally {
          e.pendingBytes = Math.max(0, (e.pendingBytes ?? 0) - chunk.byteLength)
        }
      })
      this.writerQueues.set(
        e,
        nextOp.then(
          () => {},
          () => {}
        )
      )
      return nextOp
    }
    const prev = this.writerQueues.get(e) ?? Promise.resolve()
    const nextOp = prev.then(async () => {
      this.assertWriter(e)
      const next = e.bytesWritten + chunk.byteLength
      if (next > e.size!) throw new Error('Cache content length exceeded')
      await fs.appendFile(e.tempPath, chunk)
      e.bytesWritten = next
      this.notifyProgress(e)
    })
    this.writerQueues.set(
      e,
      nextOp.then(
        () => {},
        () => {}
      )
    )
    return nextOp
  }

  attachTailRange(e: SharedCacheEntry, start: number, end: number, promise: Promise<Uint8Array | null>) {
    if (this.get(e.key) !== e || e.status !== 'partial') return
    const tail: SharedCacheTailRange = { start, end, promise }
    e.tailRange = tail
    void promise.then(
      (data) => {
        if (e.tailRange === tail) tail.data = data
      },
      () => {
        if (e.tailRange === tail) tail.data = null
      }
    )
  }

  complete(e: SharedCacheEntry) {
    return this.run(async () => {
      await this.flushWriterQueue(e)
      this.assertWriter(e)
      if (e.size != null && e.size !== e.bytesWritten) throw new Error('Cache content length mismatch')
      await fs.rename(e.tempPath, e.filePath)
      e.size = e.bytesWritten
      e.status = 'complete'
      e.lastAccess = Date.now()
      e.tailRange = undefined
      if (e.meta) {
        this.metaIndex.set(e.key, e.meta)
        this.schedulePersistIndex()
      }
      this.persistEntryToDb(e)
      this.notifyProgress(e)
      this.pending.get(e)?.resolve()
      this.pending.delete(e)
    })
  }

  fail(e: SharedCacheEntry) {
    return this.run(async () => {
      if (this.get(e.key) !== e || e.status !== 'partial') return
      await this.flushWriterQueue(e)
      e.status = 'failed'
      e.tailRange = undefined
      this.notifyProgress(e)
      this.pending.get(e)?.reject(new Error('Cache download failed'))
      this.pending.delete(e)
      await fs.rm(e.tempPath, { force: true })
      this.entries.delete(e.key)
      this.metaIndex.delete(e.key)
      await this.deleteEntriesFromDb([e.key])
    })
  }

  deleteEntry(key: string) {
    return this.run(async () => {
      const e = this.entries.get(key)
      if (!e || e.status !== 'complete' || e.refs > 0) return false
      await fs.unlink(e.filePath).catch(() => {})
      this.entries.delete(key)
      this.metaIndex.delete(key)
      await this.deleteEntriesFromDb([key])
      await this.persistIndexNow()
      try {
        this.options.onEvicted?.([e])
      } catch {}
      return true
    })
  }

  /**
   * Force-invalidate a completed entry (e.g. on explicit refresh after MEDIA_ERR_DECODE),
   * detaching it from the active index even if an old reader is still closing so a fresh
   * download can immediately replace the corrupted file.
   */
  invalidateEntry(key: string) {
    return this.run(async () => {
      const e = this.entries.get(key)
      if (!e || e.status !== 'complete') return false
      this.entries.delete(key)
      this.metaIndex.delete(key)
      if (e.refs > 0) {
        e.evictOnRelease = true
      }
      await fs.unlink(e.filePath).catch(() => {})
      await this.deleteEntriesFromDb([key])
      this.schedulePersistIndex()
      try {
        this.options.onEvicted?.([e])
      } catch {}
      return true
    })
  }

  pruneExpired(ttlMs: number, now = Date.now()) {
    return this.run(async () => {
      const cutoff = now - ttlMs
      const evicted: SharedCacheEntry[] = []
      for (const e of [...this.entries.values()]) {
        if (e.status !== 'complete' || e.refs > 0) continue
        if (e.lastAccess >= cutoff) continue
        await fs.unlink(e.filePath).catch(() => {})
        this.entries.delete(e.key)
        this.metaIndex.delete(e.key)
        evicted.push(e)
      }
      if (evicted.length) {
        await this.deleteEntriesFromDb(evicted.map((e) => e.key))
        await this.persistIndexNow()
        try {
          this.options.onEvicted?.(evicted)
        } catch {}
      }
      return evicted
    })
  }

  clear() {
    return this.run(async () => {
      let removed = 0
      let skippedActive = 0
      const removedKeys: string[] = []
      for (const e of [...this.entries.values()]) {
        if (e.status !== 'complete' || e.refs > 0) {
          skippedActive++
          continue
        }
        await fs.unlink(e.filePath).catch(() => {})
        this.entries.delete(e.key)
        this.metaIndex.delete(e.key)
        removedKeys.push(e.key)
        removed++
      }
      if (skippedActive === 0 && this.options.db) {
        await Promise.resolve(this.options.db.clear()).catch(() => {})
      } else if (removedKeys.length) {
        await this.deleteEntriesFromDb(removedKeys)
      }
      await this.persistIndexNow()
      return { removed, skippedActive }
    })
  }

  read(ref: string | SharedCacheEntry, start = 0, end?: number) {
    return this.run(async () => {
      const e = typeof ref === 'string' ? this.get(ref) : ref
      if (!e || e.status === 'failed' || this.get(e.key) !== e) return null
      const fd = await fs.open(e.status === 'complete' ? e.filePath : e.tempPath, 'r')
      const tail = e.status === 'partial' ? e.tailRange : undefined
      e.refs++
      e.lastAccess = Date.now()
      this.touchEntryInDb(e.key, e.lastAccess)
      let out!: Readable
      const self = this
      out = Readable.from(
        (async function* () {
          if (tail && e.status === 'partial' && start >= tail.start) {
            const targetEnd = end ?? (e.size != null ? e.size - 1 : tail.end)
            if (targetEnd <= tail.end) {
              const data = tail.data !== undefined ? tail.data : await tail.promise.catch(() => null)
              if (!out.destroyed && data && start >= tail.start) {
                const sliceStart = start - tail.start
                const sliceEnd = Math.min(data.byteLength, targetEnd - tail.start + 1)
                if (sliceEnd > sliceStart && sliceEnd - sliceStart === targetEnd - start + 1) {
                  yield data.subarray(sliceStart, sliceEnd)
                  return
                }
              }
            }
          }
          let pos = start
          while (!out.destroyed) {
            if (e.status === 'failed') throw new Error('Cache download failed')
            const limit = Math.min(e.bytesWritten, end === undefined ? Infinity : end + 1)
            if (pos < limit) {
              const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, limit - pos))
              const { bytesRead } = await fd.read(chunk, 0, chunk.length, pos)
              if (!bytesRead) throw new Error('Unexpected cache EOF')
              pos += bytesRead
              yield chunk.subarray(0, bytesRead)
            } else if (e.status === 'complete' || (end != null && pos > end)) break
            else await self.waitForProgress(e, out)
          }
        })(),
        { objectMode: false }
      )
      out.once('close', () => {
        this.release(e)
        void fd.close().catch(() => {})
      })
      return out
    })
  }
}
