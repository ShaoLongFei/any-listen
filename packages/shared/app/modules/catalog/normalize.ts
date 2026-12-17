import { QUALITYS } from '@any-listen/common/constants'
import { VIRTUAL_PROTOCOL } from '@any-listen/common/tools'

const substrLength = (str: string, length = 256): string => (str.length > length ? str.substring(0, length) : str)

const toSafeString = (value: unknown, name: string, length = 256): string => {
  switch (typeof value) {
    case 'string':
      return substrLength(value, length)
    case 'number':
    case 'boolean':
    case 'bigint':
      return substrLength(String(value), length)
    default:
      throw new Error(`${name} is not a string`)
  }
}

const getRequiredString = (value: unknown, name: string, length = 256): string => {
  if (value == null) throw new Error(`${name} is null`)
  const str = toSafeString(value, name, length)
  if (!str.trim()) throw new Error(`${name} is empty`)
  return str
}

const getOptionalString = (value: unknown, length = 256): string | undefined => {
  if (value == null) return undefined
  return toSafeString(value, 'value', length)
}

const getOptionalStringOrNull = (value: unknown, length = 256): string | null | undefined => {
  if (value === null) return null
  if (value == null) return undefined
  return toSafeString(value, 'value', length)
}

const getOptionalInt = (value: unknown, min = 0): number | undefined => {
  if (value == null) return undefined
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min) return undefined
  return Math.trunc(value)
}

const urlRxp = /^(?:(?:https?|file):\/\/\S+|(?:\.{0,2})\/(?!\/)\S*)$/
const proxyUrlRxp = new RegExp(`^${VIRTUAL_PROTOCOL}`)
const verifyUrl = (url: string, name: string) => {
  if (typeof url !== 'string' || url.length > 2048 || (!urlRxp.test(url) && !proxyUrlRxp.test(url))) {
    throw new Error(`${name} url is not a valid url`)
  }
}

const qualityFilter = (qualitys: AnyListen.Music.MusicInfoOnline['meta']['qualitys']) => {
  return Object.fromEntries(
    Object.entries(qualitys ?? {})
      .filter(([quality]) => QUALITYS.includes(quality as AnyListen.Music.Quality))
      .map(([key, data]) => [key, data])
  ) as AnyListen.Music.MusicInfoOnline['meta']['qualitys']
}

const verifyArray = <T>(list: T[], name: string, verifyItem: (item: T, index: number) => void): T[] => {
  if (!Array.isArray(list)) throw new Error(`${name} result is not an array`)
  for (let i = list.length - 1; i >= 0; i--) {
    try {
      verifyItem(list[i], i)
    } catch {
      list.splice(i, 1)
    }
  }
  return list
}

const verifyListCommonResult = <T extends { list: unknown[]; total: number; page: number; limit: number }>(
  result: T,
  name: string
): T => {
  if (!result || !Array.isArray(result.list)) throw new Error(`${name} result is invalid`)
  if (typeof result.total !== 'number') result.total = result.list.length
  if (typeof result.page !== 'number') result.page = 1
  if (typeof result.limit !== 'number') result.limit = result.list.length
  return result
}

export const verifyOnlineMusicArray = (
  list: AnyListen.Music.MusicInfoOnline[],
  name: string,
  source: string
): AnyListen.Music.MusicInfoOnline[] => {
  if (!Array.isArray(list)) throw new Error(`${name} result is not an array`)
  for (let i = list.length - 1; i >= 0; i--) {
    const musicInfo = list[i]
    try {
      if (!musicInfo || !musicInfo.meta) throw new Error('missing item or meta')
      const id = getRequiredString(musicInfo.id, `${name} result.id`)
      const trackName = getRequiredString(musicInfo.name, `${name} result.name`)
      const singer = getOptionalString(musicInfo.singer) ?? ''
      const interval =
        musicInfo.interval && typeof musicInfo.interval === 'string' && musicInfo.interval.includes(':')
          ? substrLength(musicInfo.interval)
          : null

      const meta = { ...musicInfo.meta }
      meta.albumName = getOptionalString(meta.albumName) ?? ''
      meta.createTime = 0
      meta.posTime = 0
      meta.updateTime = 0
      meta.musicId = getOptionalString(meta.musicId) ?? ''
      meta.picUrl = getOptionalStringOrNull(meta.picUrl, 2048)
      if (typeof meta.year !== 'number' || meta.year > 10000000 || meta.year < 1) {
        delete meta.year
      } else {
        meta.year = Math.trunc(meta.year)
      }
      meta.qualitys = qualityFilter(meta.qualitys ?? {})
      if (meta.filePath != null) meta.filePath = substrLength(String(meta.filePath), 2048)
      if (meta.bitrateLabel != null) meta.bitrateLabel = substrLength(String(meta.bitrateLabel), 50)
      if (meta.sizeStr != null) meta.sizeStr = substrLength(String(meta.sizeStr), 50)
      if (meta.ext != null) meta.ext = substrLength(String(meta.ext), 50)
      meta.source = source

      list[i] = {
        id,
        name: trackName,
        singer,
        interval,
        isLocal: false,
        meta,
      }
    } catch {
      list.splice(i, 1)
    }
  }
  return list
}

