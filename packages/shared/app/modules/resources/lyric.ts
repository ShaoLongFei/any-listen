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
}): Promise<Koda.IPCExtension.LyricSearchResult[]> => {
  if (!name.trim().length) return []
  return services.extensionService.resourceAction('lyricSearch', {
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
}): Promise<Koda.Music.LyricInfo> => {
  return services.extensionService.resourceAction('lyricDetail', {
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
  musicInfo: Koda.Music.MusicInfoOnline
}): Promise<Koda.Music.LyricInfo> => {
  const result = await services.extensionService.resourceAction('musicLyric', {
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
    musicInfo: Koda.Music.MusicInfoOnline
  },
  excludeList: string[] = []
): Promise<Koda.Music.LyricInfo> => {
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

export const getMusicLyric = async (data: { musicInfo: Koda.Music.MusicInfo }): Promise<Koda.Music.LyricInfo> => {
  return getMusicLyricWithFallback(
    data.musicInfo,
    (track) => handleGetMusicLyric({ musicInfo: track }),
    findMusicAlternatives
  )
}
