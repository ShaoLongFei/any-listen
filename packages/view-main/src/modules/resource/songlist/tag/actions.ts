import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'
import { songlistTags } from '@/shared/ipc/resource'

const TAGS_CACHE_MAX_ENTRIES = 30
const TAGS_CACHE_TTL_MS = 60 * 60_000

const tagsCache = createClientResourceCache<Koda.IPCExtension.SonglistTagResult>({
  name: 'resource:songlist:tags',
  maxEntries: TAGS_CACHE_MAX_ENTRIES,
  ttlMs: TAGS_CACHE_TTL_MS,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

const buildTagsKey = (extId: string, source: string): string => buildCacheKey([extId, source])

export const resetTags = (extId: string, source: string): void => {
  tagsCache.delete(buildTagsKey(extId, source))
}

export const resetAllTags = (): void => {
  tagsCache.clear()
}

export const getData = (extensionId: string, source: string): Promise<Koda.IPCExtension.SonglistTagResult> => {
  return tagsCache.getOrFetch(buildTagsKey(extensionId, source), () =>
    songlistTags({ extensionId, source })
  )
}