const verifyLyricInfo = (result: AnyListen.Music.LyricInfo, name: string): AnyListen.Music.LyricInfo => {
  if (!result) throw new Error(`${name} result is null`)
  const lyric = getRequiredString(result.lyric, `${name} lyric`, 1024 * 1024)
  const lyricName = getOptionalString(result.name) ?? ''
  const singer = getOptionalString(result.singer) ?? ''
  const interval =
    result.interval && typeof result.interval === 'string' && result.interval.includes(':')
      ? substrLength(result.interval, 32)
      : null
  const tlyric = getOptionalStringOrNull(result.tlyric, 1024 * 1024)
  const rlyric = getOptionalStringOrNull(result.rlyric, 1024 * 1024)
  const awlyric = getOptionalStringOrNull(result.awlyric, 1024 * 1024)
  let rawlrcInfo: AnyListen.Music.LyricInfo['rawlrcInfo']
  if (result.rawlrcInfo && typeof result.rawlrcInfo === 'object') {
    const rawLyric = getOptionalString(result.rawlrcInfo.lyric, 1024 * 1024)
    if (rawLyric) {
      rawlrcInfo = {
        lyric: rawLyric,
        tlyric: getOptionalStringOrNull(result.rawlrcInfo.tlyric, 1024 * 1024),
        rlyric: getOptionalStringOrNull(result.rawlrcInfo.rlyric, 1024 * 1024),
        awlyric: getOptionalStringOrNull(result.rawlrcInfo.awlyric, 1024 * 1024),
      }
    }
  }
  return { lyric, tlyric, rlyric, awlyric, name: lyricName, singer, interval, rawlrcInfo }
}

const verifyTagItemArray = (list: AnyListen.Resource.TagItem[], name: string): AnyListen.Resource.TagItem[] => {
  return verifyArray(list, name, (item, index) => {
    if (!item) throw new Error('null item')
    list[index] = {
      id: getRequiredString(item.id, `${name} item id`),
      name: getRequiredString(item.name, `${name} item name`),
    }
  })
}

const verifySonglistItemArray = (
  list: AnyListen.Resource.SongListItem[],
  name: string
): AnyListen.Resource.SongListItem[] => {
  return verifyArray(list, name, (item, index) => {
    if (!item) throw new Error('null item')
    list[index] = {
      id: getRequiredString(item.id, `${name} item id`),
      name: getRequiredString(item.name, `${name} item name`),
      author: getOptionalString(item.author),
      img: getOptionalString(item.img, 2048),
      play_count: getOptionalString(item.play_count, 64),
      time: getOptionalString(item.time, 64),
      total: getOptionalInt(item.total),
      desc: getOptionalStringOrNull(item.desc, 4096) ?? null,
    }
  })
}

const verifyMusicCommentArray = (
  list: AnyListen.Resource.MusicCommentItem[],
  name: string,
  depth = 0
): AnyListen.Resource.MusicCommentItem[] => {
  return verifyArray(list, name, (item, index) => {
    if (!item) throw new Error('null item')
    const id = getRequiredString(item.id, `${name} item id`)
    const userId = getOptionalString(item.userId)
    const userName = getOptionalString(item.userName) || ''
    const text = getRequiredString(item.text, `${name} item text`, 10 * 1024)
    const location = getOptionalString(item.location, 512)
    const time = getOptionalInt(item.time, 0)
    let avatar: string | undefined
    if (item.avatar != null) {
      const avatarValue = getOptionalString(item.avatar, 2048)
      if (avatarValue) {
        try {
          verifyUrl(avatarValue, `${name} item avatar`)
          avatar = avatarValue
        } catch {}
      }
    }
    let images: string[] | undefined
    if (Array.isArray(item.images)) {
      const imageList = item.images
        .map((img) => getOptionalString(img, 2048))
        .filter((img): img is string => {
          if (!img) return false
          try {
            verifyUrl(img, `${name} item image`)
            return true
          } catch {
            return false
          }
        })
      if (imageList.length) images = imageList
    }
    let reply: AnyListen.Resource.MusicCommentItem[] | undefined
    if (Array.isArray(item.reply) && depth < 5) {
      const replyList = verifyMusicCommentArray(item.reply, `${name} item reply`, depth + 1)
      if (replyList.length) reply = replyList
    }
    list[index] = {
      id,
      userId,
      userName,
      text,
      time,
      images,
      location,
      avatar,
      likedCount: getOptionalInt(item.likedCount),
      replyTotal: getOptionalInt(item.replyTotal),
      skipPage: typeof item.skipPage === 'boolean' ? item.skipPage : undefined,
      reply,
      replySkipPage: typeof item.replySkipPage === 'boolean' ? item.replySkipPage : undefined,
    }
  })
}

