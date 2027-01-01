export interface CachePolicy {
  readonly name: string
  readonly maxEntries: number
  readonly ttlMs: number
  readonly clearOnRelease?: boolean
  readonly clearOnLangChange?: boolean
  readonly clearOnExtChange?: boolean
}

export interface ResolvedCachePolicy {
  readonly name: string
  readonly maxEntries: number
  readonly ttlMs: number
  readonly clearOnRelease: boolean
  readonly clearOnLangChange: boolean
  readonly clearOnExtChange: boolean
}

export interface CacheStats {
  readonly name: string
  readonly size: number
  readonly inFlight: number
  readonly maxEntries: number
  readonly ttlMs: number
  readonly hits: number
  readonly misses: number
  readonly dedupHits: number
  readonly evictions: number
  readonly expirations: number
}

export interface ClientResourceCacheOptions {
  /** Clock function returning epoch ms. Injectable for deterministic testing. */
  readonly now?: () => number
  /** Whether to auto-register in the global `cacheRegistry`. Defaults to `true`. */
  readonly register?: boolean
}

interface CacheEntry<T> {
  readonly value: T
  readonly expiresAt: number
}

interface InFlightEntry<T> {
  readonly promise: Promise<T>
  cancelled: boolean
}

export interface ManagedCache {
  readonly policy: ResolvedCachePolicy
  clear(): void
  getStats(): CacheStats
}

