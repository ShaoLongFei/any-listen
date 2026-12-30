// import { initDielikeList } from './dislikeList'
import { initDislikeList } from '@any-listen/app/modules/dislikeList'
import { initDownloadModule } from '@any-listen/app/modules/download'
import { initAppLog, logs } from '@any-listen/app/modules/logs'
import { initProxyServer } from '@any-listen/app/modules/proxyServer'
import { API_PREFIX, PROXY_SERVER_PATH } from '@any-listen/common/constants'
import { joinPath } from '@any-listen/nodejs'

import { appState } from '../app'
// import { initUserApi } from './userApi'
import { workers } from '../worker'
import { initCommand } from './command'
import { initExtension } from './extension'
import { initHotKey } from './hotKey'
import { initMusicList } from './musicList'
import { initPlayer } from './player'
import { initResources } from './resources'
import { initTheme } from './theme'

export const initModules = async () => {
  await Promise.all([
    initHotKey(),
    initPlayer(),
    initTheme(),
    initDislikeList(workers.dbService),
    initMusicList(),
    initExtension(),
    initResources(),
    initProxyServer(
      import.meta.env.DEV ? 'http://localhost:9500' : '.',
      `${API_PREFIX}${PROXY_SERVER_PATH}`,
      appState.cacheDataPath
    ),
    initCommand(),
    initAppLog(appState.dataPath),
  ])
  await initDownloadModule({
    downloadsRootDir: joinPath(appState.dataPath, 'downloads'),
    dbService: workers.dbService,
    warn: (message) => logs.App.logcat.warn(message),
    onSyncError: (err) => {
      logs.App.logcat.error('Download playlist sync error', err)
    },
  })
  // initMusicList()
  // initDielikeList()
  // initUserApi()
}
