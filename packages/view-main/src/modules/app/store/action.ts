import {
  buildScrollRouteForOrigin,
  inferQueueOriginFromLegacy,
  type QueueOrigin,
} from '@/modules/player/store/queueOrigin'
import { playerState } from '@/modules/player/store/state'
import { buildQueryParams, getLocation, push } from '@/plugins/routes'
import { MAX_RECENT_COMMANDS_ITEMS, readBrowserStorage, writeBrowserStorage } from '@/shared/storage/browserStorage'
import { searchTypeMap } from '@/views/Online/Search/shared.svelte'
import { getSourceId, urlParamKeyMap } from '@/views/Online/shared.svelte'

import { appEvent } from './event'

export const sendConnected = () => {
  appEvent.connected()
}

export const sendDesconnected = () => {
  appEvent.desconnected()
}

export const sendConnectFailed = (message: string) => {
  appEvent.connectFailed(message)
}

export const sendRelease = () => {
  appEvent.release()
}

export const scrollListToOrigin = (origin: QueueOrigin, musicInfo: Koda.Music.MusicInfo) => {
  const target = buildScrollRouteForOrigin(origin, musicInfo, {
    buildQueryParams,
    urlParamKeys: {
      type: urlParamKeyMap.type,
      source: urlParamKeyMap.source,
      queryType: urlParamKeyMap.queryType,
      query: urlParamKeyMap.query,
      page: urlParamKeyMap.page,
    },
    musicSearchType: searchTypeMap.musicSearch,
    formatSourceId: getSourceId,
  })
  if (!target) return

  const loc = getLocation()
  if (target.exactPathMatch) {
    if (loc.rawLocation == target.path) {
      appEvent.scrollListTo(target.listId, target.musicId)
    } else {
      void push(target.path)
    }
    return
  }

  if (loc.location.startsWith(target.base) && loc.query.id == target.listId) {
    appEvent.scrollListTo(target.listId, target.musicId)
  } else {
    void push(target.path)
  }
}

export const scrollListTo = (
  listId: string,
  source: Koda.Player.SourceType,
  musicInfo: Koda.Music.MusicInfo,
  explicitOrigin?: QueueOrigin | null
) => {
  const origin =
    explicitOrigin ??
    (playerState.queueOrigin &&
    playerState.playInfo.listId === listId &&
    playerState.playInfo.source === source
      ? playerState.queueOrigin
      : inferQueueOriginFromLegacy(listId, source))
  scrollListToOrigin(origin, musicInfo)
}

export {
  setFullScreen,
  setAppInfo,
  setRootOffset,
  setWorkerInitPromise,
} from './commit'

export { getLoginDevices, getAppInfo, getSetting, removeLoginDevice, sendInitedEvent, setSetting } from '@/shared/ipc/app'

let lastUsedCommands: string[] | undefined
export const getLastUsedCommands = (): string[] => {
  if (lastUsedCommands) return lastUsedCommands
  lastUsedCommands = readBrowserStorage('recent-commands')
  return lastUsedCommands
}
export const setLastUsedCommand = (command: string) => {
  const commands = getLastUsedCommands()
  const index = commands.indexOf(command)
  if (index !== -1) {
    commands.splice(index, 1)
  }
  commands.unshift(command)
  if (commands.length > MAX_RECENT_COMMANDS_ITEMS) {
    commands.pop()
  }
  lastUsedCommands = commands
  writeBrowserStorage('recent-commands', commands)
}
