import { initDislikeList } from '@any-listen/app/modules/dislikeList'
import { initDownloadModule } from '@any-listen/app/modules/download'
import { initAppLog, logs } from '@any-listen/app/modules/logs'
import { joinPath } from '@any-listen/nodejs'

import { appState } from '@/app'
import { sharedHostModules } from '@/sharedHostModules'
import { workers } from '@/worker'

import { initAppMenu } from './appMenu'
import { initHotKey } from './hotKey'
import { initProxyServer } from './proxyServer'
import { initTheme } from './theme'
import { initTray } from './tray'

export const initModules = async () => {
  await Promise.all([
    initHotKey(),
    sharedHostModules.player.initPlayer(),
    initTheme(),
    initDislikeList(workers.dbService),
    sharedHostModules.musicList.initMusicList(),
    initAppMenu(),
    initTray(),
    sharedHostModules.extension.initExtension(),
    sharedHostModules.resources.initResources(),
    initProxyServer(),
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
