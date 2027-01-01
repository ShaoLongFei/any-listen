"""Insert/check synthetic Greenfield Schema v1 playback records in an OFFLINE isolated canary app.db only."""
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time

CANARY_ROOT = Path('/srv/any-listen-canary')
DEFAULT_ACCOUNT_ID = '__default__'
SCHEMA_V1_VERSION = 1
SPARSE_STEP = 1024.0
PLAYLIST_ID = 'canary-list'
FIXTURE_TRACKS = (
    ('kw:canary-track-0', 'kw', 'canary-track-0', 'Fixture A', 1.0 * SPARSE_STEP),
    ('kw:canary-track-1', 'kw', 'canary-track-1', 'Fixture B', 2.0 * SPARSE_STEP),
)


def is_allowed_canary_db(db_path: Path) -> bool:
    if db_path.name != 'app.db':
        return False

    canary_root = CANARY_ROOT.resolve()
    if canary_root in db_path.parents and db_path.parent != canary_root:
        return True

    if os.environ.get('CANARY_ALLOW_TMP_DIR') == '1':
        tmp_root = Path(tempfile.gettempdir()).resolve()
        if tmp_root in db_path.parents and db_path.parent != tmp_root:
            rel_parts = db_path.relative_to(tmp_root).parts
            if rel_parts and rel_parts[0].startswith(('koda-canary-', 'any-listen-canary-')):
                return True

    return False