export const normalizeCatalogResult = (
  action: keyof AnyListen.IPCExtension.ResourceAction,
  params: Record<string, any>,
  result: any
): any => {
  switch (action) {
    case 'tipSearch':
      return Array.isArray(result)
        ? result.filter((s) => typeof s === 'string' && s.trim()).map((s) => substrLength(s))
        : []
    case 'hotSearch':
      return Array.isArray(result) ? result.filter((s) => s != null).map((s) => String(s)) : []
    case 'musicSearch':
      verifyListCommonResult(result, 'music search')
      verifyOnlineMusicArray(result.list, 'music search', params.source)
      return result
    case 'musicPic':
      if (Array.isArray(result)) {
        for (const url of result) verifyUrl(url, 'music pic')
      } else {
        verifyUrl(result, 'music pic')
      }
      return result
    case 'musicLyric':
      return verifyLyricInfo(result, 'lyric')
    case 'songlistSearch':
      verifyListCommonResult(result, 'songlist search')
      verifySonglistItemArray(result.list, 'songlist search')
      return result
    case 'songlistSorts':
      return verifyTagItemArray(result, 'songlist sorts')
    case 'songlistTags':
      return {
        tags: verifyArray(Array.isArray(result?.tags) ? result.tags : [], 'songlist tags', (item: any, idx: number) => {
          result.tags[idx] = {
            name: getRequiredString(item.name, 'songlist tag group name'),
            list: verifyTagItemArray(item.list ?? [], 'songlist tag group list'),
          }
        }),
        hotTags: verifyTagItemArray(Array.isArray(result?.hotTags) ? result.hotTags : [], 'songlist hot tags'),
      }
    case 'songlist':
      verifyListCommonResult(result, 'songlist')
      verifySonglistItemArray(result.list, 'songlist')
      return result
    case 'songlistDetail':
      verifyListCommonResult(result, 'songlist detail')
      return {
        total: result.total,
        page: result.page,
        limit: result.limit,
        list: verifyOnlineMusicArray(result.list, 'songlist detail', params.source),
        info: {
          name: getRequiredString(result.info?.name, 'songlist detail info name'),
          img: getOptionalString(result.info?.img, 2048),
          desc: getOptionalString(result.info?.desc, 4096),
          author: getOptionalString(result.info?.author),
          play_count: getOptionalString(result.info?.play_count, 64),
          date: getOptionalString(result.info?.date, 64),
        },
      }
    case 'topSongs':
      return verifyArray(result, 'topSongs', (item: any, idx: number) => {
        result[idx] = {
          id: getRequiredString(item.id, 'topSongs item id'),
          name: getRequiredString(item.name, 'topSongs item name'),
          pic: getOptionalString(item.pic, 2048),
        }
      })
    case 'topSongsDate':
      return verifyTagItemArray(result, 'topSongs date')
    case 'topSongsDetail':
      verifyListCommonResult(result, 'topSongs detail')
      return {
        total: result.total,
        page: result.page,
        limit: result.limit,
        list: verifyOnlineMusicArray(result.list, 'topSongs detail', params.source),
        info: {
          name: getRequiredString(result.info?.name, 'topSongs detail info name'),
          pic: getOptionalString(result.info?.pic, 2048),
          desc: getOptionalString(result.info?.desc, 4096),
          date: getOptionalString(result.info?.date, 64),
        },
      }
    case 'musicComment':
      verifyListCommonResult(result, 'music comment')
      verifyMusicCommentArray(result.list, 'music comment')
      return result
    default:
      return result
  }
}
