/* eslint-disable @typescript-eslint/no-unnecessary-condition */
import { SPLIT_CHAR } from '@koda/common/constants'
import { parseDurationSec } from '@koda/common/trackNormalizer'

import { arrPushByPosition, arrShuffle, escapeRegExp, similar, sortInsert } from '@/shared'

export interface DislikeTrackProjection {
  readonly itemId: string
  readonly name: string
  readonly singer: string
}

/**
 * 获取不喜欢id列表（仅接收轻量 `{ itemId, name, singer }` 投影，避免整份 `MusicInfo` 跨线程克隆）
 */
export const getDislikeIds = (
  list: readonly DislikeTrackProjection[],
  dislikeInfo: {
    names: Set<string>
    musicNames: Set<string>
    singerNames: Set<string>
  }
) => {
  const hasDislike = (info: DislikeTrackProjection) => {
    const name = info.name?.replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim() ?? ''
    const singer =
      info.singer?.replaceAll(SPLIT_CHAR.DISLIKE_NAME, SPLIT_CHAR.DISLIKE_NAME_ALIAS).toLocaleLowerCase().trim() ?? ''

    return (
      dislikeInfo.musicNames.has(name) ||
      dislikeInfo.singerNames.has(singer) ||
      dislikeInfo.names.has(`${name}${SPLIT_CHAR.DISLIKE_NAME}${singer}`)
    )
  }

  const disableIds = new Set<string>()
  for (const m of list) {
    if (hasDislike(m)) disableIds.add(m.itemId)
  }

  return disableIds
}

const getIntv = (musicInfo: Koda.Music.MusicInfo) => parseDurationSec(musicInfo.interval) ?? 0

export type SortFieldName = 'name' | 'singer' | 'albumName' | 'interval' | 'createTime' | 'updateTime' | 'trackNo'

export type SortFieldType = 'up' | 'down' | 'random'
/**
 * 排序歌曲
 * @param list 歌曲列表
 * @param sortType 排序类型
 * @param fieldName 排序字段
 * @param localeId 排序语言
 * @returns
 */
export const sortListMusicInfo = async (
  list: Koda.Music.MusicInfo[],
  sortType: SortFieldType,
  fieldName: SortFieldName,
  localeId: string
) => {
  // console.log(sortType, fieldName, localeId)
  // const locale = new Intl.Locale(localeId)
  switch (sortType) {
    case 'random':
      arrShuffle(list)
      break
    case 'up':
      if (fieldName == 'interval') {
        list.sort((a, b) => {
          if (a.interval == null) {
            return b.interval == null ? 0 : -1
          }
          return b.interval == null ? 1 : getIntv(a) - getIntv(b)
        })
      } else if (fieldName == 'createTime' || fieldName == 'updateTime') {
        list.sort((a, b) => {
          let aTime = a.meta[fieldName]
          let bTime = b.meta[fieldName]
          if (aTime == null) {
            return bTime == null ? 0 : -1
          }
          return bTime == null ? 1 : aTime - bTime
        })
      } else {
        switch (fieldName) {
          case 'name':
          case 'singer':
            list.sort((a, b) => {
              if (a[fieldName] == null) {
                return b[fieldName] == null ? 0 : -1
              }
              return b[fieldName] == null ? 1 : a[fieldName].localeCompare(b[fieldName], localeId)
            })
            break
          case 'albumName':
            list.sort((a, b) => {
              if (a.meta.albumName == null) {
                return b.meta.albumName == null ? 0 : -1
              }
              return b.meta.albumName == null ? 1 : a.meta.albumName.localeCompare(b.meta.albumName, localeId)
            })
            break
          case 'trackNo':
            list.sort((a, b) => {
              if (a.meta.trackNo == null) {
                return b.meta.trackNo == null ? 0 : -1
              }
              return b.meta.trackNo == null ? 1 : a.meta.trackNo - b.meta.trackNo
            })
            list.sort((a, b) => {
              if (a.meta.discNo == null) {
                return b.meta.discNo == null ? 0 : -1
              }
              return b.meta.discNo == null ? 1 : a.meta.discNo - b.meta.discNo
            })
            break
        }
      }
      break
    case 'down':
      if (fieldName == 'interval') {
        list.sort((a, b) => {
          if (a.interval == null) {
            return b.interval == null ? 0 : 1
          }
          return b.interval == null ? -1 : getIntv(b) - getIntv(a)
        })
      } else if (fieldName == 'createTime' || fieldName == 'updateTime') {
        list.sort((a, b) => {
          let aTime = a.meta[fieldName]
          let bTime = b.meta[fieldName]
          if (aTime == null) {
            return bTime == null ? 0 : 1
          }
          return bTime == null ? -1 : bTime - aTime
        })
      } else {
        switch (fieldName) {
          case 'name':
          case 'singer':
            list.sort((a, b) => {
              if (a[fieldName] == null) {
                return b[fieldName] == null ? 0 : 1
              }
              return b[fieldName] == null ? -1 : b[fieldName].localeCompare(a[fieldName], localeId)
            })
            break
          case 'albumName':
            list.sort((a, b) => {
              if (a.meta.albumName == null) {
                return b.meta.albumName == null ? 0 : 1
              }
              return b.meta.albumName == null ? -1 : b.meta.albumName.localeCompare(a.meta.albumName, localeId)
            })
            break
          case 'trackNo':
            list.sort((a, b) => {
              if (a.meta.trackNo == null) {
                return b.meta.trackNo == null ? 0 : 1
              }
              return b.meta.trackNo == null ? -1 : b.meta.trackNo - a.meta.trackNo
            })
            list.sort((a, b) => {
              if (a.meta.discNo == null) {
                return b.meta.discNo == null ? 0 : 1
              }
              return b.meta.discNo == null ? -1 : b.meta.discNo - a.meta.discNo
            })
            break
        }
      }
      break
  }
  return list
}

