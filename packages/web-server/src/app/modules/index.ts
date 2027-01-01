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
      appState.cacheDataPath,
      {
        audioCacheDb: {
          list: () => workers.dbService.cacheAudioList(),
          upsert: (entry) => workers.dbService.cacheAudioUpsert(entry),
          touch: (key, ts) => workers.dbService.cacheAudioTouch(key, ts),
          delete: (key) => workers.dbService.cacheAudioDelete(key),
          deleteMany: (keys) => workers.dbService.cacheAudioDeleteMany(keys),
          clear: () => workers.dbService.cacheAudioClear(),
        },
        trackCacheDb: {
          loadAllMeta: () => workers.dbService.cacheTrackLoadAllMeta(),
          loadAllComments: () => workers.dbService.cacheTrackLoadAllComments(),
          upsertMeta: (row) => workers.dbService.cacheTrackUpsertMeta(row),
          touchMeta: (key, ts) => workers.dbService.cacheTrackTouchMeta(key, ts),
          upsertComments: (row) => workers.dbService.cacheTrackUpsertComments(row),
          deleteTracks: (keys) => workers.dbService.cacheTrackDelete(keys),
          pruneExpired: (cutoff) => workers.dbService.cacheTrackPruneExpired(cutoff),
          clear: () => workers.dbService.cacheTrackClear(),
        },
      }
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