def main(argv: list[str]) -> None:
    if len(argv) not in (2, 3):
        raise SystemExit('usage: seed-canary-library.py <seed|check> <path/to/app.db> [account_id]')

    mode = argv[0]
    raw_path = argv[1]
    account_id = argv[2] if len(argv) == 3 and argv[2] else DEFAULT_ACCOUNT_ID

    p = Path(raw_path).resolve(strict=True)
    if mode not in ('seed', 'check') or not is_allowed_canary_db(p):
        raise SystemExit('expected seed/check and an isolated canary app.db database')

    uri = p.as_uri() + ('?mode=rw' if mode == 'seed' else '?mode=ro')
    with sqlite3.connect(uri, uri=True) as db:
        db.execute('PRAGMA foreign_keys = ON')
        version_row = db.execute('PRAGMA user_version').fetchone()
        if version_row != (SCHEMA_V1_VERSION,):
            raise SystemExit(
                f'expected Greenfield Schema v{SCHEMA_V1_VERSION} (PRAGMA user_version={SCHEMA_V1_VERSION}), got {version_row}'
            )

        if mode == 'seed':
            now_ms = int(time.time() * 1000)
            db.execute(
                '''
                INSERT INTO playlists (
                    account_id, id, kind, parent_id, name, description,
                    cover_url, sort_order, play_count, sync_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(account_id, id) DO UPDATE SET
                    kind = excluded.kind,
                    parent_id = excluded.parent_id,
                    name = excluded.name,
                    description = excluded.description,
                    cover_url = excluded.cover_url,
                    sort_order = excluded.sort_order,
                    play_count = excluded.play_count,
                    sync_json = excluded.sync_json,
                    updated_at = excluded.updated_at
                ''',
                (
                    account_id,
                    PLAYLIST_ID,
                    'user',
                    None,
                    'Canary fixture',
                    '',
                    None,
                    90.0 * SPARSE_STEP,
                    0,
                    None,
                    now_ms,
                    now_ms,
                ),
            )
            for track_key, platform, song_id, title, position in FIXTURE_TRACKS:
                platform_ref = json.dumps({'platform': platform, 'songId': song_id})
                db.execute(
                    '''
                    INSERT INTO tracks (
                        track_key, platform, platform_ref_json, name, singer, album_name,
                        duration_ms, cover_url, year, track_no, disc_no,
                        qualities_json, is_preview, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(track_key) DO UPDATE SET
                        platform = excluded.platform,
                        platform_ref_json = excluded.platform_ref_json,
                        name = excluded.name,
                        singer = excluded.singer,
                        album_name = excluded.album_name,
                        duration_ms = excluded.duration_ms,
                        qualities_json = excluded.qualities_json,
                        is_preview = excluded.is_preview,
                        updated_at = excluded.updated_at
                    ''',
                    (
                        track_key,
                        platform,
                        platform_ref,
                        title,
                        'Canary',
                        '',
                        1000,
                        None,
                        None,
                        None,
                        None,
                        '{}',
                        0,
                        now_ms,
                        now_ms,
                    ),
                )
                db.execute(
                    '''
                    INSERT INTO playlist_tracks (
                        account_id, playlist_id, track_key, position, added_at
                    ) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(account_id, playlist_id, track_key) DO UPDATE SET
                        position = excluded.position,
                        added_at = excluded.added_at
                    ''',
                    (account_id, PLAYLIST_ID, track_key, position, now_ms),
                )

            last_track_key = FIXTURE_TRACKS[-1][0]
            origin_json = json.dumps({'kind': 'library', 'id': PLAYLIST_ID})
            db.execute(
                '''
                INSERT INTO player_state (
                    account_id, current_item_id, current_track_key, origin_json,
                    shuffle_order_json, position_ms, duration_ms, history_index,
                    last_track_key, is_linked_list, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(account_id) DO UPDATE SET
                    current_item_id = excluded.current_item_id,
                    current_track_key = excluded.current_track_key,
                    origin_json = excluded.origin_json,
                    shuffle_order_json = excluded.shuffle_order_json,
                    position_ms = excluded.position_ms,
                    duration_ms = excluded.duration_ms,
                    history_index = excluded.history_index,
                    last_track_key = excluded.last_track_key,
                    is_linked_list = excluded.is_linked_list,
                    updated_at = excluded.updated_at
                ''',
                (
                    account_id,
                    'canary-item-1',
                    last_track_key,
                    origin_json,
                    None,
                    250,
                    1000,
                    -1,
                    last_track_key,
                    1,
                    now_ms,
                ),
            )

        assert db.execute('PRAGMA quick_check').fetchone() == ('ok',)
        assert db.execute('PRAGMA foreign_key_check').fetchall() == []
        assert db.execute('PRAGMA user_version').fetchone() == (SCHEMA_V1_VERSION,)

        playlist_row = db.execute(
            'SELECT kind, name FROM playlists WHERE account_id = ? AND id = ?',
            (account_id, PLAYLIST_ID),
        ).fetchone()
        assert playlist_row == ('user', 'Canary fixture'), f'unexpected playlist row: {playlist_row}'

        ordered_rows = db.execute(
            '''
            SELECT pt.track_key, pt.position, t.platform
            FROM playlist_tracks pt
            JOIN tracks t ON t.track_key = pt.track_key
            WHERE pt.account_id = ? AND pt.playlist_id = ?
            ORDER BY pt.position ASC
            ''',
            (account_id, PLAYLIST_ID),
        ).fetchall()
        expected_rows = [(tk, pos, plat) for tk, plat, _sid, _title, pos in FIXTURE_TRACKS]
        assert ordered_rows == expected_rows, f'unexpected playlist_tracks: {ordered_rows}'

        state_row = db.execute(
            '''
            SELECT current_track_key, last_track_key, position_ms, duration_ms, is_linked_list
            FROM player_state
            WHERE account_id = ?
            ''',
            (account_id,),
        ).fetchone()
        assert state_row == ('kw:canary-track-1', 'kw:canary-track-1', 250, 1000, 1), (
            f'unexpected player_state: {state_row}'
        )
        print('schema_v1=ok synthetic list=1 tracks=2 ordered=ok playback_cursor=ok foreign_keys=ok quick_check=ok')


if __name__ == '__main__':
    main(sys.argv[1:])
