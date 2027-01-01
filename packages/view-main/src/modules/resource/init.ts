import { onRelease } from '@/modules/app/shared'
import { appEvent } from '@/modules/app/store/event'
import { extensionEvent } from '@/modules/extension/store/event'
import { settingEvent } from '@/modules/setting/store/event'
import { cacheRegistry } from '@/shared/cache/clientResourceCache'
import { purgeLegacyBrowserStorage } from '@/shared/storage/browserStorage'

export const initResource = () => {
  purgeLegacyBrowserStorage()

  settingEvent.on('updated', (keys) => {
    if (!keys.includes('common.langId')) return
    cacheRegistry.clearOnLangChange()
  })

  appEvent.on('localeChanged', () => {
    cacheRegistry.clearOnLangChange()
  })

  extensionEvent.on('listChanged', () => {
    cacheRegistry.clearOnExtChange()
  })

  extensionEvent.on('resourceListUpdated', () => {
    cacheRegistry.clearOnExtChange()
  })

  onRelease(() => {
    cacheRegistry.clearOnRelease()
  })
}
