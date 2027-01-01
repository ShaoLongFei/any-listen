import { getAccountDb } from '../../db'

export const searchHistoryList = (limit = 50): string[] => {
  const rows = getAccountDb().all<{ keyword: string }>(
    `SELECT "keyword" FROM "search_history"
     WHERE "account_id" = @account_id
     ORDER BY "searched_at" DESC
     LIMIT @limit`,
    { limit }
  )
  return rows.map((row) => row.keyword)
}

export const searchHistorySave = (keyword: string, searchedAt = Date.now()): void => {
  const trimmed = keyword.trim()
  if (!trimmed) return
  getAccountDb().run(
    `INSERT INTO "search_history" ("account_id", "keyword", "searched_at")
     VALUES (@account_id, @keyword, @searched_at)
     ON CONFLICT("account_id", "keyword") DO UPDATE SET
       "searched_at" = excluded."searched_at"`,
    { keyword: trimmed, searched_at: searchedAt }
  )
}

export const searchHistoryReplace = (keywords: ReadonlyArray<string>): void => {
  const scoped = getAccountDb()
  const baseTime = Date.now()
  scoped.transaction(() => {
    scoped.run('DELETE FROM "search_history" WHERE "account_id" = @account_id')
    const seen = new Set<string>()
    let offset = 0
    for (const raw of keywords) {
      const trimmed = raw.trim()
      if (!trimmed || seen.has(trimmed)) continue
      seen.add(trimmed)
      scoped.run(
        `INSERT INTO "search_history" ("account_id", "keyword", "searched_at")
         VALUES (@account_id, @keyword, @searched_at)`,
        { keyword: trimmed, searched_at: baseTime - offset }
      )
      offset += 1
    }
  })
}

export const searchHistoryClear = (): void => {
  getAccountDb().run('DELETE FROM "search_history" WHERE "account_id" = @account_id')
}
