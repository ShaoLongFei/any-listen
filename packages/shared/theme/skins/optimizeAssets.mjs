#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { SKIN_DEFINITIONS } from './definitions.mjs'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(dirname, '../../../..')
const webAssetsDir = path.join(dirname, 'assets')
const mobileAssetsDir = path.join(repoRoot, 'packages/mobile/assets/skins')
const CWEBP = fs.existsSync('/opt/homebrew/bin/cwebp') ? '/opt/homebrew/bin/cwebp' : 'cwebp'

const PROFILES = {
  web: {
    dir: webAssetsDir,
    full: { width: 1920, height: 1080, maxBytes: 420_000, ext: '.webp' },
    thumb: { width: 480, height: 270, maxBytes: 55_000, ext: '.thumb.webp' },
  },
  mobile: {
    dir: mobileAssetsDir,
    full: { width: 1080, height: 1920, maxBytes: 420_000, ext: '.webp' },
    thumb: { width: 360, height: 520, maxBytes: 55_000, ext: '_thumb.webp' },
  },
}

const encodeVariant = (inputPath, outPath, { width, height, maxBytes }) => {
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  const qualities = [84, 76, 68, 60, 52, 44]
  let finalSize = 0
  for (const q of qualities) {
    execFileSync(
      CWEBP,
      ['-quiet', '-m', '6', '-q', String(q), '-resize', String(width), String(height), inputPath, '-o', outPath],
      { stdio: 'inherit' }
    )
    finalSize = fs.statSync(outPath).size
    if (finalSize <= maxBytes) {
      return { q, bytes: finalSize }
    }
  }
  return { q: qualities[qualities.length - 1], bytes: finalSize }
}

const pruneWebOrphans = () => {
  if (!fs.existsSync(webAssetsDir)) return
  const expected = new Set()
  for (const skin of SKIN_DEFINITIONS) {
    if (skin.backdropFile) expected.add(skin.backdropFile)
    if (skin.thumbFile) expected.add(skin.thumbFile)
  }
  for (const entry of fs.readdirSync(webAssetsDir)) {
    if (entry.endsWith('.webp') && !expected.has(entry)) {
      fs.unlinkSync(path.join(webAssetsDir, entry))
      console.log(`Pruned orphan asset: ${entry}`)
    }
  }
}

const args = process.argv.slice(2)
if (args.includes('--prune')) {
  pruneWebOrphans()
  process.exit(0)
}

const getArg = (flag) => {
  const idx = args.indexOf(flag)
  return idx >= 0 ? args[idx + 1] : undefined
}

const target = getArg('--target')
const id = getArg('--id')
const input = getArg('--input')

if (!target || !PROFILES[target] || !id || !input) {
  console.error('Usage: node optimizeAssets.mjs --target <web|mobile> --id <skinId> --input <rawPath> | --prune')
  process.exit(1)
}

const profile = PROFILES[target]
const fullOut = path.join(profile.dir, `${id}${profile.full.ext}`)
const thumbOut = path.join(profile.dir, `${id}${profile.thumb.ext}`)

const fullRes = encodeVariant(input, fullOut, profile.full)
const thumbRes = encodeVariant(input, thumbOut, profile.thumb)
console.log(
  `[${target}] ${id}: full=${(fullRes.bytes / 1024).toFixed(1)}KB (q=${fullRes.q}), thumb=${(thumbRes.bytes / 1024).toFixed(1)}KB (q=${thumbRes.q})`
)
