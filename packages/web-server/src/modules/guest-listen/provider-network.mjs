import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import http from 'node:http'
import https from 'node:https'
import { connect, isIPv4 } from 'node:net'
import { Transform } from 'node:stream'

const denied = () => new Error('Guest upstream unavailable')
export function publicAddress(ip) {
  if (!isIPv4(ip)) return false
  const [a, b, c] = ip.split('.').map(Number)
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  )
}
const domains = { kw: ['kuwo.cn', 'sycdn.kuwo.cn'], wy: ['music.126.net', 'music.163.com'] }
function allowed(host, roots) {
  return roots?.some((root) => host === root || host.endsWith('.' + root))
}
export function mediaTarget(raw, source) {
  const url = new URL(raw)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.port ||
    url.username ||
    url.password ||
    !allowed(url.hostname, domains[source])
  )
    throw denied()
  return url
}
// The pinned Huibq script needs this exact API for EVERY musicUrl request. Fish
// also contacts a bootstrap host, but we have no verified mandatory per-track
// dependency for it. Do not infer one from a pooled CONNECT or a track error.
export function dependencyGate(resolve4 = (host) => lookup(host, { all: true, family: 4 }), now = () => performance.now()) {
  let blockedUntil = 0,
    pending
  const host = 'lxmusicapi.onrender.com'
  function recordBlocked(name) {
    if (name === host) blockedUntil = now() + 5000
  }
  const canResolve = async (script) => {
    if (script !== 'huibq') return true
    if (now() < blockedUntil) return false
    pending ??= Promise.resolve()
      .then(() => resolve4(host))
      .then(
        (rows) => {
          const blocked = rows.some((r) => isIPv4(r.address) && !publicAddress(r.address))
          if (blocked) recordBlocked(host)
          return !blocked
        },
        () => true
      )
      .finally(() => {
        pending = undefined
      })
    // An inconclusive preflight must not delay a working resolver. The actual
    // CONNECT always repeats DNS validation and pins the chosen address.
    let timer
    try {
      return await Promise.race([
        pending,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(true), 250)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
  return Object.assign(canResolve, { recordBlocked })
}
async function address(host, onBlocked) {
  const results = await lookup(host, { all: true, family: 4 })
  if (!results.length) throw denied()
  if (results.some((r) => !publicAddress(r.address))) {
    onBlocked?.(host)
    throw denied()
  }
  return results[0].address
}
// All script HTTP traffic goes through this loopback-only CONNECT gateway. A fresh
// random Basic credential prevents other local users from borrowing the capability.
export function byteLimit(max) {
  let total = 0
  return new Transform({
    transform(chunk, _, done) {
      total += chunk.length
      if (total > max) done(denied())
      else done(null, chunk)
    },
  })
}
export async function resourceGateway(secret, onBlocked) {
  const sockets = new Set()
  const server = http.createServer((_req, res) => res.writeHead(403).end())
  server.maxConnections = 16
  server.on('connection', (sock) => {
    const deadline = setTimeout(() => sock.destroy(), 20000)
    sock.once('close', () => clearTimeout(deadline))
    sockets.add(sock)
    sock.on('close', () => sockets.delete(sock))
    sock.on('error', () => {})
    sock.setTimeout(15000, () => sock.destroy())
  })
  server.on('connect', async (req, sock, head) => {
    try {
      const match = /^([a-z0-9.-]+):(80|443)$/.exec(req.url)
      if (
        !match ||
        req.headers['proxy-authorization'] !== 'Basic ' + Buffer.from('guest:' + secret).toString('base64') ||
        !allowed(match[1], ['kuwo.cn', 'music.163.com', 'lxmusicapi.onrender.com', 'm-api.ceseet.me'])
      )
        throw denied()
      const host = await address(match[1], onBlocked)
      if (sock.destroyed) return
      const target = connect({ host, port: Number(match[2]) })
      target.on('error', () => sock.destroy())
      sock.once('close', () => target.destroy())
      if (sock.destroyed) return target.destroy()
      const upload = byteLimit(512 * 1024),
        download = byteLimit(4 * 1024 * 1024)
      const stop = () => {
        sock.destroy()
        target.destroy()
        upload.destroy()
        download.destroy()
      }
      upload.on('error', stop)
      download.on('error', stop)
      sock.once('close', stop)
      target.once('close', () => sock.end())
      target.once('connect', () => {
        sock.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        upload.pipe(target)
        if (head.length) upload.write(head)
        sock.pipe(upload)
        target.pipe(download).pipe(sock)
      })
    } catch {
      sock.destroy()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    port: server.address().port,
    close() {
      server.close()
      for (const sock of sockets) sock.destroy()
    },
  }
}
function audioType(buf) {
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 255 && (buf[1] & 0xe0) === 0xe0)) return 'audio/mpeg'
  if (buf.toString('ascii', 0, 4) === 'fLaC') return 'audio/flac'
  if (buf.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg'
  if (buf.toString('ascii', 4, 8) === 'ftyp') return 'audio/mp4'
  throw denied()
}
export async function readAudio(raw, source, caller) {
  const timeout = AbortSignal.timeout(20000),
    signal = caller ? AbortSignal.any([caller, timeout]) : timeout,
    max = 32 * 1024 * 1024
  for (let hop = 0; hop <= 2; hop++) {
    signal.throwIfAborted()
    const url = mediaTarget(raw, source)
    const req = (url.protocol === 'https:' ? https : http).get(url, {
      agent: false,
      family: 4,
      autoSelectFamily: false,
      signal,
      lookup: (host, _, cb) => {
        address(host).then((ip) => cb(null, ip, 4), cb)
      },
    })
    const [res] = await once(req, 'response')
    try {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        raw = new URL(res.headers.location, url).href
        continue
      }
      if (
        res.statusCode !== 200 ||
        Number(res.headers['content-length']) > max ||
        (res.headers['content-encoding'] ?? 'identity') !== 'identity'
      )
        throw denied()
      let size = 0
      const chunks = []
      for await (const chunk of res) {
        size += chunk.length
        if (size > max) throw denied()
        chunks.push(chunk)
      }
      const bytes = Buffer.concat(chunks, size)
      return { bytes, type: audioType(bytes) }
    } finally {
      res.destroy()
    }
  }
  throw denied()
}
