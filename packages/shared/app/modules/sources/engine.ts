import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import type { request as rawRequest } from '@any-listen/nodejs/request'

import catalog from '../../../scripts/sourceCatalog/manifest.json'
import { assertValidBoundary, parseUpstreamMusicUrl } from '../../utils/boundarySchemas'
import { createLXScriptSandbox, type LXScriptInfo, type SandboxInstance } from './sandbox'

export interface SourceScriptDescriptor {
  id: string
  name: string
  fileName: string
  sources: Record<string, string[]>
}

export const toLXMusicInfo = (minfo: AnyListen.Music.MusicInfoOnline): Record<string, unknown> => {
  const oInfo: Record<string, unknown> = {
    name: minfo.name,
    singer: minfo.singer,
    source: minfo.meta.source,
    songmid: minfo.meta.musicId,
    interval: minfo.interval,
    albumName: minfo.meta.albumName,
    albumId: minfo.meta.albumId,
    typeUrl: {},
    types: Object.fromEntries(
      (Object.entries(minfo.meta.qualitys ?? {}) as Array<[string, { sizeStr?: string; [key: string]: unknown }]>).map(
        ([key, { sizeStr, ...val }]) => [key, sizeStr == null ? val : { ...val, size: sizeStr }]
      )
    ),
  }

  switch (minfo.meta.source) {
    case 'kg':
      oInfo.hash = minfo.meta.hash
      break
    case 'tx':
      oInfo.strMediaMid = minfo.meta.strMediaMid
      oInfo.albumMid = minfo.meta.albumMid
      oInfo.songId = minfo.meta.songId
      break
    case 'mg':
      oInfo.copyrightId = minfo.meta.copyrightId
      oInfo.lrcUrl = minfo.meta.lrcUrl
      oInfo.mrcUrl = minfo.meta.mrcUrl
      oInfo.trcUrl = minfo.meta.trcUrl
      break
  }
  return oInfo
}

export const resolveLxSourceRoot = (customRoot?: string): string => {
  const baseDir =
    typeof __dirname === 'string'
      ? __dirname
      : typeof import.meta.url === 'string'
        ? path.dirname(fileURLToPath(import.meta.url))
        : process.cwd()
  const candidates = [
    customRoot,
    path.join(baseDir, 'extensions/lxSource'),
    path.join(baseDir, '../public/extensions/lxSource'),
    path.join(baseDir, '../view-main/extensions/lxSource'),
    path.join(baseDir, '../worker/extensionService/internalExtension/extensions/lxSource'),
    path.join(process.cwd(), 'packages/shared/app/modules/worker/extensionService/internalExtension/extensions/lxSource'),
  ].filter((p): p is string => Boolean(p))

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'scripts')) && fs.existsSync(path.join(dir, 'isolate-preload.js'))) {
      return dir
    }
  }
  throw new Error(`Built-in LX source assets not found (searched: ${candidates.join(', ')})`)
}

const QUALITY_ORDER: AnyListen.Music.Quality[] = ['128k', '192k', '320k', 'wav', 'flac', 'flac24bit', 'dolby', 'master']

export interface BuiltInSourceEngineOptions {
  assetsRoot?: string
  sources?: ReadonlyArray<{ id: string; sha256: string }>
  commit?: string
  requestFn?: typeof rawRequest
  log?: { info: (...a: any[]) => void; warn: (...a: any[]) => void; error: (...a: any[]) => void }
  initTimeoutMs?: number
}

export class BuiltInSourceEngine {
  private readonly sandboxes = new Map<string, SandboxInstance>()
  private readonly options: BuiltInSourceEngineOptions
  private initPromise: Promise<void> | null = null

  constructor(options: BuiltInSourceEngineOptions = {}) {
    this.options = options
  }

