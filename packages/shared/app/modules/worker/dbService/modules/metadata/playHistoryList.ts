import { arrPush } from '@any-listen/common/utils'

import { dbPrepare, getDbScopedState } from '../../db'

const STATE_KEY = Symbol('playHistoryListState')
interface PlayHistoryState {
  playHistoryList: AnyListen.IPCPlayer.PlayHistoryListItem[] | undefined
}
const getState = () => getDbScopedState<PlayHistoryState>(STATE_KEY, () => ({ playHistoryList: undefined }))

const initPlayHistoryList = () => {
  const state = getState()
  if (state.playHistoryList) return state
  const result = dbPrepare<[], { field_value: string }>(`
    SELECT "field_value"
    FROM "main"."metadata"
    WHERE "field_name"='play_history_list'
  `).get() as { field_value: string } | null

  if (!result) {
    dbPrepare(`
      INSERT INTO "main"."metadata" ("field_name", "field_value")
      VALUES ('play_history_list', '[]')
    `).run()
    state.playHistoryList = []
    return state
  }
  try {
    state.playHistoryList = (JSON.parse(result.field_value) as AnyListen.IPCPlayer.PlayHistoryListItem[] | null) ?? []
  } catch {
    state.playHistoryList = []
  }
  return state
}
const savePlayHistoryList = () => {
  const state = getState()
  dbPrepare<string>(`
    UPDATE "main"."metadata"
    SET "field_value"=?
    WHERE "field_name"='play_history_list'
  `).run(JSON.stringify(state.playHistoryList))
}
/**
 * 获取播放历史列表
 */
export const queryMetadataPlayHistoryList = () => {
  return initPlayHistoryList().playHistoryList!
}

/**
 * 覆盖播放历史列表
 */
export const setMetadataPlayHistoryList = (ids: AnyListen.IPCPlayer.PlayHistoryListItem[]) => {
  const state = initPlayHistoryList()
  if (!state.playHistoryList!.length && !ids.length) return
  state.playHistoryList = ids
  savePlayHistoryList()
}

/**
 * 添加播放历史列表
 */
export const addMetadataPlayHistoryList = (ids: AnyListen.IPCPlayer.PlayHistoryListItem[]) => {
  const state = initPlayHistoryList()
  arrPush(state.playHistoryList!, ids)
  savePlayHistoryList()
}

/**
 * 添加播放历史列表
 */
export const removeMetadataPlayHistoryList = (idxs: number[]) => {
  const state = initPlayHistoryList()
  idxs.sort((a, b) => b - a)
  for (const idx of idxs) state.playHistoryList!.splice(idx, 1)
  savePlayHistoryList()
}