const variantRxp = /(\(|（).+(\)|）)/g
const variantRxp2 = /\s|'|\.|,|，|&|"|、|\(|\)|（|）|`|~|-|<|>|\||\/|\]|\[/g
export interface DuplicateMusicItem {
  id: string
  index: number
  group: string
  musicInfo: Koda.Music.MusicInfo
}
/**
 * 过滤列表内重复的歌曲
 * @param list 歌曲列表
 * @param isFilterVariant 是否过滤 Live Explicit 等歌曲名
 * @returns
 */
export const filterDuplicateMusic = async (list: Koda.Music.MusicInfo[], isFilterVariant = true) => {
  const listMap = new Map<string, DuplicateMusicItem[]>()
  const duplicateList = new Set<string>()
  const handleFilter = (name: string, index: number, musicInfo: Koda.Music.MusicInfo) => {
    if (listMap.has(name)) {
      const targetMusicInfo = listMap.get(name)
      targetMusicInfo!.push({
        id: musicInfo.id,
        index,
        musicInfo,
        group: name,
      })
      duplicateList.add(name)
    } else {
      listMap.set(name, [
        {
          id: musicInfo.id,
          index,
          musicInfo,
          group: name,
        },
      ])
    }
  }
  if (isFilterVariant) {
    list.forEach((musicInfo, index) => {
      let musicInfoName = musicInfo.name.toLowerCase().replace(variantRxp, '').replace(variantRxp2, '')
      musicInfoName ||= musicInfo.name.toLowerCase().replace(/\s+/g, '')
      handleFilter(musicInfoName, index, musicInfo)
    })
  } else {
    list.forEach((musicInfo, index) => {
      const musicInfoName = musicInfo.name.toLowerCase().trim()
      handleFilter(musicInfoName, index, musicInfo)
    })
  }
  // console.log(duplicateList)
  const duplicateNames = Array.from(duplicateList)
  duplicateNames.sort((a, b) => a.localeCompare(b))
  return duplicateNames.map((name) => listMap.get(name)!).flat()
}

