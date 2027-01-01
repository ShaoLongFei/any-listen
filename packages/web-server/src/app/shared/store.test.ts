import assert from 'node:assert/strict'
import test from 'node:test'

import { STORE_NAMES } from '@koda/common/constants'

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
  // Seed pre-existing persisted settings for default, ACCT_A, and ACCT_B
  db.backing.set(`__default__:${STORE_NAMES.APP_SETTINGS}`, {
    version: '2.0.0',
    setting: { 'common.langId': 'en-us', 'player.volume': 0.3 },
  })
  db.backing.set(`${ACCT_A}:${STORE_NAMES.APP_SETTINGS}`, {
    version: '2.0.0',
    setting: { 'common.langId': 'zh-tw', 'player.volume': 0.45 },
  })
  db.backing.set(`${ACCT_A}:${STORE_NAMES.SOUND_EFFECT}`, {
    eqPreset: [{ id: 'a-eq', name: 'A EQ' }],
  })
  db.backing.set(`${ACCT_A}:${STORE_NAMES.HOTKEY}`, {
    local: { enable: true, keys: { play: 'KeyA' } },
  })
  db.backing.set(`${ACCT_B}:${STORE_NAMES.APP_SETTINGS}`, {
    version: '2.0.0',
    setting: { 'common.langId': 'ja', 'player.volume': 0.9 },
  })
  db.backing.set(`${ACCT_B}:${STORE_NAMES.SOUND_EFFECT}`, {
    eqPreset: [{ id: 'b-eq', name: 'B EQ' }],
  })

  // 1. bindAccountKvDb pre-hydrates global/default namespaces so initAppSettings sees persisted settings immediately
  resetAccountKvStores()
  await bindAccountKvDb(db.bridge)
  assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('setting'), {
    'common.langId': 'en-us',
    'player.volume': 0.3,
  })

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
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('setting'), {
      'common.langId': 'zh-tw',
      'player.volume': 0.45,
    })
    assert.deepEqual(getStore(STORE_NAMES.SOUND_EFFECT).get('eqPreset'), [{ id: 'a-eq', name: 'A EQ' }])
    assert.deepEqual(getStore(STORE_NAMES.HOTKEY).get('local'), { enable: true, keys: { play: 'KeyA' } })
    // Mutate ACCT_A sound_effect
    getStore(STORE_NAMES.SOUND_EFFECT).set('eqPreset', [{ id: 'a-eq-2', name: 'A EQ Updated' }])
  })
  runWithAccountContext(ACCT_B, () => {
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('setting'), {
      'common.langId': 'ja',
      'player.volume': 0.9,
    })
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
    assert.deepEqual(getStore(STORE_NAMES.APP_SETTINGS).get('setting'), {
      'common.langId': 'zh-tw',
      'player.volume': 0.45,
    })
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
