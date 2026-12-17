import { allowedUrl, buildExtSourceId } from '../../resources/utils'
import { getBuiltInSourceEngine, SOURCE_ENGINE_EXTENSION_ID } from '../../sources'
import { isBundledLoader } from './bundledLoader'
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

type Script = { id: string; name: string; sources: Record<string, string[]> }

export async function getEnabledMusicUrlCandidates(): Promise<MusicUrlSourceCandidate[]> {
  const candidates: MusicUrlSourceCandidate[] = []
  for (const ext of extensionState.extensions) {
    if (!ext.loaded || !ext.enabled) continue
    const resources = (extensionState.resourceList.resources.musicUrl ?? []).filter((r) => r.extensionId === ext.id)
    let scripts: Script[] | null = null
    if (ext.internal && ext.id === SOURCE_ENGINE_EXTENSION_ID) {
      scripts = await getBuiltInSourceEngine().enumerate()
    } else if (isBundledLoader(ext)) {
      scripts = (await executeCommand(ext.id, 'enumerate', [])) as Script[]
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
  musicInfo: AnyListen.Music.MusicInfoOnline
  quality?: string
  type?: AnyListen.Music.FileType
  signal?: AbortSignal
}): Promise<AnyListen.IPCExtension.MusicUrlInfo & { rawUrl: string; scriptId: string }> {
  params.signal?.throwIfAborted()
  const candidate = (await getEnabledMusicUrlCandidates()).find(
    (c) => c.scriptId === params.scriptId && c.sourceId === params.musicInfo.meta.source
  )
  if (!candidate) throw new Error(`Music URL source not found or disabled: ${params.scriptId}`)
  let result: AnyListen.IPCExtension.MusicUrlInfo
  if (candidate.sourceScriptId) {
    const ext = extensionState.extensions.find((e) => e.id === candidate.extensionId)
    if (ext?.internal && ext.id === SOURCE_ENGINE_EXTENSION_ID) {
      const resolved = await getBuiltInSourceEngine().resolve(
        candidate.sourceScriptId,
        params.musicInfo,
        params.quality || '128k'
      )
      result = { url: resolved.url, quality: resolved.quality as AnyListen.Music.Quality }
    } else {
      result = (await executeCommand(candidate.extensionId, 'resolve', [
        candidate.sourceScriptId,
        params.musicInfo,
        params.quality || '128k',
      ])) as AnyListen.IPCExtension.MusicUrlInfo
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
