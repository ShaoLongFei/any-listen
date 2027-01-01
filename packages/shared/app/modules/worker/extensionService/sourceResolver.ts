import { allowedUrl, buildExtSourceId } from '../../resources/utils'
import { getBuiltInSourceEngine, SOURCE_ENGINE_EXTENSION_ID } from '../../sources'
import { isBundledLoader } from './bundledLoader'
import type { InternalSourceScriptDescriptor } from './internalExtension/extensions/type'
import { internalExtensionContextState } from './internalExtension/state'
import { extensionState } from './state'
import { executeCommand, resourceAction } from './vm/hostContext/preloadFuncs'

export interface MusicUrlSourceCandidate {
  scriptId: string
  sourceScriptId?: string
  extensionId: string
  sourceId: string
  extensionVersion: string
  name: string
  qualities?: string[]
}

const getInternalSourceProvider = (extId: string) =>
  internalExtensionContextState.contexts.get(extId)?.context.sourceProvider ?? null

export async function getEnabledMusicUrlCandidates(): Promise<MusicUrlSourceCandidate[]> {
  const candidates: MusicUrlSourceCandidate[] = []
  for (const ext of extensionState.extensions) {
    if (!ext.loaded || !ext.enabled) continue
    const resources = (extensionState.resourceList.resources.musicUrl ?? []).filter((r) => r.extensionId === ext.id)
    let scripts: InternalSourceScriptDescriptor[] | null = null
    const internalProvider = getInternalSourceProvider(ext.id)
    if (internalProvider) {
      scripts = await internalProvider.enumerate()
    } else if (ext.internal && ext.id === SOURCE_ENGINE_EXTENSION_ID) {
      scripts = await getBuiltInSourceEngine().enumerate()
    } else if (isBundledLoader(ext)) {
      scripts = (await executeCommand(ext.id, 'enumerate', [])) as InternalSourceScriptDescriptor[]
    }
    for (const resource of resources) {
      const base = {
        extensionId: ext.id,
        sourceId: resource.id,
        extensionVersion: ext.version,
        name: resource.name,
        scriptId: buildExtSourceId(ext.id, resource.id),
      }
      if (!scripts) {
        candidates.push(base)
      } else {
        for (const script of scripts) {
          if (!script.sources[resource.id]?.length) continue
          candidates.push({
            ...base,
            scriptId: `${base.scriptId}:${encodeURIComponent(script.id)}`,
            sourceScriptId: script.id,
            name: script.name,
            qualities: script.sources[resource.id],
          })
        }
      }
    }
  }
  return candidates
}

export async function resolveMusicUrlByScriptId(params: {
  scriptId: string
  musicInfo: Koda.Music.MusicInfoOnline
  quality?: Koda.Music.Quality
  type?: Koda.Music.FileType
  signal?: AbortSignal
}): Promise<Koda.IPCExtension.MusicUrlInfo & { rawUrl: string; scriptId: string }> {
  params.signal?.throwIfAborted()
  const candidate = (await getEnabledMusicUrlCandidates()).find(
    (c) => c.scriptId === params.scriptId && c.sourceId === params.musicInfo.meta.source
  )
  if (!candidate) throw new Error(`Music URL source not found or disabled: ${params.scriptId}`)
  let result: Koda.IPCExtension.MusicUrlInfo
  if (candidate.sourceScriptId) {
    const internalProvider = getInternalSourceProvider(candidate.extensionId)
    const ext = extensionState.extensions.find((e) => e.id === candidate.extensionId)
    if (internalProvider) {
      result = await internalProvider.resolve(
        candidate.sourceScriptId,
        params.musicInfo,
        params.quality ?? '128k'
      )
    } else if (ext?.internal && ext.id === SOURCE_ENGINE_EXTENSION_ID) {
      const resolved = await getBuiltInSourceEngine().resolve(
        candidate.sourceScriptId,
        params.musicInfo,
        params.quality ?? '128k'
      )
      result = { url: resolved.url, quality: resolved.quality as Koda.Music.Quality }
    } else {
      result = (await executeCommand(candidate.extensionId, 'resolve', [
        candidate.sourceScriptId,
        params.musicInfo,
        params.quality ?? '128k',
      ])) as Koda.IPCExtension.MusicUrlInfo
    }
  } else {
    const context = internalExtensionContextState.contexts.get(candidate.extensionId)
    const request = {
      extensionId: candidate.extensionId,
      source: candidate.sourceId,
      musicInfo: params.musicInfo,
      quality: params.quality,
      type: params.type,
    }
    result = context ? await context.context.resourceAction!('musicUrl', request) : await resourceAction('musicUrl', request)
  }
  params.signal?.throwIfAborted()
  if (
    !result ||
    typeof result.url !== 'string' ||
    (candidate.sourceScriptId && !/^https?:\/\//i.test(result.url)) ||
    !allowedUrl(result.url)
  ) {
    throw new Error(`Music URL source returned a disallowed URL: ${params.scriptId}`)
  }
  return { ...result, rawUrl: result.url, scriptId: params.scriptId }
}
