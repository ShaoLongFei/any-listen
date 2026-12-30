import { createSharedHostModules } from '@any-listen/host-core/modules'

import { webHostAdapter } from './hostAdapter'
import defaultHotKey from './modules/hotKey/config/defaultHotKey'

export const sharedHostModules = createSharedHostModules(webHostAdapter, {
  defaultHotKey,
})
