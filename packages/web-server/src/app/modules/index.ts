import { initDislikeList } from '@koda/app/modules/dislikeList'
import { initDownloadModule } from '@koda/app/modules/download'
import { initAppLog, logs } from '@koda/app/modules/logs'
import { initProxyServer } from '@koda/app/modules/proxyServer'
import { API_PREFIX, PROXY_SERVER_PATH } from '@koda/common/constants'
import { joinPath } from '@koda/nodejs'

import { appState } from '../app'
import { sharedHostModules } from '../sharedHostModules'
import { workers } from '../worker'
import { initHotKey } from './hotKey'
import { initTheme } from './theme'

export const initModules = async () => {
  await Promise.all([
    initHotKey(),
    sharedHostModules.player.initPlayer(),
    initTheme(),
    initDislikeList(workers.dbService),
    sharedHostModules.musicList.initMusicList(),
    sharedHostModules.extension.initExtension(),
    sharedHostModules.resources.initResources(),
    initProxyServer(
      import.meta.env.DEV ? 'http://localhost:9500' : '.',
      `${API_PREFIX}${PROXY_SERVER_PATH}`,
      appState.cacheDataPath
    ),
    sharedHostModules.command.initCommand(),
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
}