export const searchListMusic = (list: Koda.Music.MusicInfo[], text: string) => {
  const fullMathNameResults = new Set<Koda.Music.MusicInfo>()
  const fullMathSingerResults = new Set<Koda.Music.MusicInfo>()
  const fullMathAlbumResults = new Set<Koda.Music.MusicInfo>()
  const textLower = text.toLowerCase()
  for (const mInfo of list) {
    if (mInfo.name?.toLowerCase().includes(textLower)) {
      fullMathNameResults.add(mInfo)
    } else if (mInfo.singer?.toLowerCase().includes(textLower)) {
      fullMathSingerResults.add(mInfo)
    } else if (mInfo.meta.albumName?.toLowerCase().includes(textLower)) {
      fullMathAlbumResults.add(mInfo)
    }
  }
  let result: Koda.Music.MusicInfo[] = []
  let rxp = new RegExp(
    `${text
      .split('')
      .map((s) => escapeRegExp(s))
      .join('.*')}.*`,
    'i'
  )
  for (const mInfo of list) {
    if (fullMathNameResults.has(mInfo) || fullMathSingerResults.has(mInfo) || fullMathAlbumResults.has(mInfo)) continue

    const str = `${mInfo.name}${mInfo.singer}${mInfo.meta.albumName ? mInfo.meta.albumName : ''}`
    if (rxp.test(str)) result.push(mInfo)
  }

  const sortedList: Array<{ num: number; data: Koda.Music.MusicInfo }> = []

  for (const mInfo of result) {
    sortInsert(sortedList, {
      num: similar(text, `${mInfo.name}${mInfo.singer}${mInfo.meta.albumName ? mInfo.meta.albumName : ''}`),
      data: mInfo,
    })
  }
  return [
    ...fullMathNameResults.values(),
    ...fullMathSingerResults.values(),
    ...fullMathAlbumResults.values(),
    ...sortedList.map((item) => item.data).reverse(),
  ]
}

/**
 * 搜索命令
 * @param list 命令列表
 * @param text 搜索文本
 * @returns 搜索结果
 */
export const searchCommand = (list: Koda.Extension.Command[], text: string) => {
  const fullMathCommandResults = new Set<Koda.Extension.Command>()
  const fullMathNameResults = new Set<Koda.Extension.Command>()
  const fullMathDescResults = new Set<Koda.Extension.Command>()
  const textLower = text.toLowerCase()
  for (const c of list) {
    if (c.command?.toLowerCase().includes(textLower)) {
      fullMathCommandResults.add(c)
    } else if (c.name?.toLowerCase().includes(textLower)) {
      fullMathNameResults.add(c)
    } else if (c.description?.toLowerCase().includes(textLower)) {
      fullMathDescResults.add(c)
    }
  }
  let result: Koda.Extension.Command[] = []
  let rxp = new RegExp(
    `${text
      .split('')
      .map((s) => escapeRegExp(s))
      .join('.*')}.*`,
    'i'
  )
  for (const c of list) {
    if (fullMathCommandResults.has(c) || fullMathNameResults.has(c) || fullMathDescResults.has(c)) continue

    const str = `${c.command}${c.name}${c.description ? c.description : ''}`
    if (rxp.test(str)) result.push(c)
  }

  const sortedList: Array<{ num: number; data: Koda.Extension.Command }> = []

  for (const c of result) {
    sortInsert(sortedList, {
      num: similar(text, `${c.command}${c.name}${c.description ? c.description : ''}`),
      data: c,
    })
  }
  return [
    ...fullMathCommandResults.values(),
    ...fullMathNameResults.values(),
    ...fullMathDescResults.values(),
    ...sortedList.map((item) => item.data).reverse(),
  ]
}

/**
 * 创建排序后的列表
 * @param list 原始列表
 * @param position 新位置
 * @param ids 要调整顺序的歌曲id
 * @returns
 */
export const createSortedList = (list: Koda.Music.MusicInfo[], position: number, ids: string[]) => {
  const infos: Koda.Music.MusicInfo[] = []
  const map = new Map<string, Koda.Music.MusicInfo>()
  for (const item of list) map.set(item.id, item)
  for (const id of ids) {
    // ids 来自 UI 快照，歌曲可能已被删除，失效 id 不能把 undefined 带进列表
    const info = map.get(id)
    if (!info) continue
    infos.push(info)
    map.delete(id)
  }
  list = list.filter((mInfo) => map.has(mInfo.id))
  arrPushByPosition(list, infos, Math.min(position, list.length))
  return list
}
