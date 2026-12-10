"""Insert/check synthetic playback records in an OFFLINE isolated canary database only."""
import json
from pathlib import Path
import sqlite3
import sys

mode, path = sys.argv[1:]
p = Path(path).resolve(strict=True)
if Path('/srv/any-listen-canary') not in p.parents or p.parent == Path('/srv/any-listen-canary') or mode not in ('seed', 'check'):
    raise SystemExit('expected seed/check and an isolated database')
with sqlite3.connect(p.as_uri() + ('?mode=rw' if mode == 'seed' else '?mode=ro'), uri=True) as db:
    if mode == 'seed':
        db.execute('INSERT INTO my_list (id,name,type,parent_id,meta,position) VALUES (?,?,?,?,?,?)', ('canary-list', 'Canary fixture', 'normal', None, '{}', 90))
        for pos, title in enumerate(('Fixture A', 'Fixture B')):
            track = f'canary-track-{pos}'
            db.execute('INSERT INTO my_list_music_info(id,list_id,name,singer,interval,is_local,meta) VALUES (?,?,?,?,?,?,?)', (track, 'canary-list', title, 'Canary', '00:01', 1, '{}'))
            db.execute('INSERT INTO my_list_music_info_order(list_id,music_id,"order") VALUES (?,?,?)', ('canary-list', track, pos))
        db.execute('INSERT OR REPLACE INTO metadata(field_name,field_value) VALUES (?,?)', ('play_info', json.dumps(dict(index=1, time=0.25, maxTime=1, historyIndex=-1, lastTrackId='canary-track-1', isLinkedList=True))))
    assert db.execute('PRAGMA quick_check').fetchone() == ('ok',)
    assert db.execute("SELECT music_id FROM my_list_music_info_order WHERE list_id='canary-list' ORDER BY \"order\"").fetchall() == [('canary-track-0',), ('canary-track-1',)]
    assert json.loads(db.execute("SELECT field_value FROM metadata WHERE field_name='play_info'").fetchone()[0])['lastTrackId'] == 'canary-track-1'
    print('synthetic list=1 tracks=2 ordered=ok playback_cursor=ok quick_check=ok')
