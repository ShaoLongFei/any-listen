import { SPLIT_CHAR } from '@koda/common/constants'
import { toMD5 } from '@koda/nodejs'

import { getAccountDb } from '../../db'

interface DislikeRuleRow {
  id: number
  match_kind: 'track' | 'title' | 'singer'
  track_name: string | null
  singer: string | null
  raw_rule: string
  created_at: number
}

interface ParsedRule {
  matchKind: 'track' | 'title' | 'singer'
  trackName: string | null
  singer: string | null
  rawRule: string
}

const parseRuleLine = (rawLine: string): ParsedRule | null => {
  const trimmed = rawLine.trim()
  if (!trimmed) return null
  const [rawName, rawSinger] = trimmed.split(SPLIT_CHAR.DISLIKE_NAME)
  const name = rawName ? rawName.toLowerCase().trim() : ''
  const singer = rawSinger ? rawSinger.toLowerCase().trim() : ''
  if (name && singer) {
    return {
      matchKind: 'track',
      trackName: name,
      singer,
      rawRule: `${name}${SPLIT_CHAR.DISLIKE_NAME}${singer}`,
    }
  }
  if (name) {
    return {
      matchKind: 'title',
      trackName: name,
      singer: null,
      rawRule: name,
    }
  }
  if (singer) {
    return {
      matchKind: 'singer',
      trackName: null,
      singer,
      rawRule: `${SPLIT_CHAR.DISLIKE_NAME}${singer}`,
    }
  }
  return null
}

export const queryDislikeRules = (): DislikeRuleRow[] => {
  return getAccountDb().all<DislikeRuleRow>(
    `SELECT "id", "match_kind", "track_name", "singer", "raw_rule", "created_at"
     FROM "dislike_rules"
     WHERE "account_id" = @account_id
     ORDER BY "id" ASC`
  )
}

export const getDislikeListInfo = (): Koda.Dislike.DislikeInfo => {
  const rows = queryDislikeRules()
  const names = new Set<string>()
  const singerNames = new Set<string>()
  const musicNames = new Set<string>()
  const ruleLines: string[] = []

  for (const row of rows) {
    if (row.match_kind === 'track' && row.track_name && row.singer) {
      const rule = `${row.track_name}${SPLIT_CHAR.DISLIKE_NAME}${row.singer}`
      names.add(rule)
      ruleLines.push(rule)
    } else if (row.match_kind === 'title' && row.track_name) {
      musicNames.add(row.track_name)
      ruleLines.push(row.track_name)
    } else if (row.match_kind === 'singer' && row.singer) {
      singerNames.add(row.singer)
      ruleLines.push(`${SPLIT_CHAR.DISLIKE_NAME}${row.singer}`)
    }
  }

  return {
    names: Array.from(names),
    singerNames: Array.from(singerNames),
    musicNames: Array.from(musicNames),
    rules: Array.from(new Set(ruleLines)).join('\n'),
  }
}

export const getDislikeRules = (): string => {
  return getDislikeListInfo().rules
}

export const getDislikeRulesMD5 = (): string => {
  return toMD5(getDislikeListInfo().rules)
}

export const dislikeInfoAdd = async (lists: Koda.Dislike.DislikeMusicInfo[]): Promise<void> => {
  if (!lists.length) return
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    for (const info of lists) {
      const parsed = parseRuleLine(`${info.name ?? ''}${SPLIT_CHAR.DISLIKE_NAME}${info.singer ?? ''}`)
      if (!parsed) continue
      scoped.run(
        `INSERT OR IGNORE INTO "dislike_rules" (
           "account_id", "match_kind", "track_name", "singer", "raw_rule", "created_at"
         ) VALUES (
           @account_id, @match_kind, @track_name, @singer, @raw_rule, @created_at
         )`,
        {
          match_kind: parsed.matchKind,
          track_name: parsed.trackName,
          singer: parsed.singer,
          raw_rule: parsed.rawRule,
          created_at: now,
        }
      )
    }
  })
}

export const dislikeInfoOverwrite = async (rules: string): Promise<void> => {
  const scoped = getAccountDb()
  const now = Date.now()
  scoped.transaction(() => {
    scoped.run('DELETE FROM "dislike_rules" WHERE "account_id" = @account_id')
    for (const line of rules.split('\n')) {
      const parsed = parseRuleLine(line)
      if (!parsed) continue
      scoped.run(
        `INSERT OR IGNORE INTO "dislike_rules" (
           "account_id", "match_kind", "track_name", "singer", "raw_rule", "created_at"
         ) VALUES (
           @account_id, @match_kind, @track_name, @singer, @raw_rule, @created_at
         )`,
        {
          match_kind: parsed.matchKind,
          track_name: parsed.trackName,
          singer: parsed.singer,
          raw_rule: parsed.rawRule,
          created_at: now,
        }
      )
    }
  })
}
