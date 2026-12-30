import { onDislikeAction as defaultOnDislikeAction } from '@any-listen/app/modules/dislikeList'
import { onDownloadStateChanged as defaultOnDownloadStateChanged } from '@any-listen/app/modules/download'
import { extensionEvent as defaultExtensionEvent } from '@any-listen/app/modules/extension'
import { hotKeyEvent as defaultHotKeyEvent } from '@any-listen/app/modules/hotkey'
import { appLogEvent as defaultAppLogEvent } from '@any-listen/app/modules/logs'
import { onMusicListAction as defaultOnMusicListAction } from '@any-listen/app/modules/musicList'
import {
  onPlayHistoryListAction as defaultOnPlayHistoryListAction,
  onPlayListAction as defaultOnPlayListAction,
  playerEvent as defaultPlayerEvent,
} from '@any-listen/app/modules/player'

import type { HostAdapter } from '../adapter'

type EventSourceLike = {
  on(event: string, listener: (...args: any[]) => void): unknown
  off(event: string, listener: (...args: any[]) => void): unknown
}

export interface SharedServerPushDeps {
  onPlayListAction?: typeof defaultOnPlayListAction
  onPlayHistoryListAction?: typeof defaultOnPlayHistoryListAction
  onMusicListAction?: typeof defaultOnMusicListAction
  onDislikeAction?: typeof defaultOnDislikeAction
  onDownloadStateChanged?: (
    listener: (scope: string | null, overview: AnyListen.DownloadV2.DownloadOverview) => void
  ) => () => void
  hotKeyEvent?: EventSourceLike
  playerEvent?: EventSourceLike
  extensionEvent?: EventSourceLike
  appLogEvent?: EventSourceLike
}

const boundHosts = new WeakSet<object>()

export function bindSharedServerPush<TSession>(
  host: HostAdapter<TSession>,
  deps: SharedServerPushDeps = {}
): () => void {
  if (boundHosts.has(host)) return () => {}
  boundHosts.add(host)

  const onPlayListActionFn = deps.onPlayListAction ?? defaultOnPlayListAction
  const onPlayHistoryListActionFn = deps.onPlayHistoryListAction ?? defaultOnPlayHistoryListAction
  const onMusicListActionFn = deps.onMusicListAction ?? defaultOnMusicListAction
  const onDislikeActionFn = deps.onDislikeAction ?? defaultOnDislikeAction
  const onDownloadStateChangedFn =
    deps.onDownloadStateChanged ??
    ((listener) => defaultOnDownloadStateChanged((scope, overview) => listener(scope, overview)))
  const hotKeyEvent = deps.hotKeyEvent ?? (defaultHotKeyEvent as unknown as EventSourceLike)
  const playerEvent = deps.playerEvent ?? (defaultPlayerEvent as unknown as EventSourceLike)
  const extensionEvent = deps.extensionEvent ?? (defaultExtensionEvent as unknown as EventSourceLike)
  const appLogEvent = deps.appLogEvent ?? (defaultAppLogEvent as unknown as EventSourceLike)

  let disposed = false

  const unsubPlayListAction = onPlayListActionFn(async (action) => {
    host.transport.broadcastToAccount('player', (client) => {
      void Promise.resolve(client.playListAction(action)).catch(() => {})
    })
  })
  const unsubPlayHistoryListAction = onPlayHistoryListActionFn(async (action) => {
    host.transport.broadcastToAccount('player', (client) => {
      void Promise.resolve(client.playHistoryListAction(action)).catch(() => {})
    })
  })
  const unsubMusicListAction = onMusicListActionFn(async (action) => {
    host.transport.broadcastToAccount('list', (client) => {
      void Promise.resolve(client.listAction(action)).catch(() => {})
    })
  })
  const unsubDislikeAction = onDislikeActionFn(async (action) => {
    host.transport.broadcastToAccount('dislike', (client) => {
      void Promise.resolve(client.dislikeAction(action)).catch(() => {})
    })
  })

  const handleConfigUpdated = (keys: Array<keyof AnyListen.AppSetting>, setting: Partial<AnyListen.AppSetting>) => {
    if (disposed) return
    host.transport.broadcastToAccount('default', (client) => {
      void Promise.resolve(client.settingChanged(keys, setting)).catch(() => {})
    })
  }
  const maybeUnsubConfig = host.events.onConfigUpdated(handleConfigUpdated) as unknown

  const handleHotKeyConfigUpdated = (config: AnyListen.HotKey.Config) => {
    host.transport.broadcastToAccount('default', (client) => {
      void Promise.resolve(client.hotKeyConfigUpdated(config)).catch(() => {})
    })
  }
  const handleHotKeyEnabled = (config: AnyListen.HotKey.Enable) => {
    host.transport.broadcastToAccount('default', (client) => {
      void Promise.resolve(client.hotKeyEnabled(config)).catch(() => {})
    })
  }
  hotKeyEvent.on('config_updated', handleHotKeyConfigUpdated)
  hotKeyEvent.on('enable_chenged', handleHotKeyEnabled)

  const handleCollectStatus = (status: boolean) => {
    host.transport.broadcastToAccount('player', (client) => {
      void Promise.resolve(client.playerAction({ action: 'collectStatus', data: status })).catch(() => {})
    })
  }
  playerEvent.on('collectStatus', handleCollectStatus)

  const unsubDownloadStateChanged = onDownloadStateChangedFn((accountScope, overview) => {
    host.transport.broadcastToScope(accountScope, 'download', (client) => {
      void Promise.resolve(client.downloadStateChanged(overview)).catch(() => {})
    })
  })

  const handleExtensionEvent = (event: AnyListen.IPCExtension.EventExtension) => {
    host.transport.broadcastToAll('extension_q', (client) => {
      void Promise.resolve(client.extensionEvent(event)).catch(() => {})
    })
  }
  extensionEvent.on('extensionEvent', handleExtensionEvent)

  const handleAppLog = (type: AnyListen.LogType, log: string) => {
    host.transport.broadcastToAll('default', (client) => {
      void Promise.resolve(client.appLog(type, log)).catch(() => {})
    })
  }
  appLogEvent.on('logOutput', handleAppLog)

  return () => {
    if (disposed) return
    disposed = true
    unsubPlayListAction()
    unsubPlayHistoryListAction()
    unsubMusicListAction()
    unsubDislikeAction()
    if (typeof maybeUnsubConfig === 'function') {
      ;(maybeUnsubConfig as () => void)()
    }
    hotKeyEvent.off('config_updated', handleHotKeyConfigUpdated)
    hotKeyEvent.off('enable_chenged', handleHotKeyEnabled)
    playerEvent.off('collectStatus', handleCollectStatus)
    unsubDownloadStateChanged()
    extensionEvent.off('extensionEvent', handleExtensionEvent)
    appLogEvent.off('logOutput', handleAppLog)
    boundHosts.delete(host)
  }
}
