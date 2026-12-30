import { dbPrepare, dbPrepareShared } from '../../db'

// TODO: 完善歌词读存

export interface Lyricnfo {
  id: string
  name: string
  singer: string
  interval: string | null
  lyric: string
  type: 'raw' | 'edited' | 'downloaded'
  time?: number
}

const RAW_LYRIC: Lyricnfo['type'] = 'raw'
const EDITED_LYRIC: Lyricnfo['type'] = 'edited'
const DOWNLOADED_LYRIC: Lyricnfo['type'] = 'downloaded'

/**
 * 创建歌词查询语句
 * @returns 查询语句
 */
export const createLyricQueryStatement = () => {
  return dbPrepareShared<string, Lyricnfo>(`
    SELECT "name", "singer", "interval", "lyric", "type", "time"
    FROM "main"."lyric"
    WHERE "id"=?
    `)
}

/**
 * 创建原始歌词查询语句
 * @returns 查询语句
 */
export const createRawLyricQueryStatement = () => {
  return dbPrepareShared<string, Lyricnfo>(`
    SELECT "name", "singer", "interval", "lyric", "time"
    FROM "main"."lyric"
    WHERE "id"=? AND "type"='${RAW_LYRIC}'
    `)
}

/**
 * 创建原始歌词插入语句
 * @returns 插入语句
 */
export const createRawLyricInsertStatement = () => {
  return dbPrepareShared<Lyricnfo>(`
    INSERT INTO "main"."lyric" ("id", "name", "singer", "interval", "lyric", "type", "time")
    VALUES (@id, @name, @singer, @interval, @lyric, '${RAW_LYRIC}', @time)`)
}

/**
 * 创建原始歌词清空语句
 * @returns 清空语句
 */
export const createRawLyricClearStatement = () => {
  return dbPrepareShared(`
    DELETE FROM "main"."lyric"
    WHERE "type"='${RAW_LYRIC}'
  `)
}

/**
 * 创建原始歌词删除语句
 * @returns 删除语句
 */
export const createRawLyricDeleteStatement = () => {
  return dbPrepareShared<string>(`
    DELETE FROM "main"."lyric"
    WHERE "id"=? AND "type"='${RAW_LYRIC}'
  `)
}

/**
 * 创建原始歌词更新语句
 * @returns 更新语句
 */
export const createRawLyricUpdateStatement = () => {
  return dbPrepareShared<Lyricnfo>(`
    UPDATE "main"."lyric"
    SET "text"=@text, "name"=@name, "singer"=@singer, "interval"=@interval
    WHERE "id"=@id AND "type"='${RAW_LYRIC}'`)
}

/**
 * 创建过期原始歌词清理语句
 * @returns 删除语句
 */
export const createRawLyricDeleteExpiredStatement = () => {
  return dbPrepareShared<number>(`
    DELETE FROM "main"."lyric"
    WHERE "type"='${RAW_LYRIC}' AND "time" < ?
  `)
}

/**
 * 创建原始歌词数量统计语句
 * @returns 统计语句
 */
export const createRawLyricCountStatement = () => {
  return dbPrepareShared<[], { count: number }>(`SELECT COUNT(*) as count FROM "main"."lyric" WHERE "type"='${RAW_LYRIC}'`)
}

/**
 * 创建已编辑歌词查询语句
 * @returns 查询语句
 */
export const createEditedLyricQueryStatement = () => {
  return dbPrepare<string, Lyricnfo>(`
    SELECT "name", "singer", "interval", "lyric"
    FROM "main"."lyric"
    WHERE "id"=? AND "type"='${EDITED_LYRIC}'
    `)
}

/**
 * 创建已编辑歌词插入语句
 * @returns 插入语句
 */
export const createEditedLyricInsertStatement = () => {
  return dbPrepare<Lyricnfo>(`
    INSERT INTO "main"."lyric" ("id", "name", "singer", "interval", "lyric", "type", "time")
    VALUES (@id, @name, @singer, @interval, @lyric, '${EDITED_LYRIC}', @time)`)
}

/**
 * 创建已编辑歌词清空语句
 * @returns 清空语句
 */
export const createEditedLyricClearStatement = () => {
  return dbPrepare(`
    DELETE FROM "main"."lyric"
    WHERE "type"='${EDITED_LYRIC}'
  `)
}

/**
 * 创建已编辑歌词删除语句
 * @returns 删除语句
 */
export const createEditedLyricDeleteStatement = () => {
  return dbPrepare<string>(`
    DELETE FROM "main"."lyric"
    WHERE "id"=? AND "type"='${EDITED_LYRIC}'
  `)
}

/**
 * 创建已编辑歌词更新语句
 * @returns 更新语句
 */
export const createEditedLyricUpdateStatement = () => {
  return dbPrepare<Lyricnfo>(`
    UPDATE "main"."lyric"
    SET "text"=@text, "name"=@name, "singer"=@singer, "interval"=@interval
    WHERE "id"=@id AND "type"='${EDITED_LYRIC}'`)
}

/**
 * 创建已编辑歌词数量统计语句
 * @returns 统计语句
 */
export const createEditedLyricCountStatement = () => {
  return dbPrepare<[], { count: number }>(`SELECT COUNT(*) as count FROM "main"."lyric" WHERE "type"='${EDITED_LYRIC}'`)
}

/**
 * 创建离线下载歌词查询语句
 * @returns 查询语句
 */
export const createDownloadedLyricQueryStatement = () => {
  return dbPrepare<string, Lyricnfo>(`
    SELECT "name", "singer", "interval", "lyric", "time"
    FROM "main"."lyric"
    WHERE "id"=? AND "type"='${DOWNLOADED_LYRIC}'
    `)
}

/**
 * 创建离线下载歌词插入语句
 * @returns 插入语句
 */
export const createDownloadedLyricInsertStatement = () => {
  return dbPrepare<Lyricnfo>(`
    INSERT INTO "main"."lyric" ("id", "name", "singer", "interval", "lyric", "type", "time")
    VALUES (@id, @name, @singer, @interval, @lyric, '${DOWNLOADED_LYRIC}', @time)`)
}

/**
 * 创建离线下载歌词删除语句
 * @returns 删除语句
 */
export const createDownloadedLyricDeleteStatement = () => {
  return dbPrepare<string>(`
    DELETE FROM "main"."lyric"
    WHERE "id"=? AND "type"='${DOWNLOADED_LYRIC}'
  `)
}
