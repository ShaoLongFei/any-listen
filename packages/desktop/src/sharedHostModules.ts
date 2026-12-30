import { createSharedHostModules } from '@any-listen/host-core/modules'

import { desktopHostAdapter } from './hostAdapter'
import defaultHotKey from './modules/hotKey/config/defaultHotKey'

export const sharedHostModules = createSharedHostModules(desktopHostAdapter, {
  defaultHotKey,
})
