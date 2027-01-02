import { extensionEvent } from '@/modules/extension/store/event'
import { extensionState } from '@/modules/extension/store/state'

import { buildCommentSources } from './sourcesCore'

export const useCommentSources = () => {
  const getSources = (): Koda.IPCResource.SourceItem[] => {
    return buildCommentSources(extensionState.resourceList.resources)
  }
  let list = $state.raw(getSources())

  $effect(() => {
    list = getSources()
    return extensionEvent.on('resourceListUpdated', () => {
      list = getSources()
    })
  })

  return {
    get val() {
      return list
    },
  }
}