const serializeKeyPart = (value: unknown): string => {
  if (value === null) return 'null'
  switch (typeof value) {
    case 'undefined':
      return 'undef'
    case 'string':
      return `s:${JSON.stringify(value)}`
    case 'number':
      if (Number.isNaN(value)) return 'n:NaN'
      if (!Number.isFinite(value)) return value > 0 ? 'n:Inf' : 'n:-Inf'
      return `n:${Object.is(value, -0) ? '0' : String(value)}`
    case 'boolean':
      return value ? 'b:1' : 'b:0'
    case 'bigint':
      return `bi:${value.toString()}`
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map(serializeKeyPart).join(',')}]`
      }
      if (value instanceof Date) {
        return `d:${Number.isNaN(value.getTime()) ? 'NaN' : value.toISOString()}`
      }
      const record = value as Record<string, unknown>
      const keys = Object.keys(record).sort()
      const entries = keys.map((k) => `${JSON.stringify(k)}:${serializeKeyPart(record[k])}`)
      return `{${entries.join(',')}}`
    }
    default:
      return `other:${JSON.stringify(String(value))}`
  }
}

/**
 * Canonical, collision-free tuple key serializer.
 * Distinguishes types (`1` vs `"1"`, `null` vs `undefined`), escapes all delimiters,
 * and sorts object keys deterministically.
 */
export const buildCacheKey = (parts: readonly unknown[]): string => {
  return `[${parts.map(serializeKeyPart).join(',')}]`
}

/**
 * Tests whether `key` (produced by `buildCacheKey`) starts with the exact tuple `prefixParts`.
 * Safe against partial token overlap (e.g. `"src1"` never matches `"src10"`).
 */
export const matchesCacheKeyPrefix = (key: string, prefixParts: readonly unknown[]): boolean => {
  if (prefixParts.length === 0) return true
  const exact = buildCacheKey(prefixParts)
  if (key === exact) return true
  const prefix = `${exact.slice(0, -1)},`
  return key.startsWith(prefix)
}

const resolvePolicy = (policy: CachePolicy): ResolvedCachePolicy => ({
  name: policy.name,
  maxEntries: Math.max(0, Math.floor(policy.maxEntries)),
  ttlMs: policy.ttlMs,
  clearOnRelease: policy.clearOnRelease ?? true,
  clearOnLangChange: policy.clearOnLangChange ?? false,
  clearOnExtChange: policy.clearOnExtChange ?? false,
})

const computeExpiresAt = (nowMs: number, ttlMs: number): number => {
  if (ttlMs > 0 && Number.isFinite(ttlMs)) {
    return nowMs + ttlMs
  }
  return Number.POSITIVE_INFINITY
}

class ClientCacheRegistry {
  private readonly caches = new Set<ManagedCache>()

  register(cache: ManagedCache): () => void {
    this.caches.add(cache)
    return () => {
      this.caches.delete(cache)
    }
  }

  unregister(cache: ManagedCache): void {
    this.caches.delete(cache)
  }

  clearAll(): void {
    for (const cache of this.caches) {
      cache.clear()
    }
  }

  clearOnRelease(): void {
    for (const cache of this.caches) {
      if (cache.policy.clearOnRelease) {
        cache.clear()
      }
    }
  }

  clearOnLangChange(): void {
    for (const cache of this.caches) {
      if (cache.policy.clearOnLangChange) {
        cache.clear()
      }
    }
  }

  clearOnExtChange(): void {
    for (const cache of this.caches) {
      if (cache.policy.clearOnExtChange) {
        cache.clear()
      }
    }
  }

  getStats(): CacheStats[] {
    const stats: CacheStats[] = []
    for (const cache of this.caches) {
      stats.push(cache.getStats())
    }
    return stats
  }
}

export const cacheRegistry = new ClientCacheRegistry()

export class ClientResourceCache<T> implements ManagedCache {
  readonly policy: ResolvedCachePolicy

  private readonly entries = new Map<string, CacheEntry<T>>()
  private readonly inFlight = new Map<string, InFlightEntry<T>>()
  private readonly now: () => number
  private readonly registered: boolean
  private generation = 0

  private hits = 0
  private misses = 0
  private dedupHits = 0
  private evictions = 0
  private expirations = 0

  constructor(policy: CachePolicy, options: ClientResourceCacheOptions = {}) {
    this.policy = resolvePolicy(policy)
    this.now = options.now ?? Date.now
    this.registered = options.register ?? true
    if (this.registered) {
      cacheRegistry.register(this)
    }
  }

  get size(): number {
    return this.entries.size
  }

  private lookup(key: string, touch: boolean): { readonly hit: true; readonly value: T } | { readonly hit: false } {
    const entry = this.entries.get(key)
    if (!entry) return { hit: false }

    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key)
      this.expirations += 1
      return { hit: false }
    }

    if (touch) {
      this.entries.delete(key)
      this.entries.set(key, entry)
    }
    return { hit: true, value: entry.value }
  }

  get(key: string): T | undefined {
    const res = this.lookup(key, true)
    if (res.hit) {
      this.hits += 1
      return res.value
    }
    this.misses += 1
    return undefined
  }

  peek(key: string): T | undefined {
    const res = this.lookup(key, false)
    return res.hit ? res.value : undefined
  }

  has(key: string): boolean {
    return this.lookup(key, false).hit
  }

  set(key: string, value: T, ttlMs?: number): void {
    if (this.policy.maxEntries <= 0) return

    if (this.entries.has(key)) {
      this.entries.delete(key)
    } else {
      while (this.entries.size >= this.policy.maxEntries) {
        const oldestKey = this.entries.keys().next().value
        if (oldestKey === undefined) break
        this.entries.delete(oldestKey)
        this.evictions += 1
      }
    }

    const effectiveTtl = ttlMs ?? this.policy.ttlMs
    this.entries.set(key, {
      value,
      expiresAt: computeExpiresAt(this.now(), effectiveTtl),
    })
  }

  getInFlight(key: string): Promise<T> | undefined {
    return this.inFlight.get(key)?.promise
  }

  getOrFetch(key: string, fetcher: () => Promise<T>, options?: { readonly ttlMs?: number }): Promise<T> {
    const cached = this.lookup(key, true)
    if (cached.hit) {
      this.hits += 1
      return Promise.resolve(cached.value)
    }

    const active = this.inFlight.get(key)
    if (active) {
      this.dedupHits += 1
      return active.promise
    }

    this.misses += 1
    const gen = this.generation

    let rawPromise: Promise<T>
    try {
      rawPromise = Promise.resolve(fetcher())
    } catch (error: unknown) {
      return Promise.reject(error)
    }

    let settledEntry: InFlightEntry<T>
    const promise = rawPromise.then(
      (value) => {
        if (this.inFlight.get(key) === settledEntry) {
          this.inFlight.delete(key)
        }
        if (!settledEntry.cancelled && this.generation === gen) {
          this.set(key, value, options?.ttlMs)
        }
        return value
      },
      (error: unknown) => {
        if (this.inFlight.get(key) === settledEntry) {
          this.inFlight.delete(key)
        }
        throw error
      }
    )

    settledEntry = { promise, cancelled: false }
    this.inFlight.set(key, settledEntry)
    return promise
  }

  delete(key: string): boolean {
    const active = this.inFlight.get(key)
    if (active) {
      active.cancelled = true
      this.inFlight.delete(key)
    }
    return this.entries.delete(key)
  }

  deleteKeysWhere(predicate: (key: string) => boolean): number {
    let removed = 0
    for (const key of Array.from(this.entries.keys())) {
      if (predicate(key)) {
        this.entries.delete(key)
        removed += 1
      }
    }
    for (const [key, entry] of Array.from(this.inFlight.entries())) {
      if (predicate(key)) {
        entry.cancelled = true
        this.inFlight.delete(key)
      }
    }
    return removed
  }

  deleteByKeyPrefix(prefixParts: readonly unknown[]): number {
    return this.deleteKeysWhere((key) => matchesCacheKeyPrefix(key, prefixParts))
  }

  pruneExpired(): number {
    const currentNow = this.now()
    let pruned = 0
    for (const [key, entry] of Array.from(this.entries.entries())) {
      if (currentNow >= entry.expiresAt) {
        this.entries.delete(key)
        this.expirations += 1
        pruned += 1
      }
    }
    return pruned
  }

  clear(): void {
    this.generation += 1
    this.entries.clear()
    for (const entry of this.inFlight.values()) {
      entry.cancelled = true
    }
    this.inFlight.clear()
  }

  getStats(): CacheStats {
    return {
      name: this.policy.name,
      size: this.entries.size,
      inFlight: this.inFlight.size,
      maxEntries: this.policy.maxEntries,
      ttlMs: this.policy.ttlMs,
      hits: this.hits,
      misses: this.misses,
      dedupHits: this.dedupHits,
      evictions: this.evictions,
      expirations: this.expirations,
    }
  }

  dispose(): void {
    this.clear()
    if (this.registered) {
      cacheRegistry.unregister(this)
    }
  }
}

export const createClientResourceCache = <T>(
  policy: CachePolicy,
  options?: ClientResourceCacheOptions
): ClientResourceCache<T> => new ClientResourceCache<T>(policy, options)
