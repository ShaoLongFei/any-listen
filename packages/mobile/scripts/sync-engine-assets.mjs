#!/usr/bin/env node
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MOBILE_DIR = path.resolve(__dirname, '..')
const ROOT_DIR = path.resolve(MOBILE_DIR, '../..')

const CATALOG_BUNDLE_SRC = path.join(ROOT_DIR, 'packages/shared/app/modules/catalog/providerBundle.js')
const LX_SOURCE_DIR = path.join(
  ROOT_DIR,
  'packages/shared/app/modules/worker/extensionService/internalExtension/extensions/lxSource'
)
const MANIFEST_SRC = path.join(ROOT_DIR, 'packages/shared/scripts/sourceCatalog/manifest.json')
const PRELOAD_SRC = path.join(LX_SOURCE_DIR, 'isolate-preload.js')
const SCRIPTS_SRC_DIR = path.join(LX_SOURCE_DIR, 'scripts')

const OUT_DIR = path.join(MOBILE_DIR, 'assets/engine')
const OUT_SCRIPTS_DIR = path.join(OUT_DIR, 'scripts')

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath)
  return createHash('sha256').update(buf).digest('hex')
}

function main() {
  for (const required of [CATALOG_BUNDLE_SRC, MANIFEST_SRC, PRELOAD_SRC, SCRIPTS_SRC_DIR]) {
    if (!fs.existsSync(required)) {
      throw new Error(`Missing required shared engine asset: ${required}`)
    }
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true })
  fs.mkdirSync(OUT_SCRIPTS_DIR, { recursive: true })

  // 1. Sync catalog providerBundle.js (and emit classic-script-compatible global wrapper alongside)
  const rawCatalog = fs.readFileSync(CATALOG_BUNDLE_SRC, 'utf8')
  const compatCatalog = rawCatalog.replace(
    /^export\s+function\s+initOnlineMetadataProvider\s*\(/m,
    'globalThis.initOnlineMetadataProvider = function initOnlineMetadataProvider('
  )
  if (!compatCatalog.includes('globalThis.initOnlineMetadataProvider')) {
    throw new Error('Failed to transform providerBundle.js for QuickJS global init')
  }
  fs.writeFileSync(path.join(OUT_DIR, 'providerBundle.js'), compatCatalog, 'utf8')

  // 2. Sync isolate-preload.js & manifest.json
  fs.copyFileSync(PRELOAD_SRC, path.join(OUT_DIR, 'isolate-preload.js'))
  const manifestRaw = fs.readFileSync(MANIFEST_SRC, 'utf8')
  const manifest = JSON.parse(manifestRaw)
  fs.writeFileSync(path.join(OUT_DIR, 'manifest.json'), manifestRaw, 'utf8')

  // 3. Sync & verify every script listed in manifest.json
  let verifiedCount = 0
  for (const entry of manifest.sources ?? []) {
    if (!/^[a-z0-9-]+$/.test(entry.id)) {
      throw new Error(`Invalid source id in manifest: ${entry.id}`)
    }
    const srcScript = path.join(SCRIPTS_SRC_DIR, `${entry.id}.js`)
    if (!fs.existsSync(srcScript)) {
      throw new Error(`Missing LX source script: ${srcScript}`)
    }
    const actualHash = sha256File(srcScript)
    if (entry.sha256 && actualHash !== entry.sha256) {
      throw new Error(
        `SHA-256 mismatch for ${entry.id}.js: expected ${entry.sha256}, got ${actualHash}`
      )
    }
    fs.copyFileSync(srcScript, path.join(OUT_SCRIPTS_DIR, `${entry.id}.js`))
    verifiedCount++
  }

  console.log(
    `[mobile:sync] Synced providerBundle.js, isolate-preload.js, manifest.json, and ${verifiedCount} verified LX source scripts into packages/mobile/assets/engine/`
  )
}

main()
