import { musicListEvent as defaultMusicListEvent, sendMusicListAction as defaultSendMusicListAction } from '@koda/app/modules/musicList'
import {
  getPlayInfo as defaultGetPlayInfo,
  getPlayMusicInfo as defaultGetPlayMusicInfo,
  initPlayer as defaultInitPlayerModule,
  playerEvent as defaultPlayerEvent,
  setPlayInfo as defaultSetPlayInfo,
  setPlayMusic as defaultSetPlayMusic,
  setPlayMusicInfo as defaultSetPlayMusicInfo,
  setPlayTime as defaultSetPlayTime,
} from '@koda/app/modules/player'
import { LIST_IDS } from '@koda/common/constants'

import type { HostAdapter } from '../../adapter'

const DEFAULT_ACCOUNT_KEY = '__default__'

export interface PlayerModuleDeps {
  initPlayerModule?: typeof defaultInitPlayerModule
  getPlayInfo?: typeof defaultGetPlayInfo
  getPlayMusicInfo?: typeof defaultGetPlayMusicInfo
  setPlayInfo?: typeof defaultSetPlayInfo
  setPlayMusic?: typeof defaultSetPlayMusic
  setPlayMusicInfo?: typeof defaultSetPlayMusicInfo
  setPlayTime?: typeof defaultSetPlayTime
  playerEvent?: typeof defaultPlayerEvent
  musicListEvent?: Pick<typeof defaultMusicListEvent, 'on' | 'off'>
  sendMusicListAction?: typeof defaultSendMusicListAction
}

