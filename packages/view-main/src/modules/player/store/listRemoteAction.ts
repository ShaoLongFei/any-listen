import { sendPlayListAction } from '@/shared/ipc/player'
import { playListActionEvent } from '@/shared/ipc/player/event'
import { entityStore } from '@/stores/entities.svelte'

import * as commit from './commit'
import type { QueueOrigin } from './queueOrigin'
import { playerState } from './state'

/**
 * 覆盖列表
 * @param data
 */
export const setPlayListMusic = async (data: Koda.IPCPlayer.PlayerActionSet) => {
  await sendPlayListAction({ action: 'set', data })
}

/**
 * 添加歌曲
 * @param data
 */
export const addPlayListMusic = async (data: Koda.IPCPlayer.PlayerActionAdd) => {
  await sendPlayListAction({ action: 'add', data })
}

/**
 * 移除歌曲
 * @param data
 */
export const removePlayListMusic = async (data: Koda.IPCPlayer.PlayerActionRemove) => {
  await sendPlayListAction({ action: 'remove', data })
}

/**
 * 更新歌曲信息
 * @param data
 */
export const updatePlayListMusic = async (data: Koda.IPCPlayer.PlayerActionUpdate) => {
  await sendPlayListAction({ action: 'update', data })
}

/**
 * 设置歌曲已播放
 * @param data
 */
export const setPlayListMusicPlayed = async (data: Koda.IPCPlayer.PlayerActionPlayed) => {
  commit.updatePlayListMusicPlayed(true, data)
  await sendPlayListAction({ action: 'played', data })
}

/**
 * 设置歌曲未播放
 * @param data
 */
export const setPlayListMusicUnplayed = async (data: Koda.IPCPlayer.PlayerActionUnplayed) => {
  commit.updatePlayListMusicPlayed(false, data)
  await sendPlayListAction({ action: 'unplayed', data })
}

/**
 * 设置全部歌曲未播放
 * @param data
 */
export const setPlayListMusicUnplayedAll = async () => {
  commit.updatePlayListMusicPlayedAll(false)
  await sendPlayListAction({ action: 'unplayedAll' })
}

/**
 * 更新歌曲位置
 * @param data
 */
export const updatePlayListMusicPos = async (data: Koda.IPCPlayer.PlayerActionPosUpdate) => {
  await sendPlayListAction({ action: 'posUpdate', data })
}

export const registerRemoteListAction = () => {
  const set = (info: Koda.IPCPlayer.PlayerActionSet) => {
    commit.setPlayListMusic(info.list)
    commit.setPlayListId(
      info.listId,
      info.source,
      info.origin !== undefined ? (info.origin as QueueOrigin | null) : undefined
    )
  }
  const add = (data: Koda.IPCPlayer.PlayerActionAdd) => {
    commit.addPlayListMusic(data.pos, data.musics)
  }
  const update = (data: Koda.IPCPlayer.PlayerActionUpdate) => {
    commit.updatePlayListMusic(data)
    const playerMusic = playerState.playMusicInfo
    if (!playerMusic) return
    const currentKey = entityStore.resolveTrackId(playerMusic.musicInfo)
    const targetMusic = data.find(
      (m) => m.listId == playerMusic.listId && entityStore.resolveTrackId(m.musicInfo) === currentKey
    )
    if (targetMusic) {
      const canonical = entityStore.upsertTrack(targetMusic.musicInfo)
      commit.setPlayMusicInfo({
        ...playerMusic,
        musicInfo: canonical,
      })
    }
  }
  const remove = (data: Koda.IPCPlayer.PlayerActionRemove) => {
    commit.removePlayListMusic(data)
  }
  const posUpdate = (data: Koda.IPCPlayer.PlayerActionPosUpdate) => {
    commit.updatePlayListMusicPosition(data.pos, data.musics)
  }
  const played = (data: Koda.IPCPlayer.PlayerActionPlayed) => {
    commit.updatePlayListMusicPlayed(true, data)
  }
  const unplayed = (data: Koda.IPCPlayer.PlayerActionUnplayed) => {
    commit.updatePlayListMusicPlayed(false, data)
  }
  const unplayedAll = () => {
    commit.updatePlayListMusicPlayedAll(false)
  }

  return playListActionEvent.on((action): void => {
    switch (action.action) {
      case 'set':
        set(action.data)
        break
      case 'add':
        add(action.data)
        break
      case 'update':
        update(action.data)
        break
      case 'remove':
        remove(action.data)
        break
      case 'posUpdate':
        posUpdate(action.data)
        break
      case 'played':
        played(action.data)
        break
      case 'unplayed':
        unplayed(action.data)
        break
      case 'unplayedAll':
        unplayedAll()
        break
    }
  })
}
