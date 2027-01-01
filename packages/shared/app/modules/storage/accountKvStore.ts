export interface KvStoreLike {
  get<V>(key: string): V | null
  getAll<V extends object>(): V
  has(key: string): boolean
  set<V = unknown>(key: string, value: V): void
  delete(key: string): void
  override(value: object): void
}

export interface AccountKvDbBridge {
  kvGetNamespace: (namespace: string) => Promise<Record<string, unknown>>
  kvSet: (namespace: string, key: string, value: unknown) => Promise<void>
  kvDelete: (namespace: string, key: string) => Promise<void>
  kvReplaceNamespace: (namespace: string, entries: Record<string, unknown>) => Promise<void>
}

export interface AccountKvStoreOptions {
  namespace: string
  initialData?: Record<string, unknown>
  runInAccount: <T>(fn: () => Promise<T>) => Promise<T>
  getDb: () => AccountKvDbBridge | null
}

type BoundMutation = { type: 'set'; value: unknown } | { type: 'delete' }

/**
 * Synchronous-read, SQLite-backed `account_kv` store for a single `(accountId, namespace)` pair.
 * Hydrates from `app.db`'s `account_kv` table once `dbService` is online and persists every mutation
 * directly to `account_kv` inside the bound account context.
 *
 * Guarantees:
 * - Concurrent `hydrate()` calls share a single in-flight promise (`hydratePromise`).
 * - Persisted rows in `app.db` are never clobbered by unhydrated pre-bind default writes.
 * - DB writes are serialized per store (`writeChain`) and tracked via `isBusy()` so LRU caches
 *   never evict a store while hydration or persistence is in flight.
 */
export class AccountKvStore implements KvStoreLike {
  private store: Record<string, unknown>
  private readonly namespace: string
  private readonly runInAccount: <T>(fn: () => Promise<T>) => Promise<T>
  private readonly getDb: () => AccountKvDbBridge | null
  private dirty = false
  private hydrated = false
  private hydratePromise: Promise<void> | null = null
  private writeChain: Promise<void> = Promise.resolve()
  private pendingWrites = 0
  private readonly boundMutations = new Map<string, BoundMutation>()

  constructor(options: AccountKvStoreOptions) {
    this.namespace = options.namespace
    this.runInAccount = options.runInAccount
    this.getDb = options.getDb
    this.store = options.initialData ? { ...options.initialData } : {}
  }

  private enqueueWrite(label: string, op: (db: AccountKvDbBridge) => Promise<void>): void {
    const db = this.getDb()
    if (!db) return
    this.pendingWrites++
    this.writeChain = this.writeChain
      .then(async () => {
        try {
          await this.runInAccount(() => op(db))
        } catch (err) {
          console.error(`[account_kv] ${label} failed:`, err)
        } finally {
          this.pendingWrites--
        }
      })
  }

  async hydrate(force = false): Promise<void> {
    if (this.hydrated && !force) return
    if (this.hydratePromise) return this.hydratePromise
    const db = this.getDb()
    if (!db) return

    this.hydratePromise = (async () => {
      try {
        const rows = await this.runInAccount(() => db.kvGetNamespace(this.namespace))
        const hasPersistedRows = Object.keys(rows).length > 0
        if (hasPersistedRows) {
          // Persisted DB rows always win over unhydrated pre-bind defaults.
          // Only explicit key-level mutations issued after DB bind are replayed on top.
          const merged: Record<string, unknown> = { ...rows }
          for (const [k, mut] of this.boundMutations) {
            if (mut.type === 'set') {
              merged[k] = mut.value
            } else {
              // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
              delete merged[k]
            }
          }
          this.store = merged
          if (this.boundMutations.size > 0) {
            const mutations = [...this.boundMutations.entries()]
            for (const [k, mut] of mutations) {
              if (mut.type === 'set') {
                this.enqueueWrite(`set(${this.namespace}, ${k})`, (activeDb) =>
                  activeDb.kvSet(this.namespace, k, mut.value)
                )
              } else {
                this.enqueueWrite(`delete(${this.namespace}, ${k})`, (activeDb) =>
                  activeDb.kvDelete(this.namespace, k)
                )
              }
            }
          }
        } else if (this.dirty && Object.keys(this.store).length > 0) {
          const snapshot = { ...this.store }
          this.enqueueWrite(`replaceNamespace(${this.namespace})`, (activeDb) =>
            activeDb.kvReplaceNamespace(this.namespace, snapshot)
          )
        }
        this.hydrated = true
        this.dirty = false
        this.boundMutations.clear()
      } finally {
        this.hydratePromise = null
      }
    })()

    return this.hydratePromise
  }

  isHydrated(): boolean {
    return this.hydrated
  }

  isBusy(): boolean {
    return this.hydratePromise !== null || this.pendingWrites > 0
  }

  async flush(): Promise<void> {
    if (this.hydratePromise) {
      await this.hydratePromise
    }
    await this.writeChain
  }

  get<V>(key: string): V | null {
    return (this.store[key] as V) ?? null
  }

  getAll<V extends object>(): V {
    return this.store as V
  }

  has(key: string): boolean {
    return key in this.store
  }

  set<V = unknown>(key: string, value: V): void {
    this.store[key] = value
    this.dirty = true
    const db = this.getDb()
    if (!db) return
    if (!this.hydrated) {
      this.boundMutations.set(key, { type: 'set', value })
      void this.hydrate().catch((err) => {
        console.error(`[account_kv] hydrate(${this.namespace}) failed:`, err)
      })
      return
    }
    this.enqueueWrite(`set(${this.namespace}, ${key})`, (activeDb) =>
      activeDb.kvSet(this.namespace, key, value)
    )
  }

  delete(key: string): void {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.store[key]
    this.dirty = true
    const db = this.getDb()
    if (!db) return
    if (!this.hydrated) {
      this.boundMutations.set(key, { type: 'delete' })
      void this.hydrate().catch((err) => {
        console.error(`[account_kv] hydrate(${this.namespace}) failed:`, err)
      })
      return
    }
    this.enqueueWrite(`delete(${this.namespace}, ${key})`, (activeDb) =>
      activeDb.kvDelete(this.namespace, key)
    )
  }

  override(value: object): void {
    this.store = { ...(value as Record<string, unknown>) }
    this.dirty = true
    const db = this.getDb()
    if (!db) return
    if (!this.hydrated) {
      // Do not clobber persisted rows before hydration completes; if the DB turns out to be
      // empty when hydrate() runs, `this.dirty` will persist this snapshot cleanly.
      return
    }
    const snapshot = { ...this.store }
    this.enqueueWrite(`replaceNamespace(${this.namespace})`, (activeDb) =>
      activeDb.kvReplaceNamespace(this.namespace, snapshot)
    )
  }
}
