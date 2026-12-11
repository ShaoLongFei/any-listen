import { getLocation, push, replace, type Params } from '@/plugins/routes'
import { urlParamKeyMap } from '@/views/Online/shared.svelte'

import { searchParams } from '@/views/Online/catalog'

const historys: Array<[string, Params]> = []
export const setLastHistory = (path: string, query: Params) => {
  const last = historys[historys.length - 1] as [string, Params] | undefined
  if (last) {
    if (path == '/online') {
      if (query[urlParamKeyMap.type] == last[1][urlParamKeyMap.type]) {
        last[0] = path
        last[1] = query
        return
      }
    } else if (path === last[0] && query.id === last[1].id && (query.sid ?? query.s) === (last[1].sid ?? last[1].s)) {
      last[1] = query
      return
    }
  }
  historys.push([path, query])
}
export const pushRoute = (path: string, query: Params) => {
  historys.push([path, query])
  void push(path, query)
}
export const replaceRoute = (path: string, query: Params) => {
  const last = historys[historys.length - 1] as [string, Params] | undefined
  if (last) {
    last[0] = path
    last[1] = query
  } else {
    historys.push([path, query])
  }
  void replace(path, query)
}

export const back = () => {
  const loc = getLocation()
  if (loc.location.startsWith('/online')) {
    const last = historys.pop()
    if (last && historys.length) {
      const current = historys[historys.length - 1]
      void replace(current[0], current[1])
      return
    }
    void replace('/online')
  } else {
    if (historys.length) {
      const current = historys[historys.length - 1]
      void replace(current[0], current[1])
      return
    }
    void replace('/online')
  }
}

export const toOnlineSearch = async (text?: string) => {
  const loc = getLocation()
  const last = historys.at(-1)
  const online = loc.location.startsWith('/online')
  if (text != null) {
    const params = searchParams(online ? loc.query : last?.[1] ?? {}, text)
    // Keep a catalog or detail entry intact so the resource back button can restore it.
    if (loc.location === '/online' && loc.query.t === 'search') await replace('/online', params)
    else await push('/online', params)
  } else if (!online) {
    await push(last?.[0] ?? '/online', last?.[1])
  }
}
