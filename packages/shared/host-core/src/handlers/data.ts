import { DATA_KEYS, STORE_NAMES } from '@koda/common/constants'

import type { HostAdapter } from '../adapter'

export function createExposeData<TSession>(host: HostAdapter<TSession>) {
  return {
    async getLastStartInfo(_session: TSession) {
      return host.stores.getStore(STORE_NAMES.DATA).get<Koda.LastStartInfo>(DATA_KEYS.lastStartInfo)
    },
    async saveLastStartInfo(_session: TSession) {
      host.stores.getStore(STORE_NAMES.DATA).set<Koda.LastStartInfo>(DATA_KEYS.lastStartInfo, {
        version: host.getAppInfo().version.version,
        time: Date.now(),
      })
    },
    async getListPrevSelectId(_session: TSession) {
      return host.stores.getStore(STORE_NAMES.DATA).get<string>(DATA_KEYS.listPrevSelectId)
    },
    async saveListPrevSelectId(_session: TSession, id: string) {
      host.stores.getStore(STORE_NAMES.DATA).set(DATA_KEYS.listPrevSelectId, id)
    },
    async getSearchHistoryList(_session: TSession) {
      return host.stores.getStore(STORE_NAMES.DATA).get<Koda.List.SearchHistoryList>(DATA_KEYS.searchHistoryList)
    },
    async saveSearchHistoryList(_session: TSession, list: Koda.List.SearchHistoryList) {
      host.stores.getStore(STORE_NAMES.DATA).set(DATA_KEYS.searchHistoryList, list)
    },
  }
}
