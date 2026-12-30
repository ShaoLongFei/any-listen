import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

import { resolveTrackLyricKey } from './downloadHelpers'
import { buildCoverFileKey } from './quality'
import type { DownloadDependencies, FetchedCover } from './types'

export interface EnrichResult {
  adoptedCoverKey: string | null
  coverUrl: string | null
  fetchedLyric: AnyListen.Music.LyricInfo | null
}

type EnricherDeps = Pick<
  DownloadDependencies,
  'runInScope' | 'db' | 'filePool' | 'resolveCoverUrl' | 'fetchCover' | 'fetchLyric'
>

export interface DownloadEnricherOptions {
  deps: EnricherDeps
  withScopeMutationLock: <T>(scope: string, fn: () => Promise<T> | T) => Promise<T>
  isDisposed: () => boolean
  getDisposeSignal: () => AbortSignal
}

export class DownloadEnricher {
  private readonly deps: EnricherDeps
  private readonly withScopeMutationLock: <T>(scope: string, fn: () => Promise<T> | T) => Promise<T>
  private readonly isDisposed: () => boolean
  private readonly getDisposeSignal: () => AbortSignal

  constructor(opts: DownloadEnricherOptions) {
    this.deps = opts.deps
    this.withScopeMutationLock = opts.withScopeMutationLock
    this.isDisposed = opts.isDisposed
    this.getDisposeSignal = opts.getDisposeSignal
  }

  private isAborted(signal: AbortSignal): boolean {
    return signal.aborted || this.isDisposed()
  }

  async fetchCoverAndLyric(
    scope: string,
    track: AnyListen.Music.MusicInfo,
    opts: {
      existingCoverUrl?: string | null
      existingCoverFileKey?: string | null
      existingHasLyric?: boolean
      skipCoverIfExistingValid: boolean
      signal: AbortSignal
    }
  ): Promise<EnrichResult> {
    let adoptedCoverKey: string | null = null
    let coverUrl = track.meta.picUrl?.trim() || opts.existingCoverUrl?.trim() || null
    const existingHasCover =
      opts.skipCoverIfExistingValid && opts.existingCoverFileKey
        ? await this.deps.filePool.hasFile('covers', opts.existingCoverFileKey)
        : false

    if (!coverUrl && !existingHasCover && this.deps.resolveCoverUrl && !this.isAborted(opts.signal)) {
      try {
        const resolved = await this.deps.resolveCoverUrl(track, opts.signal)
        if (resolved && resolved.trim()) coverUrl = resolved.trim()
      } catch {
        // Best-effort only
      }
    }

    if (coverUrl && this.deps.fetchCover && !existingHasCover && !this.isAborted(opts.signal)) {
      let coverPart: string | null = null
      try {
        const fetched: FetchedCover | null = await this.deps.fetchCover(coverUrl, opts.signal)
        if (fetched && fetched.bytes.byteLength > 0 && !this.isAborted(opts.signal)) {
          coverPart = path.join(this.deps.filePool.rootDir, `${randomUUID()}.part`)
          await fs.writeFile(coverPart, fetched.bytes)
          if (this.isAborted(opts.signal)) {
            await fs.unlink(coverPart).catch(() => {})
            coverPart = null
          } else {
            const coverKey = buildCoverFileKey(coverUrl, fetched.ext)
            const adoptedCover = await this.deps.filePool.adoptFromTemp('covers', coverPart, coverKey, scope)
            coverPart = null
            adoptedCoverKey = adoptedCover.fileKey
          }
        }
      } catch {
        if (coverPart) await fs.unlink(coverPart).catch(() => {})
      }
    }

    let fetchedLyric: AnyListen.Music.LyricInfo | null = null
    if (this.deps.fetchLyric && !opts.existingHasLyric && !this.isAborted(opts.signal)) {
      try {
        const lyric = await this.deps.fetchLyric(track)
        if (lyric && lyric.lyric.trim().length > 0 && !this.isAborted(opts.signal)) {
          fetchedLyric = lyric
        }
      } catch {
        // Best-effort only
      }
    }

    return { adoptedCoverKey, coverUrl, fetchedLyric }
  }

  async backfillCoverAndLyric(
    scope: string,
    trackKey: string,
    track: AnyListen.Music.MusicInfo
  ): Promise<void> {
    const signal = this.getDisposeSignal()
    if (this.isAborted(signal)) return
    const existing = await this.deps.runInScope(scope, () => this.deps.db.dlGetTrack(trackKey))
    if (!existing || this.isAborted(signal)) return

    const { adoptedCoverKey, coverUrl, fetchedLyric } = await this.fetchCoverAndLyric(scope, track, {
      existingCoverUrl: existing.coverUrl,
      existingCoverFileKey: existing.coverFileKey,
      existingHasLyric: existing.hasLyric,
      skipCoverIfExistingValid: true,
      signal,
    })

    if (this.isAborted(signal)) {
      if (adoptedCoverKey && adoptedCoverKey !== existing.coverFileKey) {
        await this.deps.filePool.release('covers', adoptedCoverKey, scope).catch(() => {})
      }
      return
    }

    if (!adoptedCoverKey && !fetchedLyric) return

    const releaseCovers: string[] = []
    await this.withScopeMutationLock(scope, async () => {
      const current = await this.deps.db.dlGetTrack(trackKey)
      if (!current || this.isAborted(signal)) {
        if (adoptedCoverKey && adoptedCoverKey !== current?.coverFileKey) {
          releaseCovers.push(adoptedCoverKey)
        }
        return
      }
      if (fetchedLyric && !current.hasLyric) {
        await this.deps.db.saveDownloadedLyric(resolveTrackLyricKey(track, trackKey), fetchedLyric)
      }
      const nextCoverKey = adoptedCoverKey ?? current.coverFileKey ?? null
      const replaced = await this.deps.db.dlUpsertTrack({
        ...current,
        coverFileKey: nextCoverKey,
        coverUrl: coverUrl ?? current.coverUrl ?? null,
        hasLyric: Boolean(fetchedLyric) || current.hasLyric,
        updatedAt: Date.now(),
      })
      if (replaced.coverFileKey && replaced.coverFileKey !== nextCoverKey) {
        releaseCovers.push(replaced.coverFileKey)
      }
    })

    for (const key of releaseCovers) {
      await this.deps.filePool.release('covers', key, scope).catch(() => {})
    }
  }
}
