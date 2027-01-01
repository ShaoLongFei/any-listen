import { getAccountDb } from '../../db'

interface PlayListInfo {
  listId: string | null
  source: Koda.Player.SourceType
}

interface StoredOriginMeta {
  listId?: string | null
  source?: Koda.Player.SourceType
  index?: number
}

const VALID_SOURCES = new Set<Koda.Player.SourceType>(['local', 'songlist', 'topSongs', 'search', 'album'])

const parseOrigin = (raw: string | null | undefined): StoredOriginMeta => {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as StoredOriginMeta)
      : {}
  } catch {
    return {}
  }
}

export const queryMetadataPlayListInfo = (): PlayListInfo => {
  const row = getAccountDb().get<{ origin_json: string | null }>(
    `SELECT "origin_json" FROM "player_state" WHERE "account_id" = @account_id`
  )
  const meta = parseOrigin(row?.origin_json)
  const source = meta.source && VALID_SOURCES.has(meta.source) ? meta.source : 'local'
  return {
    listId: meta.listId ?? null,
    source,
  }
}

export const saveMetadataPlayListInfo = (id: string | null, source: Koda.Player.SourceType): void => {
  const scoped = getAccountDb()
  scoped.transaction(() => {
    const row = scoped.get<{ origin_json: string | null }>(
      `SELECT "origin_json" FROM "player_state" WHERE "account_id" = @account_id`
    )
    const meta = parseOrigin(row?.origin_json)
    if (meta.listId === id && meta.source === source) return
    meta.listId = id
    meta.source = VALID_SOURCES.has(source) ? source : 'local'
    scoped.run(
      `UPDATE "player_state"
       SET "origin_json" = @origin_json, "updated_at" = @updated_at
       WHERE "account_id" = @account_id`,
      { origin_json: JSON.stringify(meta), updated_at: Date.now() }
    )
  })
}
