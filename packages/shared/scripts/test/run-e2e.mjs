#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const buildDir = path.join(rootDir, 'build')
const requiredArtifacts = ['index.cjs', 'public/index.html', 'public/lyric/index.html']

const rawArgs = process.argv.slice(2)
const forceBuild = rawArgs.includes('--build')
const playwrightArgs = rawArgs.filter((arg) => arg !== '--build')

const isBuilt = requiredArtifacts.every((rel) => {
  const full = path.join(buildDir, rel)
  return fs.existsSync(full) && fs.statSync(full).size > 0
})

if (forceBuild || !isBuilt) {
  console.log('==> Building Web release (`pnpm build:web`) before running Playwright E2E...')
  const buildResult = spawnSync('pnpm', ['build:web'], {
    cwd: rootDir,
    stdio: 'inherit',
  })
  if (buildResult.status !== 0) {
    process.exit(buildResult.status ?? 1)
  }
}

console.log('==> Running Playwright Web E2E suite...')
const result = spawnSync('pnpm', ['exec', 'playwright', 'test', ...playwrightArgs], {
  cwd: rootDir,
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
