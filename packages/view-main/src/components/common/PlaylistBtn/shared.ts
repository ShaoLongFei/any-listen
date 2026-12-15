import { createClickHandle } from '@any-listen/web'

import { playIndex } from '@/modules/player/actions'
import { removePlayListMusic } from '@/modules/player/store/actions'
import { playerState } from '@/modules/player/store/state'

export type TabType = 'queue' | 'history'

export const musicClick = createClickHandle<[index: number]>(
  () => {},
  (index) => {
    playIndex(index)
  }
)

export const removeMusic = async (id: string) => {
  await removePlayListMusic([id])
}

export const clearQueue = async () => {
  const ids = playerState.playList.map((item) => item.itemId)
  if (!ids.length) return
  await removePlayListMusic(ids)
}

export { playIndex }
