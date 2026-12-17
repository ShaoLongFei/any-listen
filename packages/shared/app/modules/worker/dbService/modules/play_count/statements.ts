import { dbPrepare } from '../../db'

export interface PlayCountKey {
  name: string
  singer: string
}
export interface PlayCountAll extends PlayCountKey {
  count: number
  time: number
  meta?: string | null
}
export interface PlayCount extends PlayCountKey {
  count: number
}
export interface PlayTime extends PlayCountKey {
  time: number
}

export const createQueryStatement = () => {
  return dbPrepare<PlayCountKey, { count: number; time: number; meta: string | null }>(`
    SELECT "count", "time", "meta"
    FROM "main"."play_count"
    WHERE "name"=@name AND "singer"=@singer
    `)
}

export const createQueryAllStatement = () => {
  return dbPrepare<[], { name: string; singer: string; count: number; time: number; meta: string | null }>(`
    SELECT "name", "singer", "count", "time", "meta"
    FROM "main"."play_count"
    ORDER BY "count" DESC, "time" DESC
    `)
}

export const createUpsertStatement = () => {
  return dbPrepare<PlayCountAll>(`
    INSERT INTO "main"."play_count" ("name", "singer", "count", "time", "meta")
    VALUES (@name, @singer, @count, @time, @meta)
    ON CONFLICT("name","singer") DO UPDATE SET
      "count"=excluded."count",
      "time"=excluded."time",
      "meta"=excluded."meta"
  `)
}

export const createInsertStatement = () => {
  return dbPrepare<PlayCountAll>(`
    INSERT INTO "main"."play_count" ("name", "singer", "count", "time", "meta")
    VALUES (@name, @singer, @count, @time, @meta)`)
}

export const createClearStatement = () => {
  return dbPrepare(`
    DELETE FROM "main"."play_count"
  `)
}

export const createDeleteStatement = () => {
  return dbPrepare<PlayCountKey>(`
    DELETE FROM "main"."play_count"
    WHERE "name"=@name AND "singer"=@singer
  `)
}

export const createCountUpdateStatement = () => {
  return dbPrepare<PlayCount>(`
    UPDATE "main"."play_count"
    SET "count"=@count
    WHERE "name"=@name AND "singer"=@singer`)
}

export const createTimeUpdateStatement = () => {
  return dbPrepare<PlayTime>(`
    UPDATE "main"."play_count"
    SET "time"=@time
    WHERE "name"=@name AND "singer"=@singer`)
}

export const createCountStatement = () => {
  return dbPrepare<[], { count: number }>('SELECT COUNT(*) as count FROM "main"."play_count"')
}
