import { findMusic as findMusicByExt } from './search/music'
import { resourceState } from './shared'
import { buildExtSourceId, getExtSource, getSourceAllExtSourceIds } from './utils'

const findSourceMusic = async <T>(
  info: {
    name: string
    singer: string
    albumName: string
    interval: string | null
  },
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>,
  excludeList: string[] = []
): Promise<T> => {
  const source = getExtSource('musicSearch', excludeList)
  // console.log('excludeList', excludeList, source)
  if (!source) throw new Error('Get url failed, no source')
  const music = await findMusicByExt({ extensionId: source.extensionId, source: source.id, ...info })
  if (music) {
    try {
      return await handler(music)
    } catch (e) {
      console.error(e)
    }
  }
  excludeList.push(buildExtSourceId(source.extensionId, source.id))
  return findSourceMusic(info, handler, excludeList)
}

const handleFindMusic = async <T>(
  musicInfo: {
    name: string
    singer: string
    albumName: string
    interval: string | null
    rawName?: string
    source?: string
  },
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  const excludeList: string[] = musicInfo.source ? getSourceAllExtSourceIds('musicSearch', musicInfo.source) : []
  try {
    return await findSourceMusic<T>(
      {
        name: musicInfo.name,
        singer: musicInfo.singer,
        albumName: musicInfo.albumName,
        interval: musicInfo.interval,
      },
      handler,
      [...excludeList]
    )
  } catch {}
  if (musicInfo.name.includes('-')) {
    const [name, singer] = musicInfo.name.split('-').map((val) => val.trim())
    try {
      return await findSourceMusic<T>(
        {
          name,
          singer,
          albumName: musicInfo.albumName,
          interval: musicInfo.interval,
        },
        handler,
        [...excludeList]
      )
    } catch {}
    try {
      return await findSourceMusic<T>(
        {
          name: singer,
          singer: name,
          albumName: musicInfo.albumName,
          interval: musicInfo.interval,
        },
        handler,
        [...excludeList]
      )
    } catch {}
  }
  let fileName = musicInfo.rawName
  if (fileName) {
    fileName = fileName.substring(0, fileName.lastIndexOf('.'))
    if (fileName != musicInfo.name) {
      if (fileName.includes('-')) {
        const [name, singer] = fileName.split('-').map((val) => val.trim())
        try {
          return await findSourceMusic<T>(
            {
              name,
              singer,
              albumName: musicInfo.albumName,
              interval: musicInfo.interval,
            },
            handler,
            [...excludeList]
          )
        } catch {}
        try {
          return await findSourceMusic<T>(
            {
              name: singer,
              singer: name,
              albumName: musicInfo.albumName,
              interval: musicInfo.interval,
            },
            handler,
            [...excludeList]
          )
        } catch {}
      } else {
        try {
          return await findSourceMusic<T>(
            {
              name: fileName,
              singer: '',
              albumName: musicInfo.albumName,
              interval: musicInfo.interval,
            },
            handler,
            [...excludeList]
          )
        } catch {}
      }
    }
  }

  throw new Error('source not found')
}

const findMusicByOnline = async <T>(
  musicInfo: AnyListen.Music.MusicInfoOnline,
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  return handleFindMusic(
    {
      name: musicInfo.name,
      singer: musicInfo.singer,
      albumName: musicInfo.meta.albumName,
      interval: musicInfo.interval,
      rawName: musicInfo.meta.fileName,
      source: musicInfo.meta.source,
    },
    handler
  )
}

export const findMusicAlternatives = async <T>(
  musicInfo: AnyListen.Music.MusicInfo,
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  return findMusicByOnline(musicInfo, handler)
}

/**
 * Concurrently search all alternative platforms (excluding `musicInfo.meta.source`) and
 * invoke `onMatch` as soon as each platform finds a matching track.
 */
export const findMusicAlternativesParallel = async (
  musicInfo: AnyListen.Music.MusicInfoOnline,
  onMatch: (altTrack: AnyListen.Music.MusicInfoOnline) => void,
  options: { signal?: AbortSignal } = {}
): Promise<void> => {
  const excluded = new Set(
    musicInfo.meta.source ? getSourceAllExtSourceIds('musicSearch', musicInfo.meta.source) : []
  )
  const searchSources = (resourceState.resources.musicSearch ?? []).filter(
    (s) => !excluded.has(buildExtSourceId(s.extensionId, s.id))
  )
  if (!searchSources.length || options.signal?.aborted) return

  const queries: Array<{ name: string; singer: string }> = [
    { name: musicInfo.name, singer: musicInfo.singer },
  ]
  if (musicInfo.name.includes('-')) {
    const [a, b] = musicInfo.name.split('-').map((v) => v.trim())
    if (a && b) {
      queries.push({ name: a, singer: b }, { name: b, singer: a })
    }
  }

  const seenTrackKeys = new Set<string>()
  await Promise.allSettled(
    searchSources.map(async (source) => {
      for (const query of queries) {
        if (options.signal?.aborted) return
        const found = await findMusicByExt({
          extensionId: source.extensionId,
          source: source.id,
          name: query.name,
          singer: query.singer,
          albumName: musicInfo.meta.albumName,
          interval: musicInfo.interval,
        }).catch(() => null)
        if (options.signal?.aborted) return
        if (found) {
          const trackKey = `${found.meta.source}:${found.meta.musicId || found.id}`
          if (!seenTrackKeys.has(trackKey)) {
            seenTrackKeys.add(trackKey)
            onMatch(found)
          }
          return
        }
      }
    })
  )
}

export const findMusic = async <T>(
  musicInfo: AnyListen.Music.MusicInfo,
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  try {
    return await handler(musicInfo)
  } catch {}
  return findMusicByOnline(musicInfo, handler)
}
