import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// Exercise the production resource history stack; only the browser hash navigator is substituted.
const data = code => 'data:text/javascript,' + encodeURIComponent(code)
const routes = data(`export let location; export const getLocation = () => location;
  export const replace = (path, query = {}) => { location = { location: path, query } }; export const push = replace;`)
const aliases = new Map([
  ['@/plugins/routes', routes],
  ['@/views/Online/shared.svelte', data(`export const urlParamKeyMap = {type:'t'}`)],
  ['@/views/Online/catalog', new URL('./catalog.ts', import.meta.url).href],
])
registerHooks({ resolve(id, context, next) { return aliases.has(id) ? { url: aliases.get(id), shortCircuit: true } : next(id, context) } })
const nav = await import(routes)
const { setLastHistory, back, toOnlineSearch } = await import('../../modules/resource/actions.ts')
const visit = (path, query) => { nav.push(path, query); setLastHistory(path, query) }

test('same-named charts with distinct provider ids are distinct detail entries', () => {
  const chart = '/online/topSongs'
  visit('/online', { t: 'topSongs', s: 'a_qq' })
  visit(chart, { id: 'hits', sid: 'a_qq' })
  visit(chart, { id: 'hits', sid: 'b_qq' })
  back()
  assert.deepEqual(nav.getLocation(), { location: chart, query: { id: 'hits', sid: 'a_qq' } })
})

test('search from playlist detail and back restores the detail then exact catalog page', async () => {
  visit('/', {})
  const page = { t: 'songlist', s: 'b_qq', tg: 'jazz', st: 'new', p: '2' }
  visit('/online', page)
  visit('/online/songlist', { id: 'hits', sid: 'b_qq' })
  await toOnlineSearch('blue')
  assert.deepEqual(nav.getLocation().query, { t: 'search', s: 'b_qq', q: 'blue' })
  setLastHistory('/online', nav.getLocation().query)
  back(); assert.deepEqual(nav.getLocation(), { location: '/online/songlist', query: { id: 'hits', sid: 'b_qq' } })
  back(); assert.deepEqual(nav.getLocation(), { location: '/online', query: page })
  back(); assert.deepEqual(nav.getLocation(), { location: '/', query: {} })
  back(); assert.deepEqual(nav.getLocation(), { location: '/', query: {} })
})

test('visiting home resets stack so back never jumps into stale search results', async () => {
  visit('/', {})
  await toOnlineSearch('jay')
  setLastHistory('/online', nav.getLocation().query)
  visit('/', {})
  back()
  assert.deepEqual(nav.getLocation(), { location: '/', query: {} })
})
