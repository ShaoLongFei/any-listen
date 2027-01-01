import assert from 'node:assert/strict'
import test from 'node:test'

import { STORE_NAMES } from '@koda/common/constants'
import {
  applyFlatSettingsPatch,
  createDefaultSettings,
  loadLayeredSettingsFromKv,
  SETTINGS_KV_NAMESPACE,
  WEB_WRITABLE_SETTINGS_SECTIONS,
} from '@koda/domain'

import { getCurrentAccountId, runWithAccountContext } from './accountContext'
import {
  ACCOUNT_STORES,
  bindAccountKvDb,
  ensureAccountStoresHydrated,
  flushAccountKvStores,
  getStore,
  isAccountStoresHydrated,
  resetAccountKvStores,
} from './store'

const createInMemoryKvDb = () => {
  const backing = new Map<string, Record<string, unknown>>()
  let getNamespaceCalls = 0
  let delayMs = 0

  const keyFor = (namespace: string) => `${getCurrentAccountId() ?? '__default__'}:${namespace}`

  return {
    backing,
    get calls() {
      return getNamespaceCalls
    },
    setDelay(ms: number) {
      delayMs = ms
    },
    bridge: {
      kvGetNamespace: async (namespace: string): Promise<Record<string, unknown>> => {
        getNamespaceCalls++
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
        return { ...(backing.get(keyFor(namespace)) ?? {}) }
      },
      kvSet: async (namespace: string, key: string, value: unknown): Promise<void> => {
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
        const k = keyFor(namespace)
        const next = { ...(backing.get(k) ?? {}), [key]: value }
        backing.set(k, next)
      },
      kvDelete: async (namespace: string, key: string): Promise<void> => {
        const k = keyFor(namespace)
        const next = { ...(backing.get(k) ?? {}) }
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete next[key]
        backing.set(k, next)
      },
      kvReplaceNamespace: async (namespace: string, entries: Record<string, unknown>): Promise<void> => {
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))
        backing.set(keyFor(namespace), { ...entries })
      },
    },
  }
}

test('web-server AccountKvStore: restart persistence, multi-account isolation, deduplicated hydration, and LRU re-hydration', async (t) => {
  t.after(() => {
    resetAccountKvStores()
  })

  const ACCT_A = 'account_alpha_01'
  const ACCT_B = 'account_beta_02'

  const db = createInMemoryKvDb()
  // Seed pre-existing persisted layered settings for default, ACCT_A, and ACCT_B
  db.backing.set(`__default__:${STORE_NAMES.APP_SETTINGS}`, {
    general: { locale: 'en-us' },
    playback: { volume: 0.3 },
  })
  db.backing.set(`${ACCT_A}:${STORE_NAMES.APP_SETTINGS}`, {
    general: { locale: 'zh-tw' },
    playback: { volume: 0.45 },
  })
  db.backing.set(`${ACCT_A}:${STORE_NAMES.SOUND_EFFECT}`, {
    eqPreset: [{ id: 'a-eq', name: 'A EQ' }],
  })
  db.backing.set(`${ACCT_A}:${STORE_NAMES.HOTKEY}`, {
    local: { enable: true, keys: { play: 'KeyA' } },
  })
  db.backing.set(`${ACCT_B}:${STORE_NAMES.APP_SETTINGS}`, {
    general: { locale: 'ja' },
    playback: { volume: 0.9 },
  })
  db.backing.set(`${ACCT_B}:${STORE_NAMES.SOUND_EFFECT}`, {
    eqPreset: [{ id: 'b-eq', name: 'B EQ' }],
  })

  // 1. bindAccountKvDb pre-hydrates global/default namespaces so initAppSettings sees persisted settings immediately
  resetAccountKvStores()
  await bindAccountKvDb(db.bridge)
  assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('general'), { locale: 'en-us' })
  assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('playback'), { volume: 0.3 })

  // 2. Web multi-account first connect: isAccountStoresHydrated is false until ensureAccountStoresHydrated resolves
  assert.equal(isAccountStoresHydrated(ACCT_A), false)
  db.setDelay(10)
  const callsBefore = db.calls
  await Promise.all([
    ensureAccountStoresHydrated(ACCT_A),
    ensureAccountStoresHydrated(ACCT_A),
    ensureAccountStoresHydrated(ACCT_A),
  ])
  // Concurrent calls for the same account must deduplicate to 1 round-trip per namespace
  assert.equal(db.calls - callsBefore, ACCOUNT_STORES.size)
  assert.equal(isAccountStoresHydrated(ACCT_A), true)

  await ensureAccountStoresHydrated(ACCT_B)
  assert.equal(isAccountStoresHydrated(ACCT_B), true)

  // Verify strict isolation between ACCT_A and ACCT_B (including SOUND_EFFECT)
  runWithAccountContext(ACCT_A, () => {
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('general'), { locale: 'zh-tw' })
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('playback'), { volume: 0.45 })
    assert.deepEqual(getStore(STORE_NAMES.SOUND_EFFECT).get('eqPreset'), [{ id: 'a-eq', name: 'A EQ' }])
    assert.deepEqual(getStore(STORE_NAMES.HOTKEY).get('local'), { enable: true, keys: { play: 'KeyA' } })
    // Mutate ACCT_A sound_effect
    getStore(STORE_NAMES.SOUND_EFFECT).set('eqPreset', [{ id: 'a-eq-2', name: 'A EQ Updated' }])
  })
  runWithAccountContext(ACCT_B, () => {
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('general'), { locale: 'ja' })
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('playback'), { volume: 0.9 })
    assert.deepEqual(getStore(STORE_NAMES.SOUND_EFFECT).get('eqPreset'), [{ id: 'b-eq', name: 'B EQ' }])
    assert.equal(getStore(STORE_NAMES.HOTKEY).get('local'), null)
  })
  await flushAccountKvStores()

  // 3. Force LRU eviction of ACCT_A (>256 entries across 60 dummy accounts) and verify re-hydration preserves persisted data
  db.setDelay(0)
  for (let i = 0; i < 60; i++) {
    await ensureAccountStoresHydrated(`dummy_lru_${i}`)
  }
  assert.equal(isAccountStoresHydrated(ACCT_A), false, 'ACCT_A should have been evicted from 256-entry LRU')
  await ensureAccountStoresHydrated(ACCT_A)
  assert.equal(isAccountStoresHydrated(ACCT_A), true)
  runWithAccountContext(ACCT_A, () => {
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('general'), { locale: 'zh-tw' })
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('playback'), { volume: 0.45 })
    assert.deepEqual(getStore(STORE_NAMES.SOUND_EFFECT).get('eqPreset'), [{ id: 'a-eq-2', name: 'A EQ Updated' }])
  })

  // 4. Full restart simulation: reset all in-memory stores & re-bind DB
  resetAccountKvStores()
  await bindAccountKvDb(db.bridge)
  await ensureAccountStoresHydrated(ACCT_A)
  await ensureAccountStoresHydrated(ACCT_B)
  runWithAccountContext(ACCT_A, () => {
    assert.deepEqual(getStore(STORE_NAMES.SOUND_EFFECT).get('eqPreset'), [{ id: 'a-eq-2', name: 'A EQ Updated' }])
  })
  runWithAccountContext(ACCT_B, () => {
    assert.deepEqual(getStore(STORE_NAMES.SOUND_EFFECT).get('eqPreset'), [{ id: 'b-eq', name: 'B EQ' }])
  })
})

