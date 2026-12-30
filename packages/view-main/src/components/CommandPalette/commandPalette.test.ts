import assert from 'node:assert/strict'
import test from 'node:test'

import {
  fuzzyMatch,
  highlightTextSegments,
  isCommandPaletteShortcut,
  isImeComposing,
  rankCommands,
  stepSelectionIndex,
  type CommandItem,
} from './commandPalette'

const noop = () => {}

const sampleCommands: CommandItem[] = [
  {
    id: 'playback:toggle',
    title: 'Play / Pause',
    subtitle: 'Toggle playback state',
    group: 'playback',
    keywords: ['resume', 'music', '播放', '暂停'],
    priority: 40,
    execute: noop,
  },
  {
    id: 'playback:next',
    title: 'Next Track',
    subtitle: 'Skip to next song',
    group: 'playback',
    keywords: ['skip', 'forward'],
    priority: 30,
    execute: noop,
  },
  {
    id: 'nav:discover',
    title: 'Go to Discover',
    subtitle: 'Editorial selections and charts',
    group: 'navigation',
    keywords: ['home', 'journal'],
    priority: 40,
    execute: noop,
  },
  {
    id: 'nav:source-diagnostics',
    title: 'Open Source Diagnostics',
    subtitle: 'Inspect source health and latency',
    group: 'navigation',
    keywords: ['health', 'slo', 'debug', '音源诊断'],
    priority: 25,
    execute: noop,
  },
  {
    id: 'theme:midnight',
    title: 'Theme: Midnight Vinyl',
    subtitle: 'Dark skin',
    group: 'theme',
    keywords: ['dark', 'skin', '深夜黑胶'],
    priority: 20,
    execute: noop,
  },
  {
    id: 'nav:disabled',
    title: 'Disabled Action',
    group: 'navigation',
    disabled: true,
    execute: noop,
  },
]

test('fuzzyMatch scores exact > prefix > word-boundary > subsequence and records indices', () => {
  const exact = fuzzyMatch('Next Track', 'Next Track')
  const prefix = fuzzyMatch('next', 'Next Track')
  const boundary = fuzzyMatch('track', 'Next Track')
  const subseq = fuzzyMatch('nxk', 'Next Track')
  const miss = fuzzyMatch('zzz', 'Next Track')

  assert.equal(exact.matched, true)
  assert.equal(prefix.matched, true)
  assert.equal(boundary.matched, true)
  assert.equal(subseq.matched, true)
  assert.equal(miss.matched, false)

  assert.ok(exact.score > prefix.score)
  assert.ok(prefix.score > boundary.score)
  assert.ok(boundary.score > subseq.score)
  assert.deepEqual(prefix.matchedIndices, [0, 1, 2, 3])
  assert.deepEqual(subseq.matchedIndices, [0, 2, 9])

  const segments = highlightTextSegments('Next Track', subseq.matchedIndices)
  assert.deepEqual(segments, [
    { text: 'N', highlighted: true },
    { text: 'e', highlighted: false },
    { text: 'x', highlighted: true },
    { text: 't Trac', highlighted: false },
    { text: 'k', highlighted: true },
  ])
})

test('rankCommands filters disabled items, orders empty query by group/priority, and ranks fuzzy/multi-token queries', () => {
  const initial = rankCommands(sampleCommands, '')
  assert.equal(
    initial.some((r) => r.item.id === 'nav:disabled'),
    false
  )
  assert.deepEqual(
    initial.map((r) => r.item.id),
    ['playback:toggle', 'playback:next', 'nav:discover', 'nav:source-diagnostics', 'theme:midnight']
  )

  // Fuzzy title match
  const diag = rankCommands(sampleCommands, 'srcdiag')
  assert.equal(diag[0]?.item.id, 'nav:source-diagnostics')

  // Keyword match (Chinese & English)
  const zhTheme = rankCommands(sampleCommands, '深夜黑胶')
  assert.equal(zhTheme[0]?.item.id, 'theme:midnight')

  // Multi-token match spanning title + keywords/subtitle
  const multi = rankCommands(sampleCommands, 'theme dark')
  assert.equal(multi[0]?.item.id, 'theme:midnight')

  // maxResults cap
  const capped = rankCommands(sampleCommands, '', { maxResults: 2 })
  assert.equal(capped.length, 2)
})

test('stepSelectionIndex wraps around cleanly on ArrowUp / ArrowDown', () => {
  assert.equal(stepSelectionIndex(0, 1, 5), 1)
  assert.equal(stepSelectionIndex(4, 1, 5), 0)
  assert.equal(stepSelectionIndex(0, -1, 5), 4)
  assert.equal(stepSelectionIndex(2, -1, 5), 1)
  assert.equal(stepSelectionIndex(-1, 1, 5), 0)
  assert.equal(stepSelectionIndex(-1, -1, 5), 4)
  assert.equal(stepSelectionIndex(0, 1, 0), -1)
  assert.equal(stepSelectionIndex(0, -1, 0), -1)
})

test('isCommandPaletteShortcut handles Cmd+K / Ctrl+K and ignores IME composition & extra modifiers', () => {
  // macOS Cmd+K
  assert.equal(
    isCommandPaletteShortcut({ key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false }),
    true
  )
  // Win/Linux Ctrl+K
  assert.equal(
    isCommandPaletteShortcut({ key: 'K', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }),
    true
  )
  // Ignores IME composing (isComposing / keyCode 229 / composing flag)
  assert.equal(
    isCommandPaletteShortcut({
      key: 'k',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: true,
    }),
    false
  )
  assert.equal(
    isCommandPaletteShortcut({
      key: 'k',
      metaKey: true,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      keyCode: 229,
    }),
    false
  )
  assert.equal(
    isCommandPaletteShortcut(
      { key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false },
      { composing: true }
    ),
    false
  )
  assert.equal(isImeComposing({ isComposing: false, keyCode: 229 }), true)
  assert.equal(isImeComposing({ isComposing: false, keyCode: 75 }, false), false)

  // Ignores Shift / Alt / both Meta+Ctrl / plain k
  assert.equal(
    isCommandPaletteShortcut({ key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }),
    false
  )
  assert.equal(
    isCommandPaletteShortcut({ key: 'k', metaKey: false, ctrlKey: true, altKey: true, shiftKey: false }),
    false
  )
  assert.equal(
    isCommandPaletteShortcut({ key: 'k', metaKey: true, ctrlKey: true, altKey: false, shiftKey: false }),
    false
  )
  assert.equal(
    isCommandPaletteShortcut({ key: 'k', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }),
    false
  )
})
