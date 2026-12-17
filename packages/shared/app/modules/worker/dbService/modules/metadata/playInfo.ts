import { dbPrepare, getDbScopedState } from '../../db'

const STATE_KEY = Symbol('playInfoState')
interface PlayInfoState {
  playInfo: AnyListen.Player.SavedPlayInfo | undefined
}
const getState = () => getDbScopedState<PlayInfoState>(STATE_KEY, () => ({ playInfo: undefined }))

const init = () => {
  const state = getState()
  if (state.playInfo !== undefined) return state.playInfo
  const result = dbPrepare<[], { field_value: string }>(`
    SELECT "field_value"
    FROM "main"."metadata"
    WHERE "field_name"='play_info'
  `).get()
  const data = result?.field_value
  if (data) {
    try {
      state.playInfo = JSON.parse(data) as AnyListen.Player.SavedPlayInfo
      return state.playInfo
    } catch {}
  }
  state.playInfo = {
    index: -1,
    time: 0,
    maxTime: 0,
    historyIndex: -1,
    lastTrackId: null,
    isLinkedList: true,
  }
  return state.playInfo
}
/**
 * 获取播放信息
 */
export const queryMetadataPlayInfo = () => {
  return init()
}
/**
 * 保存播放信息
 * @param info
 */
export const saveMetadataPlayInfo = (info: AnyListen.Player.SavedPlayInfo) => {
  const state = getState()
  state.playInfo = info
  dbPrepare<string>(
    `
    INSERT INTO "main"."metadata" ("field_name", "field_value")
    VALUES ('play_info', ?)
  `
  ).run(JSON.stringify(state.playInfo))
}
