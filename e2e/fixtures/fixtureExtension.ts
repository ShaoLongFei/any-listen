import fs from 'node:fs/promises'
import path from 'node:path'

import { FIXTURE_TRACKS } from './fixtureServer'

export const E2E_EXTENSION_ID = 'e2e-fixture-catalog'
export const E2E_SOURCE_ID = 'e2e'
export const E2E_SOURCE_NAME = 'E2E Fixture'

/**
 * Installs a self-contained deterministic extension into the isolated web-server
 * `DATA_PATH` (`<dataPath>/app/extension/ext/e2e-fixture-catalog_1.0.0/`).
 *
 * Because newly discovered disk extensions are unshifted ahead of built-in providers,
 * the Discover page and Online Search default to this fixture provider — ensuring
 * zero external network calls and 100% deterministic catalog, audio, artwork,
 * lyrics, and download responses.
 */
export async function installFixtureExtension(dataPath: string, fixtureServerUrl: string): Promise<string> {
  const extDir = path.join(dataPath, 'app', 'extension', 'ext', `${E2E_EXTENSION_ID}_1.0.0`)
  await fs.mkdir(extDir, { recursive: true })

  const manifest = {
    id: E2E_EXTENSION_ID,
    name: E2E_SOURCE_NAME,
    description: 'Deterministic local catalog and audio fixture for Playwright E2E tests',
    version: '1.0.0',
    target_engine: '1.5.0',
    author: 'Any Listen E2E',
    homepage: '',
    license: 'Apache-2.0',
    main: 'main.js',
    grant: ['internet'],
    contributes: {
      resource: [
        {
          id: E2E_SOURCE_ID,
          name: E2E_SOURCE_NAME,
          resource: [
            'tipSearch',
            'hotSearch',
            'musicSearch',
            'musicUrl',
            'musicPic',
            'musicLyric',
            'songlist',
            'topSongs',
          ],
        },
      ],
    },
  }

  const tracksJson = JSON.stringify(
    FIXTURE_TRACKS.map((track) => ({
      id: track.id,
      name: track.name,
      singer: track.singer,
      interval: track.interval,
      meta: {
        source: E2E_SOURCE_ID,
        musicId: track.id,
        albumName: track.albumName,
        picUrl: '/e2e-cover.png',
        qualitys: {
          '128k': { sizeStr: '1.14MB' },
          '320k': { sizeStr: '1.14MB' },
        },
      },
    }))
  )

  const mainJs = `'use strict';
const api = require('any-listen');
const FIXTURE_BASE = ${JSON.stringify(fixtureServerUrl)};
const TRACKS = ${tracksJson};

const cloneTracks = (items) => items.map((t) => ({ ...t, meta: { ...t.meta, qualitys: { ...t.meta.qualitys } } }));

api.registerResourceAction({
  async tipSearch({ text }) {
    const q = String(text || '').trim().toLowerCase();
    if (!q) return [];
    return TRACKS.map((t) => t.name).filter((name) => name.toLowerCase().includes(q));
  },
  async hotSearch() {
    return ['E2E', 'Horizon', 'Midnight'];
  },
  async musicSearch({ name, page = 1, limit = 20 }) {
    const q = String(name || '').trim().toLowerCase();
    const matched = q
      ? TRACKS.filter(
          (t) =>
            t.name.toLowerCase().includes(q) ||
            t.singer.toLowerCase().includes(q) ||
            t.meta.albumName.toLowerCase().includes(q)
        )
      : TRACKS;
    const list = cloneTracks(matched);
    return {
      list,
      total: list.length,
      page: Number(page) || 1,
      limit: Number(limit) || 20,
    };
  },
  async musicUrl({ musicInfo, quality }) {
    const id = (musicInfo && (musicInfo.meta && musicInfo.meta.musicId || musicInfo.id)) || TRACKS[0].id;
    const known = TRACKS.find((t) => t.id === id) || TRACKS[0];
    return {
      url: FIXTURE_BASE + '/tracks/' + known.id + '.mp3',
      quality: quality === '320k' ? '320k' : '128k',
    };
  },
  async musicPic() {
    return '/e2e-cover.png';
  },
  async musicLyric({ musicInfo }) {
    const title = (musicInfo && musicInfo.name) || 'E2E Track';
    return {
      lyric: '[00:00.00]' + title + '\\n[00:15.00]Deterministic E2E Audio Fixture\\n[00:45.00]Seek Verification Marker',
      tlyric: null,
      rlyric: null,
      awlyric: null,
      name: title,
      singer: (musicInfo && musicInfo.singer) || 'Fixture Ensemble',
      interval: (musicInfo && musicInfo.interval) || '01:15',
    };
  },
  async songlistSorts() {
    return [{ id: 'featured', name: 'Featured' }];
  },
  async songlistTags() {
    return { tags: [], hotTags: [] };
  },
  async songlist({ page = 1, limit = 12 }) {
    const list = [
      {
        id: 'e2e-playlist-1',
        name: 'Deterministic E2E Showcase',
        author: 'Any Listen QA',
        img: '/e2e-cover.png',
        play_count: '100',
        total: TRACKS.length,
        desc: 'Local fixture playlist for zero-flake E2E verification.',
      },
    ];
    return { list, total: list.length, page: Number(page) || 1, limit: Number(limit) || 12 };
  },
  async songlistDetail({ page = 1, limit = 30 }) {
    const list = cloneTracks(TRACKS);
    return {
      list,
      total: list.length,
      page: Number(page) || 1,
      limit: Number(limit) || 30,
      info: {
        name: 'Deterministic E2E Showcase',
        img: '/e2e-cover.png',
        desc: 'Local fixture playlist for zero-flake E2E verification.',
        author: 'Any Listen QA',
        play_count: '100',
      },
    };
  },
  async topSongs() {
    return [
      {
        id: 'e2e-chart-1',
        name: 'E2E Calibration Chart',
        pic: '/e2e-cover.png',
      },
    ];
  },
  async topSongsDate() {
    return [{ id: 'latest', name: 'Latest' }];
  },
  async topSongsDetail({ page = 1, limit = 30 }) {
    const list = cloneTracks(TRACKS);
    return {
      list,
      total: list.length,
      page: Number(page) || 1,
      limit: Number(limit) || 30,
      info: {
        name: 'E2E Calibration Chart',
        pic: '/e2e-cover.png',
        desc: 'Deterministic fixture chart.',
      },
    };
  },
});
`

  await fs.writeFile(path.join(extDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8')
  await fs.writeFile(path.join(extDir, 'main.js'), mainJs, 'utf8')
  return extDir
}
