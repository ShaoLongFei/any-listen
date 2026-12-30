import type Database from 'better-sqlite3'

import {
  queryLocalMusicInfo as queryLocalMusicInfoByList,
  updateLocalMusicInfo as updateLocalMusicInfoByList,
} from './modules/music_library/dbHelper'
import {
  queryLocalMusicInfo as queryLocalMusicInfoByPlayList,
  updateLocalMusicInfo as updateLocalMusicInfoByPlayList,
} from './modules/play_list/dbHelper'
import tables, { DB_VERSION } from './tables'

const updateDBVersion = (db: Database.Database) => {
  db.prepare('UPDATE "main"."metadata" SET "field_value"=@value WHERE "field_name"=@name').run({
    name: 'db_version',
    value: DB_VERSION,
  })
}
const migrateV1 = (db: Database.Database) => {
  const sql = `
    BEGIN TRANSACTION;
    -- 1. rename old table
    ALTER TABLE play_list_music_info RENAME TO play_list_music_info_old;

    -- 2. create new table
    ${tables.get('play_list_music_info')}

    -- 3. data migration
    INSERT INTO play_list_music_info (item_id, position, played, play_later, id, list_id, name, singer, interval, is_local, meta, source)
    SELECT item_id, position, played, play_later, id, list_id, name, singer, interval, is_local, meta, 0 AS source
    FROM play_list_music_info_old;

    -- 4. drop old table
    DROP TABLE play_list_music_info_old;
    COMMIT;
  `
  db.exec(sql)
  updateDBVersion(db)
}
const migrateV2 = (machineId: string) => {
  // db.prepare('')
  const list = queryLocalMusicInfoByList()
  for (const item of list) {
    const meta = JSON.parse(item.meta) as { deviceId?: string }
    meta.deviceId ||= machineId
    item.meta = JSON.stringify(meta)
  }
  updateLocalMusicInfoByList(list)
  const plist = queryLocalMusicInfoByPlayList()
  for (const item of plist) {
    const meta = JSON.parse(item.meta) as { deviceId?: string }
    meta.deviceId ||= machineId
    item.meta = JSON.stringify(meta)
  }
  updateLocalMusicInfoByPlayList(plist)
}

const migrateV3 = (db: Database.Database) => {
  const now = Date.now()
  const sql = `
    BEGIN TRANSACTION;
    ALTER TABLE music_url RENAME TO music_url_old;
    ${tables.get('music_url')}
    INSERT INTO music_url (id, url, time)
    SELECT id, url, ${now} AS time
    FROM music_url_old;
    DROP TABLE music_url_old;

    ALTER TABLE lyric RENAME TO lyric_old;
    ${tables.get('lyric')}
    INSERT INTO lyric (id, name, singer, interval, lyric, type, time)
    SELECT id, name, singer, interval, lyric, type, ${now} AS time
    FROM lyric_old;
    DROP TABLE lyric_old;
    COMMIT;
  `
  db.exec(sql)
}

const migrateV4 = (db: Database.Database) => {
  const keys = [
    'downloaded_tracks',
    'idx_dl_tracks_single',
    'download_collections',
    'idx_dl_collections_updated',
    'download_collection_tracks',
    'idx_dl_col_tracks_order',
    'idx_dl_col_tracks_ref',
    'download_tasks',
    'idx_dl_tasks_status',
  ] as const
  const statements = keys.map((key) => {
    const ddl = tables.get(key)
    if (!ddl) throw new Error(`Missing DDL for table/index: ${key}`)
    return ddl.replace('CREATE TABLE ', 'CREATE TABLE IF NOT EXISTS ').replace('CREATE INDEX ', 'CREATE INDEX IF NOT EXISTS ')
  })
  db.exec(`
    BEGIN TRANSACTION;
    ${statements.join('\n')}
    COMMIT;
  `)
}

export default (db: Database.Database, machineId: string) => {
  // PRAGMA user_version = x
  // console.log(db.prepare('PRAGMA user_version').get().user_version)
  // https://github.com/WiseLibs/better-sqlite3/issues/668#issuecomment-1145285728
  const dbVersion = (
    db.prepare<[string]>('SELECT "field_value" FROM "main"."metadata" WHERE "field_name" = ?').get('db_version') as {
      field_value: string
    }
  ).field_value
  switch (dbVersion) {
    case '1':
      migrateV1(db)
    // fall through
    case '2':
      migrateV2(machineId)
    // fall through
    case '3':
      migrateV3(db)
    // fall through
    case '4':
      migrateV4(db)
      updateDBVersion(db)
      break
  }
}
