import { getCurrentAccountScope } from '../../common/accountScope'

const MAX_SCOPES = 64
const playMusicInfos = new Map<string, AnyListen.Player.PlayMusicInfo | null>()

export const getPlayMusicInfo = () => {
  const scope = getCurrentAccountScope()
  const info = playMusicInfos.get(scope) ?? null
  if (playMusicInfos.has(scope)) {
    playMusicInfos.delete(scope)
    playMusicInfos.set(scope, info)
  }
  return info
}

export const setPlayMusicInfo = (info: AnyListen.Player.PlayMusicInfo | null) => {
  const scope = getCurrentAccountScope()
  playMusicInfos.delete(scope)
  playMusicInfos.set(scope, info)
  while (playMusicInfos.size > MAX_SCOPES) {
    const oldest = playMusicInfos.keys().next().value
    if (!oldest) break
    playMusicInfos.delete(oldest)
  }
}
