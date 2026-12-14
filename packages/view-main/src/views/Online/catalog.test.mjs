import test from 'node:test'
import assert from 'node:assert/strict'
import { activeCatalogView, searchCatalog, searchParams, catalogScroll, latestRequest } from './catalog.ts'

const a = { sId: 'first_qq' }, b = { sId: 'second_qq' }, c = { sId: 'albums' }
const resources = { musicSearch: [a, b], songlistSearch: [a], singerSearch: [b], albumSearch: [c], topSongs: [a, b] }

test('only the selected extension/source supplies tabs; album remains and a singer registration alone is not a singer page', () => {
  const catalog = searchCatalog(resources)
  assert.deepEqual(catalog.map(p => [p.source.sId, p.types]), [
    [a.sId, ['music', 'songlist']], [b.sId, ['music']], [c.sId, ['album']],
  ])
  assert.deepEqual(searchCatalog({ topSongs: [a] })[0].types, [])
})

test('a singer deep link with only playlist capability opens the playlist catalog', () => {
  const requested = new URL('https://example.test/online?t=singer').searchParams.get('t')
  assert.equal(activeCatalogView({ songlist: [a] }, requested), 'songlist')
  assert.equal(activeCatalogView({ singerSearch: [b], singer: [b] }, requested), undefined)
  assert.equal(activeCatalogView({ songlist: [a], album: [c] }, 'album'), 'album')
})

test('new searches inherit the composite detail source and discard old page, tag and detail id', () => {
  assert.deepEqual(searchParams({ sid: b.sId, id: 'same', p: 2, tg: 'rock' }, 'blue'), { t: 'search', s: b.sId, q: 'blue' })
  assert.deepEqual(searchParams({ t: 'search', s: a.sId, qt: 'songlist', p: 3 }, 'red'), { t: 'search', s: a.sId, qt: 'songlist', q: 'red' })
})

test('detail return restores scroll only for the same source, sorting, category and page', () => {
  const query = { t: 'songlist', s: a.sId, st: 'new', tg: 'jazz', p: '2' }
  catalogScroll.save(query, 470)
  for (const change of [{ s: b.sId }, { st: 'hot' }, { tg: '' }, { p: '1' }]) assert.equal(catalogScroll.read({ ...query, ...change }), 0)
  assert.equal(catalogScroll.read({ ...query }), 470)
})

test('search results distinguish idle, pending, failed, no hits and usable rows', async () => {
  const { resultState } = await import('./catalog.ts')
  assert.equal(typeof resultState, 'function')
  assert.equal(resultState('   ', false, false, 0), 'idle')
  assert.equal(resultState('jazz', true, true, 0), 'loading')
  assert.equal(resultState('jazz', false, true, 0), 'error')
  assert.equal(resultState('jazz', false, false, 0), 'empty')
  assert.equal(resultState('jazz', false, false, 1), 'ready')
})

test('late responses from an earlier keyword cannot publish after switching', async () => {
  const start = latestRequest()
  const output = []
  let finish
  const slow = new Promise(resolve => { finish = resolve })
  const run = async promise => { const current = start(); const value = await promise; if (current()) output.push(value) }
  const first = run(slow)
  await run(Promise.resolve('new'))
  finish('old'); await first
  assert.deepEqual(output, ['new'])
})
