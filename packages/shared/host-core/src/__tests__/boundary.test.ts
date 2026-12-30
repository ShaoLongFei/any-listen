import assert from 'node:assert/strict'
import fs from 'node:fs'
import { builtinModules } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { createMockHostAdapter } from '../adapter/mockAdapter'

const testDir = path.dirname(fileURLToPath(import.meta.url))
const hostCoreSrcDir = path.resolve(testDir, '..')
const preloadDir = path.join(hostCoreSrcDir, 'preload')
const sharedAppDir = path.resolve(hostCoreSrcDir, '../../app')

const SKIP_DIRS = new Set(['node_modules', 'dist', '.git'])
const NODE_BUILTINS = new Set(builtinModules.map((mod) => mod.replace(/^node:/, '')))

const collectTsFiles = (dir: string): string[] => {
  if (!fs.existsSync(dir)) return []
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...collectTsFiles(fullPath))
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      files.push(fullPath)
    }
  }
  return files
}

const stripComments = (source: string): string => {
  return source.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '')
}

const extractImportSpecifiers = (source: string): string[] => {
  const cleaned = stripComments(source)
  const specifiers: string[] = []
  const patterns = [
    /\bimport\s+['"]([^'"]+)['"]/g,
    /\b(?:import|export)\s+(?:type\s+)?[^;'"]*?\s+from\s+['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ]
  for (const pattern of patterns) {
    for (const match of cleaned.matchAll(pattern)) {
      if (match[1]) specifiers.push(match[1])
    }
  }
  return specifiers
}

const isNodeBuiltin = (specifier: string): boolean => {
  if (specifier.startsWith('node:')) return true
  if (NODE_BUILTINS.has(specifier)) return true
  const base = specifier.split('/')[0]
  return NODE_BUILTINS.has(base) && specifier.includes('/')
}

test('host-core preload subpath has zero Node builtin or @any-listen/app imports', () => {
  const preloadFiles = collectTsFiles(preloadDir)
  assert.ok(preloadFiles.length >= 13, `Expected at least 13 preload files, got ${preloadFiles.length}`)
  const violations: string[] = []

  for (const file of preloadFiles) {
    const content = fs.readFileSync(file, 'utf8')
    for (const specifier of extractImportSpecifiers(content)) {
      if (isNodeBuiltin(specifier) || /^@any-listen\/app(?:\/|$)/.test(specifier)) {
        violations.push(`${path.relative(hostCoreSrcDir, file)} -> ${specifier}`)
      }
    }
  }

  assert.deepEqual(violations, [], `Forbidden imports in host-core/src/preload:\n${violations.join('\n')}`)
})

test('host-core package has zero platform host imports (electron, koa, ws, log4js, web-server, desktop)', () => {
  const files = collectTsFiles(hostCoreSrcDir)
  const forbiddenPattern = /^(electron|koa|@koa\/|ws|log4js|web-server|desktop)\b/
  const violations: string[] = []

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8')
    for (const specifier of extractImportSpecifiers(content)) {
      if (forbiddenPattern.test(specifier)) {
        violations.push(`${path.relative(hostCoreSrcDir, file)} -> ${specifier}`)
      }
    }
  }

  assert.deepEqual(violations, [], `Forbidden platform host imports in host-core/src:\n${violations.join('\n')}`)
})

test('@any-listen/app has zero reverse imports from @any-listen/host-core', () => {
  const files = collectTsFiles(sharedAppDir)
  assert.ok(files.length > 0, 'Expected @any-listen/app to contain TypeScript files')

  const forbiddenPattern = /@any-listen\/host-core|@shared\/host-core/
  const violations: string[] = []

  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8')
    for (const specifier of extractImportSpecifiers(content)) {
      if (forbiddenPattern.test(specifier)) {
        violations.push(`${path.relative(sharedAppDir, file)} -> ${specifier}`)
      }
    }
  }

  assert.deepEqual(violations, [], `Forbidden reverse imports in @any-listen/app:\n${violations.join('\n')}`)
})

test('mockAdapter enforces strict account isolation on broadcastToAccount when accountId is null', () => {
  const harness = createMockHostAdapter()
  harness.setAccountId(null)

  let called = false
  harness.adapter.transport.broadcastToAccount('player', () => {
    called = true
  })

  assert.equal(called, false)
  assert.equal(harness.records.accountBroadcasts.length, 0)

  let scopeCalled = false
  harness.adapter.transport.broadcastToScope(null, 'download', () => {
    scopeCalled = true
  })

  assert.equal(scopeCalled, false)
  assert.equal(harness.records.scopeBroadcasts.length, 0)

  harness.setAccountId('device-a')
  let activeCalled = false
  harness.adapter.transport.broadcastToAccount('player', () => {
    activeCalled = true
  })

  assert.equal(activeCalled, true)
  assert.deepEqual(harness.records.accountBroadcasts, [{ accountId: 'device-a', channel: 'player' }])

  let allCalled = false
  harness.adapter.transport.broadcastToAll('extension_q', () => {
    allCalled = true
  })

  assert.equal(allCalled, true)
  assert.deepEqual(harness.records.allBroadcasts, [{ channel: 'extension_q' }])
})

test('extractImportSpecifiers detects side-effect imports placed above from-clause imports', () => {
  const pkgElectron = ['elec', 'tron'].join('')
  const pkgKoa = ['k', 'oa'].join('')
  const pkgWs = ['w', 's'].join('')
  const sample = [
    "import 'node:fs'",
    `import '${pkgElectron}'`,
    "import { x } from './safe'",
    `export { y } from '${pkgKoa}'`,
    `const z = import('${pkgWs}')`,
  ].join('\n')
  const specifiers = extractImportSpecifiers(sample)
  assert.ok(specifiers.includes('node:fs'), `expected node:fs in ${JSON.stringify(specifiers)}`)
  assert.ok(specifiers.includes(pkgElectron), `expected ${pkgElectron} in ${JSON.stringify(specifiers)}`)
  assert.ok(specifiers.includes('./safe'), `expected ./safe in ${JSON.stringify(specifiers)}`)
  assert.ok(specifiers.includes(pkgKoa), `expected ${pkgKoa} in ${JSON.stringify(specifiers)}`)
  assert.ok(specifiers.includes(pkgWs), `expected ${pkgWs} in ${JSON.stringify(specifiers)}`)
})

test('mockAdapter.getStoreData reflects store.override()', () => {
  const harness = createMockHostAdapter()
  const store = harness.adapter.stores.getStore('app_settings')
  store.set('old', 1)
  assert.deepEqual(harness.getStoreData('app_settings'), { old: 1 })

  store.override({ foo: 'bar' })
  assert.deepEqual(harness.getStoreData('app_settings'), { foo: 'bar' })
})
