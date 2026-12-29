import { workers } from '../worker'
import { extensionEvent } from './event'
import { initListProvider as initOnlineListProvider } from './onlineListProvider'
import { extensionState } from './state'

const initState = async () => {
  extensionState.resources = await workers.extensionService.getResourceList()
}

let inited = false

export const initExtensionModule = async () => {
  if (!inited) {
    inited = true
    await initOnlineListProvider()
    extensionEvent.on('extensionEvent', (event) => {
      if (event.action != 'resourceUpdated') return
      extensionState.resources = event.data
    })
  }
  await initState()
}

export { extensionEvent, extensionState }

export { syncList as syncOnlineUserList, syncAllList as syncAllOnlineUserList } from './onlineListProvider'
