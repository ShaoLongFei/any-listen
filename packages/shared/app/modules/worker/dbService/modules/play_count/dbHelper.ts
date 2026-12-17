import { getDB } from '../../db'
import {
  type PlayCount,
  type PlayCountAll,
  type PlayCountKey,
  type PlayTime,
  createClearStatement,
  createCountStatement,
  createCountUpdateStatement,
  createDeleteStatement,
  createInsertStatement,
  createQueryAllStatement,
  createQueryStatement,
  createTimeUpdateStatement,
  createUpsertStatement,
} from './statements'

export const queryPlayCount = (key: PlayCountKey) => {
  return createQueryStatement().get(key)
}

export const queryAllPlayCounts = () => {
  return createQueryAllStatement().all()
}

export const upsertPlayCount = (info: PlayCountAll) => {
  createUpsertStatement().run({
    ...info,
    meta: info.meta ?? null,
  })
}

export const insertPlayCount = (list: PlayCountAll[]) => {
  const db = getDB()
  const insertStatement = createInsertStatement()
  db.transaction((items: PlayCountAll[]) => {
    for (const info of items) insertStatement.run({ ...info, meta: info.meta ?? null })
  })(list)
}

export const deletePlayCount = (ids: PlayCountKey[]) => {
  const db = getDB()
  const deleteStatement = createDeleteStatement()
  db.transaction((items: PlayCountKey[]) => {
    for (const id of items) deleteStatement.run(id)
  })(ids)
}

export const updatePlayCount = (info: PlayCount) => {
  createCountUpdateStatement().run(info)
}

export const updatePlayTime = (info: PlayTime) => {
  createTimeUpdateStatement().run(info)
}

export const clearPlayCount = () => {
  createClearStatement().run()
}

export const countPlayCount = () => {
  return createCountStatement().get()!.count
}
