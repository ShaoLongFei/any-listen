import { getMusicLyricWithFallback, hasSyncedLyric } from './lyricFallback'
import { services } from './shared'
import { findMusicAlternatives } from './tools'
import { buildExtSourceId, getExtSource } from './utils'

export { getMusicLyricWithFallback, hasSyncedLyric }

export const lyricSearch = async ({
  extensionId,
  source,
  name,
  artist,
  interval,
}: {
  extensionId: string
  source: string
  name: string
  artist?: string
  interval?: number
}): Promise<AnyListen.IPCExtension.LyricSearchResult[]> => {
  if (!name.trim().length) return []
  return services.extensionSerive.resourceAction('lyricSearch', {
    extensionId,
    source,
    name,
    artist,
    interval,
  })
}

export const getLyric = async ({
  extensionId,
  source,
  id,
}: {
  extensionId: string
  source: string
  id: string
}): Promise<AnyListen.Music.LyricInfo> => {
  return services.extensionSerive.resourceAction('lyricDetail', {
    extensionId,
    source,
    id,
  })
}

export const getMusicLyricByExtensionSource = async ({
  extensionId,
  source,
  musicInfo,
}: {
  extensionId: string
  source: string
  musicInfo: AnyListen.Music.MusicInfoOnline
}): Promise<AnyListen.Music.LyricInfo> => {
  const result = await services.extensionSerive.resourceAction('musicLyric', {
    extensionId,
    source,
    musicInfo,
  })
  if (!result?.lyric?.trim()) throw new Error('Get music lyric failed')
  return result
}

const handleGetMusicLyric = async (
  {
    musicInfo,
  }: {
    musicInfo: AnyListen.Music.MusicInfoOnline
  },
  excludeList: string[] = []
): Promise<AnyListen.Music.LyricInfo> => {
  const source = getExtSource('musicLyric', excludeList, musicInfo.meta.source)
  if (!source) throw new Error('Get lyric failed, no source')
  return getMusicLyricByExtensionSource({
    extensionId: source.extensionId,
    source: source.id,
    musicInfo,
  }).catch(async (e) => {
    excludeList.push(buildExtSourceId(source.extensionId, source.id))
    return handleGetMusicLyric({ musicInfo }, excludeList)
  })
}

export const getMusicLyric = async (data: { musicInfo: AnyListen.Music.MusicInfo }): Promise<AnyListen.Music.LyricInfo> => {
  return getMusicLyricWithFallback(
    data.musicInfo,
    (track) => handleGetMusicLyric({ musicInfo: track }),
    findMusicAlternatives
  )
}
