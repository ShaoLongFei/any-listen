import { dbPrepareShared } from '../../db'

export interface MusicUrlInfo {
  id: string
  url: string
  time?: number
}

export interface MusicUrlRecord {
  id: string
  url: string
  time: number
}

/**
 * 创建歌曲url查询语句
 * @returns 查询语句
 */
export const createQueryStatement = () => {
  return dbPrepareShared<string, Pick<MusicUrlRecord, 'url' | 'time'>>(`
    SELECT "url", "time"
    FROM "main"."music_url"
    WHERE "id"=?
    `)
}

/**
 * 创建歌曲url插入语句
 * @returns 插入语句
 */
export const createInsertStatement = () => {
  return dbPrepareShared<MusicUrlRecord>(`
    INSERT INTO "main"."music_url" ("id", "url", "time")
    VALUES (@id, @url, @time)`)
}

/**
 * 创建歌曲url清空语句
 * @returns 清空语句
 */
export const createClearStatement = () => {
  return dbPrepareShared(`
    DELETE FROM "main"."music_url"
  `)
}

/**
 * 创建歌曲url删除语句
 * @returns 删除语句
 */
export const createDeleteStatement = () => {
  return dbPrepareShared<string>(`
    DELETE FROM "main"."music_url"
    WHERE "id"=?
  `)
}

/**
 * 创建歌曲url更新语句
 * @returns 更新语句
 */
export const createUpdateStatement = () => {
  return dbPrepareShared<MusicUrlRecord>(`
    UPDATE "main"."music_url"
    SET "url"=@url, "time"=@time
    WHERE "id"=@id`)
}

/**
 * 创建过期歌曲url清理语句
 * @returns 删除语句
 */
export const createDeleteExpiredStatement = () => {
  return dbPrepareShared<number>(`
    DELETE FROM "main"."music_url"
    WHERE "time" < ?
  `)
}

/**
 * 创建数量统计语句
 * @returns 统计语句
 */
export const createCountStatement = () => {
  return dbPrepareShared<[], { count: number }>('SELECT COUNT(*) as count FROM "main"."music_url"')
}
