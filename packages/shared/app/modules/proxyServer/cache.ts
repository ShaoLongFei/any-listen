import fs from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'

export type CacheStatus = 'partial' | 'complete' | 'failed'
export interface CacheOptions { dir: string; quotaBytes?: number }
export interface SharedCacheEntry {
  key: string
  filePath: string
  tempPath: string
  status: CacheStatus
  bytesWritten: number
  size?: number
  priority: number
  refs: number
  lastAccess: number
}

export class SharedDownloadCache {
  readonly entries = new Map<string, SharedCacheEntry>()
  private readonly pending = new WeakMap<SharedCacheEntry, { promise: Promise<void>; resolve: () => void; reject: (reason: Error) => void }>()
  private mutation = Promise.resolve()
  private quotaBytes: number
  constructor(private readonly options: CacheOptions) {
    this.quotaBytes = options.quotaBytes ?? 5 * 1024 * 1024 * 1024
  }
  private run<T>(fn: () => Promise<T>) {
    const result = this.mutation.then(fn)
    this.mutation = result.then(() => {}, () => {})
    return result
  }
  setQuota(bytes: number) {
    return this.run(async () => {
      if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error('Invalid cache quota')
      await this.makeRoom(0, bytes)
      this.quotaBytes = bytes
    })
  }
  get(key: string) { return this.entries.get(key) }
  private async makeRoom(extra: number, quota = this.quotaBytes) {
    const all = [...this.entries.values()]
    let needed = all.reduce((n, e) => n + (e.size ?? e.bytesWritten), extra) - quota
    if (needed <= 0) return
    const candidates = all.filter(e => e.status === 'complete' && !e.refs)
      .sort((a, b) => a.priority - b.priority || a.lastAccess - b.lastAccess)
    if (candidates.reduce((n, e) => n + e.bytesWritten, 0) < needed) throw new Error('Cache quota exceeded')
    for (const e of candidates) {
      await fs.unlink(e.filePath)
      this.entries.delete(e.key)
      needed -= e.bytesWritten
      if (needed <= 0) return
    }
  }
  recover() {
    return this.run(async () => {
      await fs.mkdir(this.options.dir, { recursive: true })
      for (const file of await fs.readdir(this.options.dir, { withFileTypes: true })) {
        if (!file.isFile()) continue
        const key = file.name, filePath = join(this.options.dir, key)
        if (key.endsWith('.part')) {
          if (!this.get(key.slice(0, -5))) await fs.unlink(filePath)
          continue
        }
        if (this.get(key)) continue
        const { size, mtimeMs } = await fs.stat(filePath)
        this.entries.set(key, { key, filePath, tempPath: `${filePath}.part`, status: 'complete', size, bytesWritten: size, priority: 0, refs: 0, lastAccess: mtimeMs })
      }
      await this.makeRoom(0)
    })
  }
  beginWriter(key: string, size?: number, priority = 0) {
    return this.run(async () => {
      if (!/^[\w-][\w.-]*$/.test(key) || key.endsWith('.part')) throw new Error('Invalid cache key')
      if (size != null && (!Number.isSafeInteger(size) || size < 0)) throw new Error('Invalid cache length')
      const existing = this.get(key)
      if (existing) {
        existing.refs++; existing.lastAccess = Date.now(); existing.priority = Math.max(existing.priority, priority)
        return { entry: existing, writer: false, completed: this.pending.get(existing)?.promise ?? Promise.resolve() }
      }
      await this.makeRoom(size ?? 0)
      const filePath = join(this.options.dir, key)
      const entry: SharedCacheEntry = { key, filePath, tempPath: `${filePath}.part`, status: 'partial', size, bytesWritten: 0, priority, refs: 1, lastAccess: Date.now() }
      await fs.writeFile(entry.tempPath, '', { flag: 'wx' })
      this.entries.set(key, entry)
      let resolve!: () => void, reject!: (reason: Error) => void
      const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej })
      void promise.catch(() => {}) // A writer may not have any joiners.
      this.pending.set(entry, { promise, resolve, reject })
      return { entry, writer: true, completed: promise }
    })
  }
  release(ref: SharedCacheEntry | string) {
    const e = typeof ref === 'string' ? this.get(ref) : ref
    if (e) e.refs = Math.max(0, e.refs - 1)
  }
  private assertWriter(e: SharedCacheEntry) {
    if (this.get(e.key) !== e || e.status !== 'partial') throw new Error('Cache writer no longer active')
  }
  append(e: SharedCacheEntry, chunk: Uint8Array) {
    return this.run(async () => {
      this.assertWriter(e)
      const next = e.bytesWritten + chunk.byteLength
      if (e.size === undefined) await this.makeRoom(chunk.byteLength)
      else if (next > e.size) throw new Error('Cache content length exceeded')
      await fs.appendFile(e.tempPath, chunk)
      e.bytesWritten = next
    })
  }
  complete(e: SharedCacheEntry) {
    return this.run(async () => {
      this.assertWriter(e)
      if (e.size != null && e.size !== e.bytesWritten) throw new Error('Cache content length mismatch')
      await fs.rename(e.tempPath, e.filePath)
      e.size = e.bytesWritten; e.status = 'complete'; e.lastAccess = Date.now()
      this.pending.get(e)?.resolve(); this.pending.delete(e)
    })
  }
  fail(e: SharedCacheEntry) {
    return this.run(async () => {
      if (this.get(e.key) !== e || e.status !== 'partial') return
      e.status = 'failed'; this.pending.get(e)?.reject(new Error('Cache download failed')); this.pending.delete(e)
      await fs.rm(e.tempPath, { force: true }); this.entries.delete(e.key)
    })
  }
  read(ref: string | SharedCacheEntry, start = 0, end?: number) {
    return this.run(async () => {
      const e = typeof ref === 'string' ? this.get(ref) : ref
      if (!e || e.status === 'failed' || this.get(e.key) !== e) return null
      // Open under the same lock as rename/eviction; the descriptor follows the inode.
      const fd = await fs.open(e.status === 'complete' ? e.filePath : e.tempPath, 'r')
      e.refs++; e.lastAccess = Date.now()
      const out: Readable = Readable.from((async function* () {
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
          else await new Promise<void>(resolve => setTimeout(resolve, 25))
        }
      })(), { objectMode: false })
      out.once('close', () => { this.release(e); void fd.close().catch(() => {}) })
      return out
    })
  }
}