  async init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.loadAllScripts().catch((err) => {
        this.options.log?.error('[BuiltInSourceEngine] init failed:', err)
        throw err
      })
    }
    return this.initPromise
  }

  private async loadAllScripts(): Promise<void> {
    const root = resolveLxSourceRoot(this.options.assetsRoot)
    const preloadCode = await fs.promises.readFile(path.join(root, 'isolate-preload.js'), 'utf8')
    const scriptsDir = path.join(root, 'scripts')
    const manifestSources = this.options.sources ?? catalog.sources
    const version = this.options.commit ?? catalog.commit
    const initTimeoutMs = this.options.initTimeoutMs ?? 4_000

    await Promise.allSettled(
      manifestSources.map(async ({ id, sha256 }) => {
        if (!/^[a-z0-9-]+$/.test(id)) return
        try {
          const scriptPath = path.join(scriptsDir, `${id}.js`)
          const bytes = await fs.promises.readFile(scriptPath)
          if (sha256) {
            const actual = createHash('sha256').update(bytes).digest('hex')
            if (actual !== sha256) {
              this.options.log?.warn(`[BuiltInSourceEngine] integrity mismatch for script ${id}, skipped`)
              return
            }
          }
          const info: LXScriptInfo = {
            id,
            name: id,
            fileName: `${id}.js`,
            fileDesc: id,
            version,
            author: '',
            description: '',
            homepage: '',
            allowShowUpdateAlert: false,
          }
          const sandbox = await createLXScriptSandbox({
            scriptInfo: info,
            preloadCode,
            scriptCode: bytes.toString('utf8'),
            requestFn: this.options.requestFn,
            log: this.options.log,
          })
          this.sandboxes.set(id, sandbox)
          await sandbox.waitForInit(initTimeoutMs)
        } catch (err) {
          this.options.log?.warn(`[BuiltInSourceEngine] failed to boot script ${id}:`, (err as Error).message)
        }
      })
    )
  }

  async enumerate(): Promise<SourceScriptDescriptor[]> {
    await this.init()
    const list: SourceScriptDescriptor[] = []
    for (const sandbox of this.sandboxes.values()) {
      if (!sandbox.sources || !Object.keys(sandbox.sources).length) continue
      list.push({
        id: sandbox.id,
        name: sandbox.info.name || sandbox.info.fileName,
        fileName: sandbox.info.fileName,
        sources: sandbox.sources,
      })
    }
    return list
  }

  async resolve(
    scriptId: string,
    musicInfo: AnyListen.Music.MusicInfoOnline,
    quality = '128k'
  ): Promise<{ url: string; quality: string }> {
    await this.init()
    const sandbox = this.sandboxes.get(scriptId)
    if (!sandbox || !sandbox.sources) throw new Error(`Built-in source script not ready: ${scriptId}`)
    if (!sandbox.sources[musicInfo.meta.source]?.includes(quality)) {
      throw new Error(`Unsupported quality ${quality} on script ${scriptId} for ${musicInfo.meta.source}`)
    }
    const rawUrl = await sandbox.getMusicUrl(toLXMusicInfo(musicInfo), quality)
    const url = assertValidBoundary('source.resolve', parseUpstreamMusicUrl(rawUrl, { virtualProtocol: '' }))
    return { url, quality }
  }

  async getMusicUrl(
    musicInfo: AnyListen.Music.MusicInfoOnline,
    requestedQuality = '128k'
  ): Promise<{ url: string; quality: string }> {
    await this.init()
    const startIdx = Math.max(0, QUALITY_ORDER.indexOf(requestedQuality as AnyListen.Music.Quality))
    const qualitiesToTry = QUALITY_ORDER.slice(0, startIdx + 1).reverse()
    const tried = new Set<string>()
    let lastError: unknown = new Error('No built-in source script available')

    for (const quality of qualitiesToTry) {
      for (const sandbox of this.sandboxes.values()) {
        if (tried.has(`${sandbox.id}:${quality}`)) continue
        if (!sandbox.sources?.[musicInfo.meta.source]?.includes(quality)) continue
        tried.add(`${sandbox.id}:${quality}`)
        try {
          const rawUrl = await sandbox.getMusicUrl(toLXMusicInfo(musicInfo), quality)
          const parsedUrl = parseUpstreamMusicUrl(rawUrl, { virtualProtocol: '' })
          if (parsedUrl.ok) {
            return { url: parsedUrl.value, quality }
          }
        } catch (err) {
          lastError = err
        }
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError))
  }

  destroy(): void {
    for (const sandbox of this.sandboxes.values()) {
      sandbox.destroy()
    }
    this.sandboxes.clear()
    this.initPromise = null
  }
}
