import {
  clearListCoverCache as defaultClearListCoverCache,
  getListsCover as defaultGetListsCover,
  initMusicList as defaultInitMusicList,
  musicListEvent as defaultMusicListEvent,
  runSyncUserListTask as defaultRunSyncUserListTask,
} from '@any-listen/app/modules/musicList'
import { STORE_NAMES } from '@any-listen/common/constants'

import type { HostAdapter } from '../../adapter'
import type { createMusicModule } from '../music'

export interface MusicListModuleDeps {
  initMusicList?: typeof defaultInitMusicList
  getListsCover?: typeof defaultGetListsCover
  clearListCoverCache?: typeof defaultClearListCoverCache
  runSyncUserListTask?: typeof defaultRunSyncUserListTask
  musicListEvent?: Pick<typeof defaultMusicListEvent, 'on' | 'off'>
}

export const createMusicListModule = (
  host: HostAdapter,
  music: Pick<ReturnType<typeof createMusicModule>, 'getMusicPic'>,
  deps: MusicListModuleDeps = {}
) => {
  const initMusicListFn = deps.initMusicList ?? defaultInitMusicList
  const getListsCoverFn = deps.getListsCover ?? defaultGetListsCover
  const clearListCoverCacheFn = deps.clearListCoverCache ?? defaultClearListCoverCache
  const runSyncUserListTaskFn = deps.runSyncUserListTask ?? defaultRunSyncUserListTask
  const musicListEvent = deps.musicListEvent ?? defaultMusicListEvent

  const getListsCover = async (ids: string[]) => {
    return getListsCoverFn(ids, music.getMusicPic)
  }

  const initMusicList = async (): Promise<() => void> => {
    let disposed = false
    await initMusicListFn(
      host.workers.dbService,
      async () => {
        return host.stores.getStore(STORE_NAMES.LIST_SCROLL_POSITION).getAll()
      },
      async (info) => {
        host.stores.getStore(STORE_NAMES.LIST_SCROLL_POSITION).override(info)
      }
    )

    const handleDataOverwrite = async () => {
      clearListCoverCacheFn()
    }

    const handleListAction = async (action: AnyListen.IPCList.ActionList) => {
      switch (action.action) {
        case 'list_data_overwrite':
          clearListCoverCacheFn()
          break
        case 'list_music_overwrite':
          clearListCoverCacheFn(action.data.listId)
          break
        case 'list_music_add':
          clearListCoverCacheFn(action.data.id)
          break
        case 'list_music_remove':
          clearListCoverCacheFn(action.data.listId)
          break
        case 'list_music_move':
          clearListCoverCacheFn(action.data.fromId)
          clearListCoverCacheFn(action.data.toId)
          break
        case 'list_music_update_position':
          clearListCoverCacheFn(action.data.listId)
          break
        case 'list_music_clear':
          for (const id of action.data) {
            clearListCoverCacheFn(id)
          }
          break
        default:
          break
      }
    }

    musicListEvent.on('list_data_overwrite', handleDataOverwrite)
    musicListEvent.on('listAction', handleListAction)
    host.events.onAppInited(() => {
      if (disposed) return
      runSyncUserListTaskFn()
    })

    return () => {
      disposed = true
      musicListEvent.off('list_data_overwrite', handleDataOverwrite)
      musicListEvent.off('listAction', handleListAction)
    }
  }

  return {
    initMusicList,
    getListsCover,
  }
}