test('web-server account_kv settings namespace stores layered sections and enforces WEB_WRITABLE_SETTINGS_SECTIONS ACL', async (t) => {
  t.after(() => {
    resetAccountKvStores()
  })

  assert.equal(STORE_NAMES.APP_SETTINGS, SETTINGS_KV_NAMESPACE)
  assert.equal(SETTINGS_KV_NAMESPACE, 'settings')

  const db = createInMemoryKvDb()
  resetAccountKvStores()
  await bindAccountKvDb(db.bridge)

  const ACCT = 'acct_settings_acl_01'
  await ensureAccountStoresHydrated(ACCT)

  runWithAccountContext(ACCT, () => {
    const store = getStore(STORE_NAMES.APP_SETTINGS)
    const { settings: initial } = loadLayeredSettingsFromKv(store.getAll(), 'web')
    const { settings: next, changedSections, updatedFlat, blockedKeys } = applyFlatSettingsPatch(
      initial,
      {
        'player.volume': 0.55,
        'theme.id': 'journal-dark',
        'common.windowSizeId': 5,
        'desktopLyric.enable': true,
        'network.proxy.enable': true,
        'network.proxy.port': 7890,
        'extension.ghMirrorHosts': 'https://blocked.example',
      },
      { hostKind: 'web', enforceWebWhitelist: true }
    )
    assert.deepEqual(changedSections.sort(), ['playback', 'theme'])
    assert.deepEqual(updatedFlat, { 'player.volume': 0.55, 'theme.id': 'journal-dark' })
    assert.deepEqual(blockedKeys.sort(), [
      'common.windowSizeId',
      'desktopLyric.enable',
      'extension.ghMirrorHosts',
      'network.proxy.enable',
      'network.proxy.port',
    ])
    for (const section of changedSections) {
      store.set(section, next[section])
    }
  })

  await flushAccountKvStores()

  const persisted = db.backing.get(`${ACCT}:settings`)
  assert.ok(persisted)
  assert.equal('playback' in persisted, true)
  assert.equal('theme' in persisted, true)
  assert.equal('desktop' in persisted, false)
  assert.equal('network' in persisted, false)
  assert.equal(WEB_WRITABLE_SETTINGS_SECTIONS.includes('playback'), true)

  // Re-hydrate from persisted KV and confirm values round-trip with defaults intact
  resetAccountKvStores()
  await bindAccountKvDb(db.bridge)
  await ensureAccountStoresHydrated(ACCT)
  runWithAccountContext(ACCT, () => {
    const { settings: reloaded } = loadLayeredSettingsFromKv(getStore(STORE_NAMES.APP_SETTINGS).getAll(), 'web')
    const defaults = createDefaultSettings('web')
    assert.equal(reloaded.playback.volume, 0.55)
    assert.equal(reloaded.theme.activeId, 'journal-dark')
    assert.equal(reloaded.general.locale, defaults.general.locale)
    assert.equal(reloaded.desktop, undefined)
    assert.equal(reloaded.network, undefined)
  })
})
