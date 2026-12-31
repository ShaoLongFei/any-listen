import { createSharedHostModules } from '@koda/host-core/modules'

import { webHostAdapter } from './hostAdapter'
import defaultHotKey from './modules/hotKey/config/defaultHotKey'

export const sharedHostModules = createSharedHostModules(webHostAdapter, {
  defaultHotKey,
})
