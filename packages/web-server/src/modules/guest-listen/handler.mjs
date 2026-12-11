import { randomBytes } from 'node:crypto'

const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer' }
const deny = (status = 404) => new Response(null, { status, headers })
const json = data => Response.json(data, { headers })
const audioTypes = new Set(['audio/mpeg', 'audio/flac', 'audio/mp4', 'audio/ogg', 'audio/wav'])
const isSource = id => typeof id === 'string' && /^[a-z0-9_-]{1,40}$/.test(id) && !['local', 'webdav'].includes(id)

// Match the resources returned by the guest-only worker's getResourceList(), not the owner's worker.
// Extension IDs select capabilities; artifact verification must happen before starting that worker.
export function bindGuestProviders(resources, allow, musicSearch) {
  return allow.flatMap(({ source, metadataId, playbackId, audio }) => {
    const metadata = resources.musicSearch?.find(item => item.id === source && item.extensionId === metadataId)
    if (!metadata || !resources.musicUrl?.some(item => item.id === source && item.extensionId === playbackId)) return []
    return [{ id: source, name: metadata.name, musicSearch: ({ name, page, limit }) => musicSearch({ extensionId: metadataId, source, name, page, limit }), audio }]
  })
}

// Each provider is a trusted, credential-free server capability, NOT an installed extension or RPC dispatcher.
// musicSearch({name,page,limit}) returns MusicListResult; audio(storedTrack) returns {bytes: Uint8Array,type}.
export function createGuestHandler({ enabled = false, providers = [] } = {}) {
  const publicSources = new Map()
  if (enabled === true) for (const provider of providers) {
    if (!isSource(provider.id) || publicSources.has(provider.id) || typeof provider.name !== 'string' ||
        typeof provider.musicSearch !== 'function' || typeof provider.audio !== 'function') throw new Error('Invalid public source')
    publicSources.set(provider.id, provider)
  }
  const selections = new Map()
  let active = 0, requests = 0, reset = 0
  function issue(data) {
    const id = randomBytes(16).toString('hex')
    if (selections.size >= 1024) selections.delete(selections.keys().next().value)
    selections.set(id, { ...data, until: Date.now() + 900_000 })
    return id
  }
  function tracks(provider, { list }) {
    const items = []
    for (const song of list.slice(0, 30)) {
      if (song?.isLocal !== false || song.meta?.source !== provider.id || typeof song.name !== 'string' || typeof song.singer !== 'string') continue
      items.push({ name: song.name.slice(0, 256), singer: song.singer.slice(0, 256), play: '/guest/audio/' + issue({ kind: 'audio', provider, song }) })
    }
    return json(items)
  }
  return async (method, target, signal) => {
    if (enabled !== true || method !== 'GET' || typeof target !== 'string' || target.length > 2048) return deny()
    if (target === '/guest/platforms') return json(Array.from(publicSources.values(), ({ id, name }) => ({ id, name })))
    // A global budget cannot be bypassed with arbitrary client identifiers or forwarding headers.
    if (reset <= Date.now()) { reset = Date.now() + 60_000; requests = 0 }
    if (active >= 4 || requests >= 120) return deny(429)
    requests++; active++
    const opts = signal ? { signal } : {}
    try {
      signal?.throwIfAborted()
      const request = /^\/guest\/(search|playlists|charts)\?(.+)$/.exec(target)
      if (request) {
        const [, action, raw] = request
        const query = new URLSearchParams(raw)
        const provider = publicSources.get(query.get('source'))
        if (!provider) return deny(400)
        if (action === 'search') {
          const name = query.get('q')?.trim()
          if (query.size !== 2 || !name || name.length > 100 || !/^[\p{L}\p{M}\p{N} '’.,!?&()_-]+$/u.test(name)) return deny(400)
          return tracks(provider, await provider.musicSearch({ name, page: 1, limit: 20, ...opts }))
        }
        if (query.size !== 1 || typeof provider[action] !== 'function') return deny(400)
        const entries = await provider[action](opts)
        return json(entries.slice(0, 40).filter(e => typeof e.name === 'string').map(e => ({
          name: e.name.slice(0, 256), detail: '/guest/' + action + '/' + issue({ kind: action, provider, upstreamId: e.id }),
        })))
      }
      const match = /^\/guest\/(audio|charts|playlists)\/([a-f0-9]{32})$/.exec(target)
      const selection = match && selections.get(match[2])
      if (!selection || selection.kind !== match[1] || selection.until <= Date.now()) return deny()
      const { kind, provider } = selection
      if (kind !== 'audio') return tracks(provider, await provider[kind === 'charts' ? 'chartTracks' : 'playlistTracks'](selection.upstreamId, opts))
      const { bytes, type } = await provider.audio(selection.song, opts)
      if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 32 * 1024 * 1024 || !audioTypes.has(type)) return deny(502)
      return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close() } }), { headers: { ...headers, 'Content-Type': type } })
    } catch {
      return deny(502)
    } finally { active-- }
  }
}
