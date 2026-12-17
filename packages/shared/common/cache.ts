import { LRUCache } from 'lru-cache'

const DEFAULT_CACHE_TTL_MS = 1000 * 60 * 60 * 24 * 7

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export const createCache = <T extends {}>(options: { max?: number; ttl?: number; updateAgeOnGet?: boolean } = {}) => {
  const ttl = options.ttl ?? DEFAULT_CACHE_TTL_MS
  const cache = new LRUCache<string, T>({
    ...(options.max ? { max: options.max } : { ttlAutopurge: true }),
    ttl,
    updateAgeOnGet: options.updateAgeOnGet,
  })

  return {
    get<V = T>(key: string) {
      return cache.get(key) as V | null
    },

    set(key: string, value: T) {
      return cache.set(key, value)
    },

    has(key: string) {
      return cache.has(key)
    },

    delete(key: string) {
      return cache.delete(key)
    },

    clear() {
      cache.clear()
    },
  }
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export type Cache<T extends {}> = ReturnType<typeof createCache<T>>
