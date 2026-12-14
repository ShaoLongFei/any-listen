import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MessageChannel, Worker } from 'node:worker_threads'
import { createAddressResolver, dependencyGate, readAudio, resourceGateway } from './provider-network.mjs'

const metadataId = 'online-metadata',
  loaderId = 'lx-api-source-loader'
const scripts = ['qingliang', 'huibq', 'fish']
const unavailable = () => new Error('Guest resource unavailable')
// serverDir is the trusted application release's server directory, never a request parameter.
export async function createGuestRuntime(serverDir, options = {}) {
  try {
    return await startRuntime(serverDir, createAddressResolver(options.publicDnsServers))
  } catch {
    throw unavailable()
  }
}
async function startRuntime(serverDir, address) {
  if (!path.isAbsolute(serverDir)) throw unavailable()
  const require = createRequire(path.join(serverDir, 'index.js'))
  const { createMessage2Call } = require('./message2call.js')
  const preloadScript = await readFile(path.join(serverDir, 'extension-preload.js'), 'utf8')
  const home = await mkdtemp(path.join(tmpdir(), 'anylisten-guest-'))
  const lifetime = new AbortController()
  let gateway,
    worker,
    rpc,
    port,
    closed = false,
    active = 0
  async function close() {
    if (closed) return
    closed = true
    lifetime.abort()
    gateway?.close()
    port?.close()
    rpc?.destroy()
    await worker?.terminate()
    if (path.dirname(home) !== path.resolve(tmpdir()) && path.dirname(home) !== path.normalize(tmpdir()).replace(/\/$/, ''))
      throw unavailable()
    if (!path.basename(home).startsWith('anylisten-guest-')) throw unavailable()
    await rm(home, { recursive: true, force: true })
  }
  try {
    const secret = randomBytes(24).toString('hex')
    const canResolve = dependencyGate(address)
    gateway = await resourceGateway(secret, canResolve.recordBlocked, address)
    const proxyHost = `guest:${secret}@127.0.0.1`,
      proxyPort = String(gateway.port)
    // Set proxy before the built worker starts (its extension-store initializer also uses HTTP).
    worker = new Worker(new URL('./provider-worker.mjs', import.meta.url), {
      workerData: {
        guestProvider: true,
        entry: path.join(serverDir, 'extension-service.worker.js'),
        host: proxyHost,
        port: proxyPort,
      },
      env: { HOME: home, TMPDIR: home, DATA_PATH: home },
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 192 },
      stdout: true,
      stderr: true,
    })
    worker.stdout.resume()
    worker.stderr.resume()
    const channel = new MessageChannel()
    port = channel.port2
    let ready
    const started = new Promise((resolve) => {
      ready = resolve
    })
    const stopped = new Promise((_, reject) => {
      worker.once('error', () => reject(unavailable()))
      worker.once('exit', () => reject(unavailable()))
    })
    stopped.catch(() => {})
    const callbacks = Object.assign(Object.create(null), {
      inited: ready,
      onExtensionEvent() {},
      createExtensionIconPublicPath() {
        return ''
      },
    })
    rpc = createMessage2Call({
      exposeObj: callbacks,
      timeout: 12000,
      isSendErrorStack: false,
      sendMessage: (m) => port.postMessage(m),
    })
    port.on('message', (m) => rpc.message(m))
    worker.postMessage(channel.port1, [channel.port1])
    const api = rpc.remote
    let timer
    try {
      await Promise.race([
        started,
        stopped,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(unavailable()), 8000)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
    await api.setExtensionState({
      clientType: 'web',
      locale: 'zh-cn',
      'proxy.host': proxyHost,
      'proxy.port': proxyPort,
      configFilePath: path.join(home, 'extensions.json'),
      extensionDir: path.join(home, 'ext'),
      dataDir: path.join(home, 'data'),
      tempDir: path.join(home, 'tmp'),
      preloadScript,
      onlineExtensionHost: '',
      gHMirrorHosts: '',
      enableDebug: false,
    })
    await api.loadLocalExtensions()
    const installed = await api.getLocalExtensionList()
    for (const ext of installed) if (!ext.internal && ![loaderId, metadataId].includes(ext.id)) throw unavailable()
    if (
      !installed.some((e) => e.id === metadataId && e.publicKey && e.version === '0.4.12') ||
      !installed.some((e) => e.id === loaderId && e.version === '0.1.7-bundled.1')
    )
      throw unavailable()
    await api.updateExtensionSettings(loaderId, { enabledScripts: scripts })
    await api.startExtensions()
    const { resources } = await api.getResourceList()
    const candidates = await api.getEnabledMusicUrlCandidates()
    async function limited(options, fn) {
      const caller = options instanceof AbortSignal ? options : options?.signal
      const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(35000), ...(caller ? [caller] : [])])
      signal.throwIfAborted()
      if (closed || active >= 4) throw unavailable()
      active++
      // The extension protocol has no per-call cancel: reserve its slot until the RPC settles.
      const running = fn(signal).finally(() => active--)
      let cancel
      try {
        return await Promise.race([
          running,
          new Promise((_, reject) => {
            cancel = () => reject(unavailable())
            signal.addEventListener('abort', cancel, { once: true })
            if (signal.aborted) cancel()
          }),
        ])
      } finally {
        signal.removeEventListener('abort', cancel)
      }
    }
    const providers = []
    for (const source of ['kw', 'wy']) {
      const has = (action) => resources[action]?.some((r) => r.id === source && r.extensionId === metadataId)
      const targets = candidates.filter(
        (c) =>
          c.sourceId === source &&
          c.extensionId === loaderId &&
          scripts.includes(c.sourceScriptId) &&
          c.qualities?.includes('128k')
      )
      if (!has('musicSearch') || !targets.length) continue
      const issued = new WeakSet(),
        playlists = new Set(),
        charts = new Set()
      const action = (name, args = {}) => {
        if (!has(name.startsWith('songlist') ? 'songlist' : name.startsWith('topSongs') ? 'topSongs' : name)) throw unavailable()
        return api.resourceAction(name, { ...args, extensionId: metadataId, source })
      }
      const tracks = (result) => ({
        list: (result?.list ?? []).slice(0, 20).filter((song) => {
          if (song?.meta?.source !== source || song.isLocal !== false || !/^\d{1,20}$/.test(String(song.meta.musicId)))
            return false
          issued.add(song)
          return true
        }),
      })
      const catalog = (items, ids) => {
        ids.clear()
        return (items ?? []).slice(0, 40).flatMap((item) => {
          const id = String(item.id)
          if (!/^[\w.-]{1,64}$/.test(id) || typeof item.name !== 'string') return []
          ids.add(id)
          return [{ id, name: item.name.slice(0, 256) }]
        })
      }
      providers.push({
        id: source,
        name: source === 'kw' ? '酷我音乐' : '网易云音乐',
        musicSearch: ({ name, signal }, options) =>
          limited(options ?? signal, async () => {
            if (typeof name !== 'string' || name.length > 100 || !name.trim() || !/^[\p{L}\p{M}\p{N} '’.,!?&()_-]+$/u.test(name))
              throw unavailable()
            return tracks(await action('musicSearch', { name, page: 1, limit: 20 }))
          }),
        playlists: (options) =>
          limited(options, async (signal) => {
            const sorts = await action('songlistSorts')
            signal.throwIfAborted()
            return catalog((await action('songlist', { sort: sorts[0]?.id ?? '', tag: '', page: 1, limit: 20 })).list, playlists)
          }),
        playlistTracks: (id, options) =>
          limited(options, async () => {
            if (!playlists.has(id)) throw unavailable()
            return tracks(await action('songlistDetail', { id, page: 1, limit: 20 }))
          }),
        charts: (options) => limited(options, async () => catalog(await action('topSongs'), charts)),
        chartTracks: (id, options) =>
          limited(options, async () => {
            if (!charts.has(id)) throw unavailable()
            return tracks(await action('topSongsDetail', { id, date: '', page: 1, limit: 20 }))
          }),
        audio: (song, options) =>
          limited(options, async (signal) => {
            if (!issued.has(song)) throw unavailable()
            for (const target of targets) {
              signal.throwIfAborted()
              if (!(await canResolve(target.sourceScriptId))) continue
              signal.throwIfAborted()
              try {
                const { rawUrl } = await api.resolveMusicUrlByScriptId({
                  scriptId: target.scriptId,
                  musicInfo: song,
                  quality: '128k',
                })
                return await readAudio(rawUrl, source, signal, address)
              } catch {
                /* try the next pinned script */
              }
            }
            throw unavailable()
          }),
      })
    }
    if (!providers.length) throw unavailable()
    return { providers, close }
  } catch (error) {
    await close()
    throw error
  }
}
