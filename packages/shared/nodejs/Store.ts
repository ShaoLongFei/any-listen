import SafeFS from './SafeFS'

export default class Store {
  private store: Record<string, unknown>
  private readonly safeFS: SafeFS

  private writeFile() {
    this.safeFS.writeFile(this.store)
  }

  private readStore(): unknown {
    const data = this.safeFS.readFile()
    return data ? (JSON.parse(data.toString()) as unknown) : {}
  }
  constructor(filePath: string, clearInvalidConfig = false, batch = false) {
    this.safeFS = new SafeFS(filePath, batch)

    let store: unknown
    if (clearInvalidConfig) {
      try {
        store = this.readStore()
      } catch {
        store = {}
      }
    } else store = this.readStore()

    // 文件内容是字面 null 时 JSON.parse 得到 null，typeof 判不出来，放过去首次 get 就 TypeError
    if (store == null || typeof store != 'object') {
      if (clearInvalidConfig) store = {}
      else throw new Error(`parse data error: ${String(store)}`)
    }
    this.store = store as Record<string, unknown>
  }

  get<V>(key: string): V | null {
    return (this.store[key] as V) ?? null
  }

  getAll<V extends object>() {
    return this.store as V
  }

  has(key: string): boolean {
    return key in this.store
  }

  set<V = unknown>(key: string, value: V) {
    this.store[key] = value
    this.writeFile()
  }

  delete(key: string) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete this.store[key]
    this.writeFile()
  }

  override(value: object) {
    this.store = value as Record<string, unknown>
    this.writeFile()
  }
}