export const createPlayerModule = (host: HostAdapter, deps: PlayerModuleDeps = {}) => {
  const initPlayerModuleFn = deps.initPlayerModule ?? defaultInitPlayerModule
  const getPlayInfoRaw = deps.getPlayInfo ?? defaultGetPlayInfo
  const getPlayMusicInfoFn = deps.getPlayMusicInfo ?? defaultGetPlayMusicInfo
  const setPlayInfoFn = deps.setPlayInfo ?? defaultSetPlayInfo
  const setPlayMusicFn = deps.setPlayMusic ?? defaultSetPlayMusic
  const setPlayMusicInfoFn = deps.setPlayMusicInfo ?? defaultSetPlayMusicInfo
  const setPlayTimeFn = deps.setPlayTime ?? defaultSetPlayTime
  const playerEvent = deps.playerEvent ?? defaultPlayerEvent
  const musicListEvent = deps.musicListEvent ?? defaultMusicListEvent
  const sendMusicListAction = deps.sendMusicListAction ?? defaultSendMusicListAction

  const updateLatestPlayList = async (info: Koda.Player.PlayMusicInfo) => {
    if (info.listId == LIST_IDS.LAST_PLAYED) return
    const list = await host.workers.dbService.getListMusics(LIST_IDS.LAST_PLAYED)
    const mId = info.musicInfo.id
    const addType = host.getSetting()['list.addMusicLocationType']
    if (list.some((m: Koda.Music.MusicInfo) => m.id == mId)) {
      if (list[addType == 'top' ? 0 : list.length - 1].id != mId) {
        await sendMusicListAction({
          action: 'list_music_update_position',
          data: {
            listId: LIST_IDS.LAST_PLAYED,
            position: addType == 'top' ? 0 : list.length - 1,
            ids: [mId],
          },
        })
      }
    } else {
      const newInfo: Koda.Music.MusicInfo = {
        ...info.musicInfo,
        meta: {
          ...info.musicInfo.meta,
          createTime: Date.now(),
        },
      } as Koda.Music.MusicInfo
      await sendMusicListAction({
        action: 'list_music_add',
        data: {
          id: LIST_IDS.LAST_PLAYED,
          addMusicLocationType: addType,
          musicInfos: [newInfo],
        },
      })
      if (list.length + 1 > 1000) {
        await sendMusicListAction({
          action: 'list_music_remove',
          data: {
            listId: LIST_IDS.LAST_PLAYED,
            ids: [list[addType == 'top' ? list.length - 1 : 0].id],
          },
        })
      }
    }
  }

  const checkCollect = async (minfo: Koda.Player.PlayMusicInfo) => {
    return minfo.listId == LIST_IDS.LOVE
      ? true
      : host.workers.dbService.checkListExistMusic(LIST_IDS.LOVE, minfo.musicInfo.id)
  }

  const getPlayerMusic = async (): Promise<Koda.Player.PlayMusicInfo | null> => {
    const playInfo = await getPlayInfoRaw()
    const list = await host.workers.dbService.getPlayList()
    return list[playInfo.index] ?? null
  }

  const getPlayInfo = async (): Promise<Koda.IPCPlayer.PlayInfo> => {
    const playInfo = await getPlayInfoRaw()
    const [[list, isCollect], { listId, source }, historyList] = await Promise.all([
      host.workers.dbService.getPlayList().then(async (list: Koda.Player.PlayMusicInfo[]) => {
        const minfo = list[playInfo.index]
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
        if (!minfo) return [list, false] as const
        return [list, await checkCollect(minfo)] as const
      }),
      host.workers.dbService.queryMetadataPlayListInfo(),
      host.workers.dbService.queryMetadataPlayHistoryList(),
    ])
    return {
      info: playInfo,
      list,
      listId,
      source,
      historyList,
      isCollect,
    }
  }

  const collectMusic = async () => {
    const music = await getPlayerMusic()
    if (!music) return
    await sendMusicListAction({
      action: 'list_music_add',
      data: {
        id: LIST_IDS.LOVE,
        musicInfos: [music.musicInfo],
        addMusicLocationType: host.getSetting()['list.addMusicLocationType'],
      },
    })
  }

  const uncollectMusic = async () => {
    const music = await getPlayerMusic()
    if (!music) return
    await sendMusicListAction({
      action: 'list_music_remove',
      data: {
        listId: LIST_IDS.LOVE,
        ids: [music.musicInfo.id],
      },
    })
  }

  const initPlayer = async (): Promise<() => void> => {
    initPlayerModuleFn(host.workers.dbService, host.getDataPath())
    const prevCollectStatusMap = new Map<string, boolean>()
    const getCollectKey = () => host.getAccountId() ?? DEFAULT_ACCOUNT_KEY
    let disposed = false

    let musicChangedSeq = 0
    const handleMusicChanged = async (index: number, historyIndex: number, lastTrackId?: string | null) => {
      const seq = ++musicChangedSeq
      const prevMusic = getPlayMusicInfoFn()
      await setPlayMusicFn(index, historyIndex, lastTrackId)
      const targetMusic = await getPlayerMusic()
      if (disposed || seq !== musicChangedSeq) return
      setPlayMusicInfoFn(targetMusic)
      if (targetMusic) {
        void updateLatestPlayList(targetMusic)
        const collectKey = getCollectKey()
        void checkCollect(targetMusic).then((isCollect) => {
          if (disposed || seq !== musicChangedSeq) return
          prevCollectStatusMap.set(collectKey, isCollect)
          playerEvent.collectStatus(isCollect)
        })
      }
      if (prevMusic && prevMusic.itemId != targetMusic?.itemId && prevMusic.playLater) {
        void playerEvent.playListAction({ action: 'remove', data: [prevMusic.itemId] })
      }
    }

    const handlePlayInfoUpdated = (info: Partial<Koda.Player.PlayInfo>) => {
      void setPlayInfoFn(info.duration, info.index, info.lastTrackId, info.isLinkedList)
    }

    const handleProgress = async (progress: Koda.IPCPlayer.Progress) => {
      if (!host.getSetting()['player.isSavePlayTime']) return
      void setPlayTimeFn(progress.nowPlayTime)
    }

    const handlePlayListAction = async (action: Koda.IPCPlayer.PlayListAction) => {
      if (action.action == 'set') {
        if (!action.data.isSync) {
          const historyList = await host.workers.dbService.queryMetadataPlayHistoryList()
          if (!historyList.length) return
          void playerEvent.playHistoryListAction({ action: 'setList', data: [] })
        }
      } else if (action.action == 'remove') {
        const ids = action.data
        const historyList = await host.workers.dbService.queryMetadataPlayHistoryList()
        if (!historyList.length) return
        const idxs: number[] = []
        historyList.forEach((item: Koda.IPCPlayer.PlayHistoryListItem, idx: number) => {
          if (ids.includes(item.id)) idxs.push(idx)
        })
        if (idxs.length) void playerEvent.playHistoryListAction({ action: 'removeIdx', data: idxs })
      } else if (action.action == 'update') {
        const data = action.data
        const playerMusic = getPlayMusicInfoFn()
        if (playerMusic) {
          const targetMusic = data.find((m) => m.listId == playerMusic.listId && m.musicInfo.id == playerMusic.musicInfo.id)
          if (targetMusic) {
            setPlayMusicInfoFn({
              ...playerMusic,
              musicInfo: targetMusic.musicInfo,
            })
          }
        }

        const updatedInfo = await host.workers.dbService.musicsUpdateLastPlayedList(
          data.map((m) => ({ id: m.listId, musicInfo: m.musicInfo }))
        )
        if (!updatedInfo.length) return
        void sendMusicListAction({ action: 'list_music_update', data: updatedInfo })
      }
    }

    const handleListMusicChanged = async (ids: string[]) => {
      if (!ids.includes(LIST_IDS.LOVE)) return
      const collectKey = getCollectKey()
      void getPlayerMusic().then(async (music) => {
        if (!music) return
        const isCollect = await checkCollect(music)
        if (isCollect == prevCollectStatusMap.get(collectKey)) return
        prevCollectStatusMap.set(collectKey, isCollect)
        playerEvent.collectStatus(isCollect)
      })
    }

    playerEvent.on('musicChanged', handleMusicChanged)
    playerEvent.on('playInfoUpdated', handlePlayInfoUpdated)
    playerEvent.on('progress', handleProgress)
    playerEvent.on('playListAction', handlePlayListAction)
    musicListEvent.on('list_music_changed', handleListMusicChanged)

    host.events.onConfigUpdated((keys) => {
      if (disposed) return
      if (keys.includes('player.togglePlayMethod')) {
        void host.workers.dbService.getPlayList().then((playList: Koda.Player.PlayMusicInfo[]) => {
          if (playList.some((m: Koda.Player.PlayMusicInfo) => m.played)) {
            void playerEvent.playListAction({ action: 'unplayedAll' })
          }
        })
        void host.workers.dbService.queryMetadataPlayHistoryList().then((historyList: Koda.IPCPlayer.PlayHistoryListItem[]) => {
          if (!historyList.length) return
          void playerEvent.playHistoryListAction({ action: 'setList', data: [] })
        })
      }
    })

    host.events.onAppInited(() => {
      if (disposed) return
      void getPlayerMusic().then((music) => {
        if (music) {
          void checkCollect(music).then((isCollect) => {
            playerEvent.collectStatus(isCollect)
          })
        }
      })
    })

    return () => {
      disposed = true
      playerEvent.off('musicChanged', handleMusicChanged)
      playerEvent.off('playInfoUpdated', handlePlayInfoUpdated)
      playerEvent.off('progress', handleProgress)
      playerEvent.off('playListAction', handlePlayListAction)
      musicListEvent.off('list_music_changed', handleListMusicChanged)
    }
  }

  return {
    initPlayer,
    getPlayInfo,
    getPlayerMusic,
    checkCollect,
    collectMusic,
    uncollectMusic,
    playerEvent,
  }
}
