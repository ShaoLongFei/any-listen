import { dbPrepare, getDbScopedState } from '../../db'

interface PlayListInfo {
  listId: null | string
  source: AnyListen.Player.SourceType
}
const STATE_KEY = Symbol('playListInfoState')
interface PlayListInfoState {
  playListInfo: PlayListInfo | undefined
}
const getState = () => getDbScopedState<PlayListInfoState>(STATE_KEY, () => ({ playListInfo: undefined }))

const initPlayListInfo = () => {
  const state = getState()
  if (state.playListInfo !== undefined) return state.playListInfo
  const result = dbPrepare<[], { field_value: string }>(`
    SELECT "field_value"
    FROM "main"."metadata"
    WHERE "field_name"='play_list_id'
  `).get()
  const data = result?.field_value
  if (data) {
    try {
      const parsed = JSON.parse(data) as PlayListInfo
      if (typeof parsed != 'object') throw new Error('not object')
      if ((parsed as unknown as { isOnline: boolean }).isOnline) {
        // 兼容旧版本，在线列表不再保存 source 字段
        parsed.source = (parsed as unknown as { isOnline: boolean }).isOnline ? 'songlist' : 'local'
        delete (parsed as unknown as { isOnline?: boolean }).isOnline
      }
      state.playListInfo = parsed
      return parsed
    } catch {}
  }
  state.playListInfo = {
    listId: null,
    source: 'local',
  }
  return state.playListInfo
}
/**
 * 获取播放列表id
 */
export const queryMetadataPlayListInfo = () => {
  return initPlayListInfo()
}
/**
 * 保存播放列表id
 * @param id
 */
export const saveMetadataPlayListInfo = (id: string | null, source: AnyListen.Player.SourceType) => {
  const playListInfo = initPlayListInfo()
  if (playListInfo.listId == id) return
  playListInfo.listId = id
  playListInfo.source = source
  dbPrepare<string>(
    `
    INSERT INTO "main"."metadata" ("field_name", "field_value")
    VALUES ('play_list_id', ?)
  `
  ).run(JSON.stringify(playListInfo))
}
