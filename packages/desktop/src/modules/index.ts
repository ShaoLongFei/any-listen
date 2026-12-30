import { initDislikeList } from '@any-listen/app/modules/dislikeList'
import { initDownloadModule } from '@any-listen/app/modules/download'
import { initAppLog, logs } from '@any-listen/app/modules/logs'
import { joinPath } from '@any-listen/nodejs'

import { appState } from '@/app'
// import { initMusicList } from './musicList'
import { workers } from '@/worker'

import { initAppMenu } from './appMenu'
import { initCommand } from './command'
import { initExtension } from './extension'
// import { initDielikeList } from './dislikeList'
import { initHotKey } from './hotKey'
import { initMusicList } from './musicList'
// import { initUserApi } from './userApi'
import { initPlayer } from './player'
import { initProxyServer } from './proxyServer'
import { initResources } from './resources'
import { initTheme } from './theme'
import { initTray } from './tray'

export const initModules = async () => {
  await Promise.all([
    initHotKey(),
    initPlayer(),
    initTheme(),
    initDislikeList(workers.dbService),
    initMusicList(),
    initAppMenu(),
    initTray(),
    initExtension(),
    initResources(),
    initProxyServer(),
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
