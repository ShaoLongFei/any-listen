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

/**
 * Synchronous-read, SQLite-backed `account_kv` store for a single `(accountId, namespace)` pair.
 * Hydrates from `app.db`'s `account_kv` table once `dbService` is online and persists every mutation
 * directly to `account_kv` inside the bound account context.
 */
export class AccountKvStore implements KvStoreLike {
  private store: Record<string, unknown>
  private readonly namespace: string
  private readonly runInAccount: <T>(fn: () => Promise<T>) => Promise<T>
  private readonly getDb: () => AccountKvDbBridge | null
  private dirty = false
  private hydrated = false

  constructor(options: AccountKvStoreOptions) {
    this.namespace = options.namespace
    this.runInAccount = options.runInAccount
    this.getDb = options.getDb
    this.store = options.initialData ? { ...options.initialData } : {}
  }

  async hydrate(): Promise<void> {
    const db = this.getDb()
    if (!db) return
    const rows = await this.runInAccount(() => db.kvGetNamespace(this.namespace))
    if (Object.keys(rows).length > 0) {
      // Merge DB state while preserving any writes made before hydration completed.
      this.store = this.dirty ? { ...rows, ...this.store } : { ...rows }
    } else if (this.dirty || Object.keys(this.store).length > 0) {
      await this.runInAccount(() => db.kvReplaceNamespace(this.namespace, this.store))
    }
    this.hydrated = true
    this.dirty = false
  }

  isHydrated(): boolean {
    return this.hydrated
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
    void this.runInAccount(() => db.kvSet(this.namespace, key, value)).catch((err) => {
      console.error(`[account_kv] set(${this.namespace}, ${key}) failed:`, err)
    })
  }

  delete(key: string): void {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.store[key]
    this.dirty = true
    const db = this.getDb()
    if (!db) return
    void this.runInAccount(() => db.kvDelete(this.namespace, key)).catch((err) => {
      console.error(`[account_kv] delete(${this.namespace}, ${key}) failed:`, err)
    })
  }

  override(value: object): void {
    this.store = { ...(value as Record<string, unknown>) }
    this.dirty = true
    const db = this.getDb()
    if (!db) return
    const snapshot = { ...this.store }
    void this.runInAccount(() => db.kvReplaceNamespace(this.namespace, snapshot)).catch((err) => {
      console.error(`[account_kv] replaceNamespace(${this.namespace}) failed:`, err)
    })
  }
}
