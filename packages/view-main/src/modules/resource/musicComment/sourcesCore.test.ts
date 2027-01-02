import assert from 'node:assert/strict'
import test from 'node:test'

import { buildCommentSources, resolveCommentSearchExtensionId } from './sourcesCore'

test('buildCommentSources preserves musicComment extensionId and includes comment-only sources', () => {
  const sources = buildCommentSources({
    musicSearch: [
      { extensionId: 'search-ext', id: 'wy', name: 'NetEase Search' },
      { extensionId: 'search-ext', id: 'tx', name: 'QQ Search' },
    ],
    musicComment: [
      { extensionId: 'comment-ext', id: 'wy', name: 'NetEase Comment' },
      { extensionId: 'comment-only-ext', id: 'kg', name: 'Kugou Comment Only' },
    ],
  })

  assert.equal(sources.length, 2)
  assert.equal(sources[0].extensionId, 'comment-ext')
  assert.equal(sources[0].id, 'wy')
  assert.equal(sources[0].name, 'NetEase Comment')
  assert.equal(sources[0].sId, 'comment-ext_wy')

  assert.equal(sources[1].extensionId, 'comment-only-ext')
  assert.equal(sources[1].id, 'kg')
  assert.equal(sources[1].sId, 'comment-only-ext_kg')
})

test('buildCommentSources deduplicates identical extensionId + source id entries', () => {
  const sources = buildCommentSources({
    musicComment: [
      { extensionId: 'ext-a', id: 'wy', name: 'WY 1' },
      { extensionId: 'ext-a', id: 'wy', name: 'WY 2' },
      { extensionId: 'ext-b', id: 'wy', name: 'WY B' },
    ],
  })

  assert.equal(sources.length, 2)
  assert.deepEqual(
    sources.map((s) => s.sId),
    ['ext-a_wy', 'ext-b_wy']
  )
})

test('resolveCommentSearchExtensionId prefers same extension, falls back to matching source id, or returns null', () => {
  const searchSources = [
    { extensionId: 'ext-search-only', id: 'wy' },
    { extensionId: 'ext-both', id: 'wy' },
    { extensionId: 'ext-tx-search', id: 'tx' },
  ]

  // Same extension preferred when available
  assert.equal(resolveCommentSearchExtensionId({ extensionId: 'ext-both', id: 'wy' }, searchSources), 'ext-both')

  // Falls back to another extension's musicSearch for the same platform id
  assert.equal(
    resolveCommentSearchExtensionId({ extensionId: 'ext-comment-only', id: 'tx' }, searchSources),
    'ext-tx-search'
  )

  // Returns null when no musicSearch supports that platform id
  assert.equal(resolveCommentSearchExtensionId({ extensionId: 'ext-kg-comment', id: 'kg' }, searchSources), null)
})
