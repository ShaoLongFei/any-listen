import { getSharedDB } from '../../db'
import {
  type MusicUrlInfo,
  type MusicUrlRecord,
  createClearStatement,
  createCountStatement,
  createDeleteExpiredStatement,
  createDeleteStatement,
  createInsertStatement,
  createQueryStatement,
} from './statements'

/**
 * 查询歌曲url记录
 * @param id 歌曲id
 * @returns url与写入时间
 */
export const queryMusicUrl = (id: string) => {
  const queryStatement = createQueryStatement()
  return queryStatement.get(id) ?? null
}

/**
 * 批量插入歌曲url
 * @param urlInfo 列表
 */
export const inertMusicUrl = (urlInfo: MusicUrlInfo[]) => {
  const db = getSharedDB()
  const now = Date.now()
  const insertStatement = createInsertStatement()
  db.transaction((items: MusicUrlRecord[]) => {
    for (const info of items) insertStatement.run(info)
  })(urlInfo.map((info) => ({ ...info, time: info.time ?? now })))
}

/**
 * 批量删除歌曲url
 * @param ids 列表
 */
export const deleteMusicUrl = (ids: string[]) => {
  const db = getSharedDB()
  const deleteStatement = createDeleteStatement()
  db.transaction((ids: string[]) => {
    for (const id of ids) deleteStatement.run(id)
  })(ids)
}

/**
 * 批量更新歌曲url
 * @param urlInfo 列表
 */
// export const updateMusicUrl = (urlInfo: MusicUrlInfo[]) => {
//   const db = getDB()
//   const updateStatement = createUpdateStatement()
//   db.transaction((urlInfo: MusicUrlInfo[]) => {
//     for (const info of urlInfo) updateStatement.run(info)
//   })(urlInfo)
// }

/**
 * 清空歌曲url
 */
export const clearMusicUrl = () => {
  const clearStatement = createClearStatement()
  clearStatement.run()
}

/**
 * 清理过期歌曲url
 */
export const deleteExpiredMusicUrl = (cutoff: number) => {
  const deleteExpiredStatement = createDeleteExpiredStatement()
  deleteExpiredStatement.run(cutoff)
}

/**
 * 统计歌曲信息数量
 */
export const countMusicUrl = () => {
  const countStatement = createCountStatement()
  return countStatement.get()!.count
}
