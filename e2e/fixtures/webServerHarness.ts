import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { createDeterministicCoverPng } from './audio'
import { installFixtureExtension } from './fixtureExtension'
import { startFixtureMediaServer, type FixtureMediaServer } from './fixtureServer'

const REPO_ROOT = path.resolve(__dirname, '../..')

async function reserveEphemeralPort(): Promise<number> {
  const srv = net.createServer()
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  const addr = srv.address()
  const port = typeof addr === 'object' && addr ? addr.port : 0
  await new Promise<void>((resolve) => srv.close(() => resolve()))
  if (!port) throw new Error('Failed to allocate ephemeral localhost port')
  return port
}

export interface WebServerHarness {
  baseUrl: string
  port: number
  dataPath: string
  runDir: string
  fixtureServer: FixtureMediaServer
  getServerLog: () => Promise<string>
  stop: () => Promise<void>
}

/**
 * Launches the locally built `web-server` release on an ephemeral `127.0.0.1` port
 * backed by an isolated temp `DATA_PATH` and a deterministic local fixture extension
 * + local MP3 Range media server. Outbound proxy is pinned to an unreachable local
 * blackhole (`HTTP_PROXY=http://127.0.0.1:1`) to guarantee zero external traffic.
 */
export async function startWebServerHarness(options?: { buildDir?: string }): Promise<WebServerHarness> {
  const buildDir = path.resolve(options?.buildDir ?? path.join(REPO_ROOT, 'build'))
  for (const required of ['index.cjs', 'public/index.html', 'public/lyric/index.html']) {
    const target = path.join(buildDir, required)
    if (!fs.existsSync(target) || fs.statSync(target).size === 0) {
      throw new Error(
        `Built Web server artifact missing (${target}). Run "pnpm build:web" before executing Playwright E2E tests.`
      )
    }
  }

  const tmpBase = await fsp.realpath(os.tmpdir())
  const runDir = await fsp.mkdtemp(path.join(tmpBase, 'any-listen-e2e-'))
  const releaseDir = path.join(runDir, 'release')
  const dataPath = path.join(runDir, 'data')
  const logPath = path.join(runDir, 'logs')
  const serverLogFile = path.join(runDir, 'server.log')

  let fixtureServer: FixtureMediaServer | null = null
  let child: ChildProcess | null = null
  let logStream: fs.WriteStream | null = null

  const cleanup = async () => {
    if (child && child.exitCode === null && child.signalCode === null) {
      const closed = once(child, 'close').catch(() => {})
      const waitUnref = (ms: number) =>
        new Promise<void>((resolve) => {
          const t = setTimeout(resolve, ms)
          t.unref()
        })
      child.kill('SIGTERM')
      await Promise.race([closed, waitUnref(4_000)])
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL')
        await Promise.race([closed, waitUnref(1_500)])
      }
    }
    child = null

    if (logStream) {
      logStream.destroy()
      logStream = null
    }

    if (fixtureServer) {
      await fixtureServer.close()
      fixtureServer = null
    }

    const resolvedRunDir = await fsp.realpath(runDir).catch(() => null)
    if (resolvedRunDir && path.dirname(resolvedRunDir) === tmpBase && path.basename(resolvedRunDir).startsWith('any-listen-e2e-')) {
      await fsp.rm(resolvedRunDir, { recursive: true, force: true })
    }
  }

  try {
    await fsp.mkdir(dataPath, { recursive: true })
    await fsp.mkdir(logPath, { recursive: true })
    await fsp.cp(buildDir, releaseDir, { recursive: true })
    await fsp.writeFile(path.join(releaseDir, 'public', 'e2e-cover.png'), createDeterministicCoverPng())

    fixtureServer = await startFixtureMediaServer()
    await installFixtureExtension(dataPath, fixtureServer.url)

    const port = await reserveEphemeralPort()
    const baseUrl = `http://127.0.0.1:${port}`

    logStream = fs.createWriteStream(serverLogFile, { flags: 'a' })
    const env: NodeJS.ProcessEnv = {
      PATH: process.env.PATH,
      HOME: runDir,
      TMPDIR: runDir,
      NODE_ENV: 'production',
      BIND_IP: '127.0.0.1',
      PORT: String(port),
      DATA_PATH: dataPath,
      LOG_PATH: logPath,
      // Blackhole accidental outbound HTTP proxy calls while keeping localhost direct fetch working.
      HTTP_PROXY: 'http://127.0.0.1:1',
    }
    if (process.env.ANY_LISTEN_NATIVE_BINDING) {
      env.ANY_LISTEN_NATIVE_BINDING = process.env.ANY_LISTEN_NATIVE_BINDING
    }

    child = spawn(process.execPath, [path.join(releaseDir, 'index.cjs')], {
      cwd: releaseDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout?.pipe(logStream)
    child.stderr?.pipe(logStream)

    const deadline = Date.now() + 45_000
    let initialized = false
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        const logText = await fsp.readFile(serverLogFile, 'utf8').catch(() => '')
        throw new Error(`web-server exited prematurely with code ${child.exitCode}.\n--- server.log ---\n${logText}`)
      }
      const logText = await fsp.readFile(serverLogFile, 'utf8').catch(() => '')
      if (logText.includes('App initialized successfully')) {
        const ok = await fetch(`${baseUrl}/api/ipc/hello`).then(
          (r) => r.ok,
          () => false
        )
        if (ok) {
          initialized = true
          break
        }
      }
      await delay(120)
    }

    if (!initialized) {
      const logText = await fsp.readFile(serverLogFile, 'utf8').catch(() => '')
      throw new Error(`web-server did not initialize within 45s.\n--- server.log ---\n${logText}`)
    }

    return {
      baseUrl,
      port,
      dataPath,
      runDir,
      fixtureServer,
      getServerLog: () => fsp.readFile(serverLogFile, 'utf8').catch(() => ''),
      stop: cleanup,
    }
  } catch (err) {
    await cleanup()
    throw err
  }
}
