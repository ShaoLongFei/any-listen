import { getDB, getSharedDB } from '../../db'
import type { Lyricnfo } from './statements'
import {
  createDownloadedLyricDeleteStatement,
  createDownloadedLyricInsertStatement,
  createDownloadedLyricQueryStatement,
  createEditedLyricClearStatement,
  createEditedLyricCountStatement,
  createEditedLyricDeleteStatement,
  createEditedLyricInsertStatement,
  createEditedLyricQueryStatement,
  createEditedLyricUpdateStatement,
  createRawLyricClearStatement,
  createRawLyricCountStatement,
  createRawLyricDeleteExpiredStatement,
  createRawLyricDeleteStatement,
  createRawLyricInsertStatement,
  createRawLyricQueryStatement,
  createRawLyricUpdateStatement,
} from './statements'

/**
 * 查询歌词（按 edited > downloaded > raw 顺序）
 * @param id 歌曲id
 * @returns 歌词信息
 */
export const queryLyric = (id: string): Lyricnfo[] => {
  const results: Lyricnfo[] = []
  const edited = queryEditedLyric(id)
  if (edited) results.push({ ...edited, type: 'edited' })
  const downloaded = queryDownloadedLyric(id)
  if (downloaded) results.push({ ...downloaded, type: 'downloaded' })
  const raw = queryRawLyric(id)
  if (raw) results.push({ ...raw, type: 'raw' })
  return results
}

/**
 * 查询原始歌词
 * @param id 歌曲id
 * @returns 歌词信息
 */
export const queryRawLyric = (id: string) => {
  const rawLyricQueryStatement = createRawLyricQueryStatement()
  return rawLyricQueryStatement.get(id)
}

/**
 * 插入原始歌词
 * @param lyric 列表
 */
export const inertRawLyric = (lyric: Lyricnfo) => {
  const db = getSharedDB()
  const rawLyricInsertStatement = createRawLyricInsertStatement()
  const rawLyricDeleteStatement = createRawLyricDeleteStatement()
  const record: Lyricnfo = { ...lyric, time: lyric.time ?? Date.now() }
  db.transaction((item: Lyricnfo) => {
    rawLyricDeleteStatement.run(item.id)
    rawLyricInsertStatement.run(item)
  })(record)
}

/**
 * 批量删除原始歌词
 * @param ids 列表
 */
export const deleteRawLyric = (ids: string[]) => {
  const db = getSharedDB()
  const rawLyricDeleteStatement = createRawLyricDeleteStatement()
  db.transaction((ids: string[]) => {
    for (const id of ids) rawLyricDeleteStatement.run(id)
  })(ids)
}

/**
 * 更新原始歌词
 * @param lyric 列表
 */
export const updateRawLyric = (lyric: Lyricnfo) => {
  const db = getSharedDB()
  const rawLyricUpdateStatement = createRawLyricUpdateStatement()
  db.transaction((lyric: Lyricnfo) => {
    rawLyricUpdateStatement.run(lyric)
  })(lyric)
}

/**
 * 清空原始歌词
 */
export const clearRawLyric = () => {
  const rawLyricClearStatement = createRawLyricClearStatement()
  rawLyricClearStatement.run()
}

/**
 * 清理过期原始歌词
 */
export const deleteExpiredRawLyric = (cutoff: number) => {
  const deleteExpiredStatement = createRawLyricDeleteExpiredStatement()
  deleteExpiredStatement.run(cutoff)
}

/**
 * 统计已编辑歌词数量
 */
export const countRawLyric = () => {
  const countStatement = createRawLyricCountStatement()
  return countStatement.get()!.count
}

/**
 * 查询已编辑歌词
 * @param id 歌曲id
 * @returns 歌词信息
 */
export const queryEditedLyric = (id: string) => {
  const rawLyricQueryStatement = createEditedLyricQueryStatement()
  return rawLyricQueryStatement.get(id)
}

/**
 * 批量插入已编辑歌词
 * @param lyric 列表
 */
export const inertEditedLyric = (lyric: Lyricnfo) => {
  const db = getDB()
  const rawLyricInsertStatement = createEditedLyricInsertStatement()
  const rawLyricDeleteStatement = createEditedLyricDeleteStatement()
  const record: Lyricnfo = { ...lyric, time: lyric.time ?? Date.now() }
  db.transaction((item: Lyricnfo) => {
    rawLyricDeleteStatement.run(item.id)
    rawLyricInsertStatement.run(item)
  })(record)
}

/**
 * 批量删除已编辑歌词
 * @param ids 列表
 */
export const deleteEditedLyric = (ids: string[]) => {
  const db = getDB()
  const rawLyricDeleteStatement = createEditedLyricDeleteStatement()
  db.transaction((ids: string[]) => {
    for (const id of ids) rawLyricDeleteStatement.run(id)
  })(ids)
}

/**
 * 批量更新已编辑歌词
 * @param lyric 列表
 */
export const updateEditedLyric = (lyric: Lyricnfo) => {
  const db = getDB()
  const rawLyricUpdateStatement = createEditedLyricUpdateStatement()
  db.transaction((lyric: Lyricnfo) => {
    rawLyricUpdateStatement.run(lyric)
  })(lyric)
}

/**
 * 清空已编辑歌词
 */
export const clearEditedLyric = () => {
  const rawLyricClearStatement = createEditedLyricClearStatement()
  rawLyricClearStatement.run()
}

/**
 * 统计已编辑歌词数量
 */
export const countEditedLyric = () => {
  const countStatement = createEditedLyricCountStatement()
  return countStatement.get()!.count
}

/**
 * 查询离线下载歌词
 * @param id 歌曲id
 * @returns 歌词信息
 */
export const queryDownloadedLyric = (id: string) => {
  return createDownloadedLyricQueryStatement().get(id)
}

/**
 * 插入或覆盖离线下载歌词
 * @param lyric 歌词信息
 */
export const insertDownloadedLyric = (lyric: Lyricnfo) => {
  const db = getDB()
  const deleteStatement = createDownloadedLyricDeleteStatement()
  const insertStatement = createDownloadedLyricInsertStatement()
  const record: Lyricnfo = { ...lyric, time: lyric.time ?? Date.now() }
  db.transaction((item: Lyricnfo) => {
    deleteStatement.run(item.id)
    insertStatement.run(item)
  })(record)
}

/**
 * 批量删除离线下载歌词
 * @param ids 歌曲id列表
 */
export const deleteDownloadedLyricRows = (ids: string[]) => {
  const db = getDB()
  const deleteStatement = createDownloadedLyricDeleteStatement()
  db.transaction((targetIds: string[]) => {
    for (const id of targetIds) deleteStatement.run(id)
  })(ids)
}
