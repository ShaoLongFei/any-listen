import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

import { isKnownPlaceholderAudioHash } from '../proxyServer/cache'
import { DOWNLOAD_QUALITIES, buildAudioFileKey, isSafeAssetFileKey, qualityRank } from './quality'

export type DownloadAssetKind = 'audio' | 'covers'

export interface GlobalRefIndex {
  audio: Record<string, string[]>
  covers: Record<string, string[]>
}

export interface AdoptedAssetResult {
  fileKey: string
  sizeBytes: number
}

export interface ReusableAudioMatch {
  fileKey: string
  quality: Koda.DownloadV2.DownloadQuality
  ext: string
  sizeBytes: number
  filePath: string
}

/**
 * Transactional SQLite `asset_pool_refs` adapter (backed by `app.db`) eliminating
 * `global-ref-index.json` / `active-accounts.json` Split-Brain in production.
 */
export interface AssetPoolRefDbAdapter {
  retain: (
    kind: 'audio' | 'cover',
    fileKey: string,
    accountScope: string,
    trackKey?: string,
    sizeBytes?: number
  ) => Promise<void> | void
  release: (
    kind: 'audio' | 'cover',
    fileKey: string,
    accountScope: string
  ) => Promise<{ hadRef: boolean; remainingCount: number }> | { hadRef: boolean; remainingCount: number }
  listFileKeysByPrefix?: (kind: 'audio' | 'cover', prefix: string) => Promise<string[]> | string[]
  listAllRefs: () => Promise<GlobalRefIndex> | GlobalRefIndex
  getActiveAccounts: () => Promise<string[]> | string[]
}

