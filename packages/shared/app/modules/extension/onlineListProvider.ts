import { buildTrackIdFromMusicInfo } from '@koda/common/trackId'
import { throttle } from '@koda/common/utils'

import { getCurrentAccountScope, runInAccountScope } from '../../common/accountScope'
import { winMainReadyEvent } from '../../common/event'
import { musicListEvent, sendMusicListAction } from '../../modules/musicList'
import { logs } from '../logs'
import { songlistDetailAll, topSongsDetailAll } from '../resources'
import { workers } from '../worker'
import { extensionEvent } from './event'

interface AccountSyncQueueState {
  syncing: boolean
  waitingSyncLists: Koda.List.OnlineListInfo[]
  queuedIds: Set<string>
}

const state = {
  initing: false,
  loadedExtensions: [] as string[],
}

export const resolveOnlineSyncTrackKey = (musicInfo: Koda.Music.MusicInfo): string => {
  try {
    return buildTrackIdFromMusicInfo(musicInfo)
  } catch {
    return musicInfo.id
  }
}

export const computeOnlineListSyncDiff = (
  localMusics: readonly Koda.Music.MusicInfoOnline[],
  onlineMusics: readonly Koda.Music.MusicInfoOnline[]
): { isUpdated: boolean; newList: Koda.Music.MusicInfoOnline[] } => {
  const localMusicMap = new Map<string, Koda.Music.MusicInfoOnline>()
  for (const m of localMusics) {
    localMusicMap.set(resolveOnlineSyncTrackKey(m), m)
  }
  let isUpdated = localMusics.length !== onlineMusics.length
  const newList = onlineMusics.map((m, i) => {
    const onlineKey = resolveOnlineSyncTrackKey(m)
    const localAtIdx = localMusics[i]
    if (!localAtIdx || resolveOnlineSyncTrackKey(localAtIdx) !== onlineKey) {
      isUpdated = true
    }
    const local = localMusicMap.get(onlineKey)
    if (local) return local
    return m
  })
  return { isUpdated, newList }
}

export const filterAutoSyncOnlineLists = (
  userLists: readonly Koda.List.UserListInfo[],
  filteredExts: ReadonlyMap<string, ReadonlySet<string>>
): Koda.List.OnlineListInfo[] => {
  return userLists.filter((l): l is Koda.List.OnlineListInfo => {
    if (l.type !== 'online' || !l.meta.autoSync) return false
    const ids = filteredExts.get(l.meta.extensionId)
    if (!ids) return false
    return ids.has(l.meta.source)
  })
}

export const createAccountSyncScheduler = (
  runSync: (list: Koda.List.OnlineListInfo) => Promise<void>,
  deps: {
    getScope?: () => string
    runInScope?: <T>(scope: string, fn: () => T) => T
  } = {}
) => {
  const getScope = deps.getScope ?? getCurrentAccountScope
  const runInScope = deps.runInScope ?? runInAccountScope
  const queues = new Map<string, AccountSyncQueueState>()

  const getQueue = (scope: string): AccountSyncQueueState => {
    let entry = queues.get(scope)
    if (!entry) {
      entry = { syncing: false, waitingSyncLists: [], queuedIds: new Set() }
      queues.set(scope, entry)
    }
    return entry
  }

  const drainScope = async (scope: string): Promise<void> => {
    const queue = getQueue(scope)
    if (queue.syncing || !queue.waitingSyncLists.length) return
    queue.syncing = true
    try {
      while (queue.waitingSyncLists.length) {
        const list = queue.waitingSyncLists.shift()!
        queue.queuedIds.delete(list.id)
        await runInScope(scope, () => runSync(list)).catch(() => {
          // Best-effort background sync per playlist; errors are logged inside syncList.
        })
      }
    } finally {
      queue.syncing = false
      if (!queue.waitingSyncLists.length) {
        queues.delete(scope)
      }
    }
  }

  const enqueue = (
    lists: readonly Koda.List.OnlineListInfo[],
    explicitScope?: string,
    drainNow = true
  ): Promise<void> => {
    if (!lists.length) return Promise.resolve()
    const scope = explicitScope ?? getScope()
    const queue = getQueue(scope)
    for (const list of lists) {
      if (queue.queuedIds.has(list.id)) continue
      queue.queuedIds.add(list.id)
      queue.waitingSyncLists.push(list)
    }
    return drainNow ? drainScope(scope) : Promise.resolve()
  }

  const drainAll = (): void => {
    for (const scope of queues.keys()) {
      void drainScope(scope)
    }
  }

  return {
    enqueue,
    drainScope,
    drainAll,
    getPendingCount: (scope: string) => queues.get(scope)?.waitingSyncLists.length ?? 0,
  }
}

