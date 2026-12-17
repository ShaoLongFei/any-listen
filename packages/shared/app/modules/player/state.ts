import { getCurrentAccountScope } from '../../common/accountScope'

const playMusicInfos = new Map<string, AnyListen.Player.PlayMusicInfo | null>()

export const getPlayMusicInfo = () => {
  return playMusicInfos.get(getCurrentAccountScope()) ?? null
}

export const setPlayMusicInfo = (info: AnyListen.Player.PlayMusicInfo | null) => {
  playMusicInfos.set(getCurrentAccountScope(), info)
}
