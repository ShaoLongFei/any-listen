import assert from 'node:assert/strict'
import test from 'node:test'

import type { UserConfig } from 'vite'

type BuildConfigFn = (mode: string) => UserConfig

const loadBuildConfig = async (nodeEnv: 'production' | 'development', tag: string): Promise<BuildConfigFn> => {
  const prev = process.env.NODE_ENV
  process.env.NODE_ENV = nodeEnv
  try {
    const mod = (await import(`./vite.config.web.ts?env=${tag}`)) as { buildConfig: BuildConfigFn }
    return mod.buildConfig
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = prev
  }
}

const getRollupOutput = (config: UserConfig) => {
  const output = config.build?.rolldownOptions?.output
  assert.ok(output && !Array.isArray(output), 'expected single rolldown output config')
  return output
}

test('production web-preload config hashes both entry and shared chunk filenames', async () => {
  const buildConfig = await loadBuildConfig('production', 'prod')
  const output = getRollupOutput(buildConfig('web'))

  assert.equal(typeof output.entryFileNames, 'string')
  assert.equal(typeof output.chunkFileNames, 'string')
  assert.match(output.entryFileNames as string, /\[hash\]/, 'entryFileNames must include [hash] in production')
  assert.match(
    output.chunkFileNames as string,
    /\[hash\]/,
    'chunkFileNames must include [hash] in production because static-file serves JS with Cache-Control: immutable'
  )
})

test('development web-preload config keeps stable unhashed entry and chunk filenames', async () => {
  const buildConfig = await loadBuildConfig('development', 'dev')
  const output = getRollupOutput(buildConfig('web'))

  assert.equal(output.entryFileNames, '[name].js')
  assert.equal(output.chunkFileNames, '[name].js')
})