const detailAll = async (list: Koda.List.OnlineListInfo) => {
  switch (list.meta.sourceType) {
    case 'songlist':
      return songlistDetailAll(list.meta.extensionId, list.meta.source, list.meta.syncId)
    case 'topSongs':
      return topSongsDetailAll(list.meta.extensionId, list.meta.source, list.meta.syncId, (list.meta.date as string) || '')
    default:
      throw new Error(`Unsupported list source type: ${list.meta.sourceType}`)
  }
}

export const syncList = async (list: Koda.List.OnlineListInfo) => {
  // logs.App.logcat.debug(`[Online List]Sync: ${list.name} (${list.id})`)
  // console.log(`Sync list: ${list.name} (${list.id})`)
  try {
    const [localMusics, onlineMusics] = await Promise.all([
      workers.dbService.getListMusics(list.id) as Promise<Koda.Music.MusicInfoOnline[]>,
      detailAll(list),
    ])
    const { isUpdated, newList } = computeOnlineListSyncDiff(localMusics, onlineMusics)
    if (!isUpdated) return
    await sendMusicListAction({
      action: 'list_music_overwrite',
      data: {
        listId: list.id,
        musicInfos: newList,
      },
    })
    await sendMusicListAction({
      action: 'list_update',
      data: {
        lists: [
          {
            ...list,
            meta: {
              ...list.meta,
              syncTime: Date.now(),
            },
          },
        ],
        sync: true,
      },
    })
  } catch (err) {
    logs.App.logcat.error(`[Online List]Sync error: ${list.name} (${list.id})`, err)
    throw err
  }
}

const accountSyncScheduler = createAccountSyncScheduler(syncList)

const enqueueSyncLists = (lists: readonly Koda.List.OnlineListInfo[], scope = getCurrentAccountScope()) => {
  void accountSyncScheduler.enqueue(lists, scope, !state.initing)
}

export const syncAllList = throttle(async () => {
  const scope = getCurrentAccountScope()
  const extensionList = await workers.extensionService.getLocalExtensionList()
  const userLists = (await runInAccountScope(scope, () => workers.dbService.getAllUserLists())).userList
  const filteredExts = new Map<string, Set<string>>()
  for (const ext of extensionList) {
    if (!ext.loaded || !ext.contributes.resource?.length) continue
    let filteredExt = filteredExts.get(ext.id)
    if (!filteredExt) filteredExts.set(ext.id, (filteredExt = new Set()))
    for (const lp of ext.contributes.resource) {
      if (lp.id && lp.resource.length) filteredExt.add(lp.id)
    }
  }
  if (!filteredExts.size) return
  enqueueSyncLists(filterAutoSyncOnlineLists(userLists, filteredExts), scope)
}, 500)

const runSyncLoadedExtensionList = throttle(async () => {
  const scope = getCurrentAccountScope()
  if (!state.loadedExtensions.length) return
  const extensionList = await workers.extensionService.getLocalExtensionList()
  const userLists = (await runInAccountScope(scope, () => workers.dbService.getAllUserLists())).userList
  const filteredExts = new Map<string, Set<string>>()
  const exts = new Map(extensionList.map((e) => [e.id, e]))
  while (state.loadedExtensions.length) {
    const extId = state.loadedExtensions.shift()!
    const ext = exts.get(extId)
    if (!ext?.loaded || !ext.contributes.resource?.length) continue
    let filteredExt = filteredExts.get(ext.id)
    if (!filteredExt) filteredExts.set(ext.id, (filteredExt = new Set()))
    for (const lp of ext.contributes.resource) {
      if (lp.id && lp.resource.length) filteredExt.add(lp.id)
    }
  }
  if (!filteredExts.size) return
  enqueueSyncLists(filterAutoSyncOnlineLists(userLists, filteredExts), scope)
}, 500)

export const initListProvider = async () => {
  let initCount = 0
  const handleRunSyncList = () => {
    initCount++
    if (initCount < 2) runSyncLoadedExtensionList()
  }
  winMainReadyEvent.on(handleRunSyncList)
  extensionEvent.on('extensionEvent', (event) => {
    switch (event.action) {
      case 'starting':
        state.initing = true
        break
      case 'started':
        state.initing = false
        handleRunSyncList()
        accountSyncScheduler.drainAll()
        break
      case 'loaded':
        state.loadedExtensions.push(event.data.id)
        if (!state.initing) runSyncLoadedExtensionList()
        break
      default:
        break
    }
  })
  musicListEvent.on('list_create', async (_pos, lists) => {
    const scope = getCurrentAccountScope()
    const onlineLists = lists.filter((list): list is Koda.List.OnlineListInfo => list.type === 'online')
    enqueueSyncLists(onlineLists, scope)
  })
  musicListEvent.on('list_update', async (lists, isSync, isRemote) => {
    if (isSync || isRemote) return
    const scope = getCurrentAccountScope()
    const onlineLists = lists.filter(
      (list): list is Koda.List.OnlineListInfo => list.type === 'online' && Boolean(list.meta.autoSync)
    )
    enqueueSyncLists(onlineLists, scope)
  })
}
