import { createRequire } from 'node:module'
import { isMainThread, parentPort, workerData } from 'node:worker_threads'

const fail = () => new Error('Guest resource unavailable')
const take = (rows, n) => (Array.isArray(rows) ? rows.slice(0, n) : [])
const text = (s, n) => (typeof s === 'string' ? s.slice(0, n) : '')
const id = (s) => (typeof s === 'number' && Number.isSafeInteger(s) ? String(s) : text(s, 64))
const catalog = (rows) => take(rows, 40).map((r) => ({ id: id(r?.id), name: text(r?.name, 256) }))
export function projectResource(action, result, source) {
  if (action === 'topSongs' || action === 'songlistSorts') return catalog(result)
  if (action === 'songlist') return { list: catalog(result?.list) }
  if (!['musicSearch', 'songlistDetail', 'topSongsDetail'].includes(action)) throw fail()
  return {
    list: take(result?.list, 20)
      .filter((r) => r?.isLocal === false && r.meta?.source === source && /^\d{1,20}$/.test(id(r.meta.musicId)))
      .map((r) => ({
        name: text(r.name, 256),
        singer: text(r.singer, 256),
        isLocal: false,
        meta: { source, musicId: id(r.meta.musicId) },
      })),
  }
}
// Replace only this private worker's release transport. The actual signed-bundle loader,
// VM, resource registration and pinned script resolver are unchanged. Raw extension
// events and data never enter a MessagePort, even transiently.
if (!isMainThread && workerData?.guestProvider === true) {
  const { entry, host, port: proxyPort } = workerData,
    require = createRequire(entry)
  require('./preload-helper.js').setProxyByHost(host, proxyPort)
  const transport = require.resolve('./worker.js')
  require(transport)
  const { createMessage2Call } = require('./message2call.js')
  const callbacks = Object.assign(Object.create(null), {
    inited() {},
    onExtensionEvent() {},
    createExtensionIconPublicPath() {
      return ''
    },
  })
  require.cache[transport].exports = {
    async exposeWorker(api) {
      const channel = await new Promise((resolve) => parentPort.once('message', resolve))
      const handlers = {
        async setExtensionState(state) {
          await api.setExtensionState(state)
        },
        async loadLocalExtensions() {
          await api.loadLocalExtensions()
        },
        async startExtensions() {
          await api.startExtensions()
        },
        async updateExtensionSettings(...args) {
          await api.updateExtensionSettings(...args)
        },
        async getLocalExtensionList() {
          return take(await api.getLocalExtensionList(), 64).map((r) => ({
            id: text(r.id, 80),
            internal: r.internal === true,
            publicKey: !!r.publicKey,
            version: text(r.version, 40),
          }))
        },
        async getResourceList() {
          const { resources } = await api.getResourceList()
          return {
            resources: Object.fromEntries(
              ['musicSearch', 'songlist', 'topSongs'].map((name) => [
                name,
                take(resources[name], 64).map((r) => ({ id: text(r.id, 40), extensionId: text(r.extensionId, 80) })),
              ])
            ),
          }
        },
        async getEnabledMusicUrlCandidates() {
          return take(await api.getEnabledMusicUrlCandidates(), 128)
            .filter(
              (r) =>
                ['kw', 'wy'].includes(r.sourceId) &&
                r.extensionId === 'lx-api-source-loader' &&
                ['qingliang', 'huibq', 'fish'].includes(r.sourceScriptId)
            )
            .map((r) => ({
              sourceId: r.sourceId,
              sourceScriptId: r.sourceScriptId,
              scriptId: text(r.scriptId, 160),
              extensionId: r.extensionId,
              qualities: take(r.qualities, 12).includes('128k') ? ['128k'] : [],
            }))
        },
        async resourceAction(action, params) {
          if (
            !['musicSearch', 'songlistSorts', 'songlist', 'songlistDetail', 'topSongs', 'topSongsDetail'].includes(action) ||
            !['kw', 'wy'].includes(params?.source) ||
            params.extensionId !== 'online-metadata'
          )
            throw fail()
          return projectResource(action, await api.resourceAction(action, params), params.source)
        },
        async resolveMusicUrlByScriptId(params) {
          const { rawUrl } = await api.resolveMusicUrlByScriptId(params)
          if (typeof rawUrl !== 'string' || rawUrl.length > 4096) throw fail()
          return { rawUrl }
        },
      }
      const exposeObj = Object.create(null)
      for (const [name, fn] of Object.entries(handlers))
        exposeObj[name] = async (...args) => {
          try {
            return await fn(...args)
          } catch {
            throw fail()
          }
        }
      const rpc = createMessage2Call({ exposeObj, isSendErrorStack: false, sendMessage: (m) => channel.postMessage(m) })
      channel.on('message', (m) => rpc.message(m))
      void rpc.remote.inited()
      return { remote: callbacks }
    },
  }
  require(entry)
}