const VALID_KINDS = new Set<string>(['audio', 'covers'])
const LINK_FALLBACK_ERRNO_CODES = new Set(['EXDEV', 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'])
const REF_INDEX_FILENAME = 'global-ref-index.json'
const ACTIVE_ACCOUNTS_FILENAME = 'active-accounts.json'

const isValidKind = (kind: string): kind is DownloadAssetKind => VALID_KINDS.has(kind)
const toDbAssetKind = (kind: DownloadAssetKind): 'audio' | 'cover' => (kind === 'audio' ? 'audio' : 'cover')

const isErrnoCode = (err: unknown, code: string): boolean =>
  typeof err === 'object' && err !== null && (err as NodeJS.ErrnoException).code === code

const isLinkFallbackError = (err: unknown): boolean => {
  if (typeof err !== 'object' || err === null) return false
  const code = (err as NodeJS.ErrnoException).code
  return typeof code === 'string' && LINK_FALLBACK_ERRNO_CODES.has(code)
}

const computeFileSha256 = async (filePath: string): Promise<string> => {
  const hash = createHash('sha256')
  const stream = createReadStream(filePath)
  for await (const chunk of stream) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

const serializeRefBucket = (bucket: Map<string, Set<string>>): Record<string, string[]> => {
  const out: Record<string, string[]> = {}
  for (const key of [...bucket.keys()].sort()) {
    const accounts = bucket.get(key)
    if (!accounts || accounts.size === 0) continue
    out[key] = [...accounts].sort()
  }
  return out
}

const loadRefBucket = (raw: unknown): Map<string, Set<string>> => {
  const bucket = new Map<string, Set<string>>()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bucket
  for (const [fileKey, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isSafeAssetFileKey(fileKey) || !Array.isArray(value)) continue
    const accounts = new Set<string>()
    for (const item of value) {
      if (typeof item === 'string' && item.trim().length > 0) accounts.add(item)
    }
    if (accounts.size > 0) bucket.set(fileKey, accounts)
  }
  return bucket
}

const moveFileAtomic = async (srcPath: string, targetPath: string): Promise<void> => {
  try {
    await fs.rename(srcPath, targetPath)
  } catch (err) {
    if (!isErrnoCode(err, 'EXDEV')) throw err
    const stagingPath = `${targetPath}.adopt.tmp`
    try {
      await fs.copyFile(srcPath, stagingPath)
      await fs.rename(stagingPath, targetPath)
    } catch (copyErr) {
      await fs.unlink(stagingPath).catch(() => {})
      throw copyErr
    }
    await fs.unlink(srcPath).catch(() => {})
  }
}

export const linkOrCopyAtomic = async (
  srcPath: string,
  targetPath: string,
  linkFn: typeof fs.link = fs.link
): Promise<void> => {
  const srcStat = await fs.stat(srcPath)
  try {
    const existingStat = await fs.stat(targetPath)
    if (existingStat.dev === srcStat.dev && existingStat.ino === srcStat.ino) return
  } catch (err) {
    if (!isErrnoCode(err, 'ENOENT')) throw err
  }

  const stagingPath = `${targetPath}.promote.tmp`
  await fs.unlink(stagingPath).catch(() => {})
  try {
    try {
      await linkFn(srcPath, stagingPath)
    } catch (err) {
      if (!isLinkFallbackError(err)) throw err
      await fs.copyFile(srcPath, stagingPath)
    }
    await fs.rename(stagingPath, targetPath)
  } catch (err) {
    await fs.unlink(stagingPath).catch(() => {})
    throw err
  }
}

export class GlobalDownloadFilePool {
  readonly rootDir: string
  private readonly audioDir: string
  private readonly coversDir: string
  private readonly refIndexPath: string
  private readonly activeAccountsPath: string
  private readonly refDb?: AssetPoolRefDbAdapter
  private refIndex: { audio: Map<string, Set<string>>; covers: Map<string, Set<string>> } = {
    audio: new Map(),
    covers: new Map(),
  }
  private activeAccounts = new Set<string>()
  private mutation: Promise<void> = Promise.resolve()

  constructor(downloadsRootDir: string, options?: { refDb?: AssetPoolRefDbAdapter }) {
    this.rootDir = path.resolve(downloadsRootDir)
    this.audioDir = path.join(this.rootDir, 'audio')
    this.coversDir = path.join(this.rootDir, 'covers')
    this.refIndexPath = path.join(this.rootDir, REF_INDEX_FILENAME)
    this.activeAccountsPath = path.join(this.rootDir, ACTIVE_ACCOUNTS_FILENAME)
    this.refDb = options?.refDb
  }

  private run<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.mutation.then(fn)
    this.mutation = result.then(
      () => {},
      () => {}
    )
    return result
  }

  private getDir(kind: DownloadAssetKind): string {
    return kind === 'audio' ? this.audioDir : this.coversDir
  }

  private assertValidKind(kind: string): asserts kind is DownloadAssetKind {
    if (!isValidKind(kind)) throw new Error(`Invalid download asset kind: ${kind}`)
  }

  private assertSafeFileKey(fileKey: string): void {
    if (!isSafeAssetFileKey(fileKey)) throw new Error(`Unsafe download asset file key: ${fileKey}`)
  }

  private assertAccountScope(accountScope: string): void {
    if (typeof accountScope !== 'string' || accountScope.trim().length === 0) {
      throw new Error('Invalid account scope')
    }
  }

  private async writeJsonAtomicLocal(filePath: string, data: unknown): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
    try {
      await fs.writeFile(tmpPath, JSON.stringify(data), 'utf8')
      await fs.rename(tmpPath, filePath)
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => {})
      throw err
    }
  }

  private async persistRefIndex(): Promise<void> {
    if (this.refDb) return
    const payload: GlobalRefIndex = {
      audio: serializeRefBucket(this.refIndex.audio),
      covers: serializeRefBucket(this.refIndex.covers),
    }
    await this.writeJsonAtomicLocal(this.refIndexPath, payload)
  }

  private async persistActiveAccounts(): Promise<void> {
    if (this.refDb) return
    await this.writeJsonAtomicLocal(this.activeAccountsPath, [...this.activeAccounts].sort())
  }

  private async commitRetain(
    kind: DownloadAssetKind,
    fileKey: string,
    accountScope: string,
    forcePersist: boolean,
    sizeBytes = 0
  ): Promise<void> {
    const bucket = this.refIndex[kind]
    const prev = bucket.get(fileKey)

    if (this.refDb) {
      await Promise.resolve(this.refDb.retain(toDbAssetKind(kind), fileKey, accountScope, '', sizeBytes))
      const next = prev ? new Set(prev) : new Set<string>()
      next.add(accountScope)
      bucket.set(fileKey, next)
      return
    }

    if (prev?.has(accountScope)) {
      if (forcePersist) await this.persistRefIndex()
      return
    }
    const next = prev ? new Set(prev) : new Set<string>()
    next.add(accountScope)
    bucket.set(fileKey, next)
    try {
      await this.persistRefIndex()
    } catch (err) {
      if (prev) bucket.set(fileKey, prev)
      else bucket.delete(fileKey)
      throw err
    }
  }

  init(): Promise<void> {
    return this.run(async () => {
      await fs.mkdir(this.audioDir, { recursive: true })
      await fs.mkdir(this.coversDir, { recursive: true })

      if (this.refDb) {
        try {
          const [refs, active] = await Promise.all([
            Promise.resolve(this.refDb.listAllRefs()),
            Promise.resolve(this.refDb.getActiveAccounts()),
          ])
          this.refIndex = {
            audio: loadRefBucket(refs.audio),
            covers: loadRefBucket(refs.covers),
          }
          this.activeAccounts = new Set(active.filter((item) => typeof item === 'string' && item.trim().length > 0))
        } catch {
          this.refIndex = { audio: new Map(), covers: new Map() }
          this.activeAccounts = new Set()
        }
        return
      }

      try {
        const raw = JSON.parse(await fs.readFile(this.refIndexPath, 'utf8')) as Partial<GlobalRefIndex> | null
        this.refIndex = {
          audio: loadRefBucket(raw?.audio),
          covers: loadRefBucket(raw?.covers),
        }
      } catch {
        this.refIndex = { audio: new Map(), covers: new Map() }
      }

      const loadedAccounts = new Set<string>()
      try {
        const raw = JSON.parse(await fs.readFile(this.activeAccountsPath, 'utf8')) as unknown
        if (Array.isArray(raw)) {
          for (const item of raw) {
            if (typeof item === 'string' && item.trim().length > 0) loadedAccounts.add(item)
          }
        }
      } catch {
        // Missing or unreadable index starts empty.
      }
      this.activeAccounts = loadedAccounts
    })
  }

  resolvePath(kind: DownloadAssetKind, fileKey: string): string | null {
    if (!isValidKind(kind) || !isSafeAssetFileKey(fileKey)) return null
    const baseDir = this.getDir(kind)
    const resolved = path.resolve(baseDir, fileKey)
    if (!resolved.startsWith(`${baseDir}${path.sep}`)) return null
    return resolved
  }

  async hasFile(kind: DownloadAssetKind, fileKey: string): Promise<boolean> {
    const filePath = this.resolvePath(kind, fileKey)
    if (!filePath) return false
    try {
      const stat = await fs.stat(filePath)
      return stat.isFile() && stat.size > 0
    } catch {
      return false
    }
  }

  adoptFromTemp(
    kind: DownloadAssetKind,
    tempPath: string,
    targetFileKey: string,
    accountScope: string
  ): Promise<AdoptedAssetResult> {
    this.assertValidKind(kind)
    this.assertSafeFileKey(targetFileKey)
    this.assertAccountScope(accountScope)

    return this.run(async () => {
      const stat = await fs.stat(tempPath)
      if (!stat.isFile()) {
        throw new Error('Downloaded asset path is not a regular file')
      }
      if (stat.size <= 0) {
        await fs.unlink(tempPath).catch(() => {})
        throw new Error('Downloaded asset file is empty')
      }
      if (kind === 'audio') {
        const sha = await computeFileSha256(tempPath)
        if (isKnownPlaceholderAudioHash(sha)) {
          await fs.unlink(tempPath).catch(() => {})
          throw new Error('Rejected placeholder error audio')
        }
      }

      await fs.mkdir(this.getDir(kind), { recursive: true })
      const targetPath = this.resolvePath(kind, targetFileKey)!
      await moveFileAtomic(tempPath, targetPath)
      await this.commitRetain(kind, targetFileKey, accountScope, true, stat.size)
      return { fileKey: targetFileKey, sizeBytes: stat.size }
    })
  }

  promoteFromSharedCache(
    sharedCacheFilePath: string,
    targetFileKey: string,
    accountScope: string
  ): Promise<AdoptedAssetResult> {
    this.assertSafeFileKey(targetFileKey)
    this.assertAccountScope(accountScope)

    return this.run(async () => {
      const stat = await fs.stat(sharedCacheFilePath)
      if (!stat.isFile()) {
        throw new Error('Shared cache audio path is not a regular file')
      }
      if (stat.size <= 0) {
        throw new Error('Shared cache audio file is empty')
      }
      const sha = await computeFileSha256(sharedCacheFilePath)
      if (isKnownPlaceholderAudioHash(sha)) {
        throw new Error('Rejected placeholder error audio from shared cache')
      }

      await fs.mkdir(this.audioDir, { recursive: true })
      const targetPath = this.resolvePath('audio', targetFileKey)!
      await linkOrCopyAtomic(sharedCacheFilePath, targetPath)
      await this.commitRetain('audio', targetFileKey, accountScope, true, stat.size)
      return { fileKey: targetFileKey, sizeBytes: stat.size }
    })
  }

  findReusableAudio(
    trackKey: string,
    minQuality: Koda.DownloadV2.DownloadQuality | string
  ): Promise<ReusableAudioMatch | null> {
    return this.run(async () => {
      const minRank = Math.max(1, qualityRank(minQuality))
      for (let i = DOWNLOAD_QUALITIES.length - 1; i >= 0; i--) {
        const q = DOWNLOAD_QUALITIES[i]
        if (qualityRank(q) < minRank) continue
        const prefix = buildAudioFileKey(trackKey, q, 'mp3').split('.')[0]!

        const candidates: string[] = this.refDb?.listFileKeysByPrefix
          ? await Promise.resolve(this.refDb.listFileKeysByPrefix('audio', `${prefix}.`))
          : [...this.refIndex.audio.entries()]
              .filter(([fileKey, accounts]) => accounts.size > 0 && fileKey.startsWith(`${prefix}.`))
              .map(([fileKey]) => fileKey)

        for (const fileKey of candidates) {
          const ext = fileKey.slice(prefix.length + 1)
          if (fileKey !== buildAudioFileKey(trackKey, q, ext)) continue
          const filePath = this.resolvePath('audio', fileKey)
          if (!filePath) continue
          try {
            const stat = await fs.stat(filePath)
            if (stat.isFile() && stat.size > 0) {
              return { fileKey, quality: q, ext, sizeBytes: stat.size, filePath }
            }
          } catch {
            // File missing on disk; continue searching other candidates.
          }
        }
      }
      return null
    })
  }

  retain(kind: DownloadAssetKind, fileKey: string, accountScope: string): Promise<void> {
    this.assertValidKind(kind)
    this.assertSafeFileKey(fileKey)
    this.assertAccountScope(accountScope)

    return this.run(() => this.commitRetain(kind, fileKey, accountScope, false))
  }

  release(kind: DownloadAssetKind, fileKey: string, accountScope: string): Promise<boolean> {
    this.assertValidKind(kind)
    this.assertSafeFileKey(fileKey)
    this.assertAccountScope(accountScope)

    return this.run(async () => {
      const bucket = this.refIndex[kind]

      if (this.refDb) {
        const { hadRef, remainingCount } = await Promise.resolve(
          this.refDb.release(toDbAssetKind(kind), fileKey, accountScope)
        )
        const prev = bucket.get(fileKey)
        if (prev) {
          const next = new Set(prev)
          next.delete(accountScope)
          if (next.size > 0) bucket.set(fileKey, next)
          else bucket.delete(fileKey)
        }
        if (!hadRef || remainingCount > 0) return false
        const filePath = this.resolvePath(kind, fileKey)!
        try {
          await fs.unlink(filePath)
          return true
        } catch (err) {
          if (!isErrnoCode(err, 'ENOENT')) {
            // Restore ref on unlink failure so subsequent retry can unlink cleanly.
            await Promise.resolve(this.refDb.retain(toDbAssetKind(kind), fileKey, accountScope, '', 0)).catch(() => {})
            if (prev) bucket.set(fileKey, prev)
            throw err
          }
          return false
        }
      }

      const prev = bucket.get(fileKey)
      if (!prev || !prev.has(accountScope)) return false

      const next = new Set(prev)
      next.delete(accountScope)
      if (next.size > 0) {
        bucket.set(fileKey, next)
        try {
          await this.persistRefIndex()
        } catch (err) {
          bucket.set(fileKey, prev)
          throw err
        }
        return false
      }

      let unlinked = false
      const filePath = this.resolvePath(kind, fileKey)!
      try {
        await fs.unlink(filePath)
        unlinked = true
      } catch (err) {
        if (!isErrnoCode(err, 'ENOENT')) throw err
      }
      bucket.delete(fileKey)
      try {
        await this.persistRefIndex()
      } catch (err) {
        bucket.set(fileKey, prev)
        throw err
      }
      return unlinked
    })
  }

  cleanupOrphanPartFiles(): Promise<number> {
    return this.run(async () => {
      let removed = 0
      for (const dir of [this.rootDir, this.audioDir, this.coversDir]) {
        let entries
        try {
          entries = await fs.readdir(dir, { withFileTypes: true })
        } catch (err) {
          if (isErrnoCode(err, 'ENOENT')) continue
          throw err
        }
        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.endsWith('.part')) continue
          try {
            await fs.unlink(path.join(dir, entry.name))
            removed++
          } catch (err) {
            if (!isErrnoCode(err, 'ENOENT')) throw err
          }
        }
      }
      return removed
    })
  }

  async getFreeDiskBytes(): Promise<number> {
    const stats = await fs.statfs(this.rootDir)
    return Number(stats.bavail) * Number(stats.bsize)
  }

  getActiveAccounts(): string[] {
    return [...this.activeAccounts]
  }

  setAccountHasPendingTasks(accountScope: string, active: boolean): Promise<void> {
    this.assertAccountScope(accountScope)
    return this.run(async () => {
      const prev = this.activeAccounts
      const next = new Set(prev)
      if (active) {
        if (prev.has(accountScope)) return
        next.add(accountScope)
      } else {
        if (!prev.has(accountScope)) return
        next.delete(accountScope)
      }
      this.activeAccounts = next
      if (this.refDb) return
      try {
        await this.persistActiveAccounts()
      } catch (err) {
        this.activeAccounts = prev
        throw err
      }
    })
  }
}
