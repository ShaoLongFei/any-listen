import assert from 'node:assert/strict'
import test from 'node:test'

import { updateSetting, initSetting } from './store/commit.ts'
import { settingState } from './store/state.ts'

test('updateSetting replaces settingState.setting with a new object reference so Svelte 5 $state.raw reacts', () => {
  const initial = { ...settingState.setting }
  initSetting(initial)
  const refAfterInit = settingState.setting
  assert.notStrictEqual(refAfterInit, initial)

  updateSetting(['player.volume'], { 'player.volume': 0.42 })
  const refAfterUpdate = settingState.setting

  // Crucially, reference MUST change so `$state.raw` in `useSetting()` triggers re-render!
  assert.notStrictEqual(refAfterUpdate, refAfterInit)
  assert.equal(refAfterUpdate['player.volume'], 0.42)
  assert.equal(refAfterUpdate['player.playbackRate'], refAfterInit['player.playbackRate'])
})
