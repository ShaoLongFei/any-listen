import type { Params } from '@/plugins/routes'

const searchActions = { musicSearch: 'music', songlistSearch: 'songlist', albumSearch: 'album' } as const
export type SearchType = (typeof searchActions)[keyof typeof searchActions]

export function catalogViews(resources: Partial<Record<string, readonly unknown[]>>) {
  const views = (['search', 'songlist', 'topSongs', 'album'] as const).filter(view =>
    view === 'search' ? Object.keys(searchActions).some(action => resources[action]?.length) : resources[view]?.length
  )
  return views
}

export function activeCatalogView(resources: Partial<Record<string, readonly unknown[]>>, requested: string) {
  const views = catalogViews(resources)
  return views.find(view => view === requested) ?? views[0]
}

export function searchCatalog<T extends { sId: string }>(resources: Partial<Record<string, readonly T[]>>) {
  const providers = new Map<string, { source: T; types: SearchType[] }>()
  // A catalog-only provider stays selected when entering search, even if it cannot search.
  for (const action of [...Object.keys(searchActions), 'singerSearch', 'songlist', 'topSongs']) {
    for (const source of resources[action] ?? []) {
      const provider = providers.get(source.sId) ?? { source, types: [] as SearchType[] }
      const type = searchActions[action as keyof typeof searchActions]
      if (type && !provider.types.includes(type)) provider.types.push(type)
      providers.set(source.sId, provider)
    }
  }
  return [...providers.values()]
}

export function searchParams(previous: Params, text: string): Params {
  const source = previous.sid || previous.s
  return { t: 'search', ...(source ? { s: source } : {}), ...(previous.t === 'search' && previous.qt ? { qt: previous.qt } : {}), ...(text ? { q: text } : {}) }
}

// Only the most recently opened catalog detail needs an in-memory scroll bookmark.
let bookmark: { key: string; top: number } | undefined
const scrollKey = (q: Params) => JSON.stringify([q.t, q.qt, q.q, q.s, q.st, q.tg, q.p])
export const catalogScroll = {
  save(q: Params, top: number) { bookmark = { key: scrollKey(q), top } },
  read(q: Params) { return bookmark?.key === scrollKey(q) ? bookmark.top : 0 },
}

export function resultState(query: string, loading: boolean, error: boolean, count: number) {
  if (!query.trim()) return 'idle'
  if (loading) return 'loading'
  if (error) return 'error'
  return count ? 'ready' : 'empty'
}

export function latestRequest() {
  let version = 0
  return () => {
    const request = ++version
    return () => request === version
  }
}
