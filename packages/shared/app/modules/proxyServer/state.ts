import type { WriteStream } from 'node:fs'
import { SharedDownloadCache } from './cache'

import { createCache } from '@any-listen/common/cache'
import type { Options } from '@any-listen/nodejs/request'

export const proxyServerState = {
  proxyHost: '',
  proxyBaseUrl: '',
  cacheDir: '',
  proxyMap: createCache<{
    requestOptions: Options
    url: string
    enabledCache?: boolean
  }>({
    ttl: 1000 * 60 * 60 * 24,
    updateAgeOnGet: true,
  }),
  activeWriteStreams: new Map<string, WriteStream>(),
  /** Shared deduplicated cache for proxy, racing and prefetch consumers. */
  sharedCache: new SharedDownloadCache({ dir: '' }),
  proxyUrlKey: '',
}
