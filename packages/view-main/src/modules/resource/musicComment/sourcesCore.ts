import { getSourceId } from '@koda/common/tools'

export interface CommentResourceMap {
  musicComment?: ReadonlyArray<Omit<Koda.IPCResource.SourceItem, 'sId'>>
  musicSearch?: ReadonlyArray<Omit<Koda.IPCResource.SourceItem, 'sId'>>
}

/**
 * Build comment source descriptors from `musicComment` entries so each item retains
 * the `extensionId` of the extension that actually provides `musicComment`, including
 * comment-only sources that do not also register `musicSearch`.
 */
export const buildCommentSources = (resources: CommentResourceMap): Koda.IPCResource.SourceItem[] => {
  const commentSources = resources.musicComment ?? []
  const seen = new Set<string>()
  const out: Koda.IPCResource.SourceItem[] = []
  for (const s of commentSources) {
    const sId = getSourceId(s)
    if (seen.has(sId)) continue
    seen.add(sId)
    out.push({
      ...s,
      sId,
    })
  }
  return out
}

/**
 * Resolve the `extensionId` to use for cross-platform `findMusic` lookups when loading
 * comments for a track on a different platform than `commentSource.id`.
 * Prefers a `musicSearch` provider from the same extension, then any `musicSearch`
 * provider matching `commentSource.id`, or `null` if no search provider exists.
 */
export const resolveCommentSearchExtensionId = (
  commentSource: Pick<Koda.IPCResource.SourceItem, 'extensionId' | 'id'>,
  searchSources: ReadonlyArray<Pick<Koda.IPCResource.SourceItem, 'extensionId' | 'id'>>
): string | null => {
  const sameExt = searchSources.find(
    (s) => s.id === commentSource.id && s.extensionId === commentSource.extensionId
  )
  if (sameExt) return sameExt.extensionId
  const anyExt = searchSources.find((s) => s.id === commentSource.id)
  return anyExt ? anyExt.extensionId : null
}
