import { lookup } from 'node:dns/promises'
import { once } from 'node:events'
import http from 'node:http'
import https from 'node:https'
import { BlockList, connect, isIPv4, isIPv6 } from 'node:net'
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
export function dependencyGate(resolveAddress = address, now = () => performance.now()) {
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
      .then(() => resolveAddress(host, recordBlocked))
      .then(
        () => true,
        () => now() >= blockedUntil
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
const reserved6 = new BlockList()
for (const [prefix, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
])
  reserved6.addSubnet(prefix, bits, 'ipv6')
const publicV6 = (ip) => isIPv6(ip) && /^[23][a-f\d]{3}:/i.test(ip) && !ip.includes('%') && !reserved6.check(ip, 'ipv6')
const fake = (ip) => isIPv4(ip) && /^198\.(18|19)\./.test(ip)

// Operator choices, not caller-supplied URLs. TLS verifies the provider name; TCP uses the listed IP.
const endpoints = new Map([
  ['223.5.5.5', 'https://dns.alidns.com/resolve'],
  ['8.8.8.8', 'https://dns.google/resolve'],
  ['1.1.1.1', 'https://cloudflare-dns.com/dns-query'],
])
async function queryDns(server, host, signal) {
  const url = new URL(endpoints.get(server))
  url.searchParams.set('name', host)
  url.searchParams.set('type', 'A')
  const req = https.get(url, {
    signal,
    agent: false,
    family: 4,
    autoSelectFamily: false,
    servername: url.hostname,
    rejectUnauthorized: true,
    lookup: (_name, _options, cb) => cb(null, server, 4),
    headers: { accept: 'application/dns-json' },
  })
  const [res] = await once(req, 'response')
  try {
    if (res.statusCode !== 200) throw denied()
    let size = 0
    const chunks = []
    for await (const chunk of res) {
      if ((size += chunk.length) > 16384) throw denied()
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } finally {
    res.destroy()
  }
}
const dnsName = (name) => typeof name === 'string' && name.toLowerCase().replace(/\.$/, '')
function dnsAnswers(msg, host) {
  const questions = Array.isArray(msg.Question) ? msg.Question : [msg.Question]
  if (
    msg.Status !== 0 ||
    msg.TC !== false ||
    questions.length !== 1 ||
    questions[0]?.type !== 1 ||
    dnsName(questions[0].name) !== host ||
    !Array.isArray(msg.Answer) ||
    !msg.Answer.length
  )
    throw denied()
  const aliases = new Map(),
    answers = []
  let ttl = 60
  for (const row of msg.Answer) {
    if (!Number.isInteger(row.TTL) || row.TTL < 0) throw denied()
    ttl = Math.min(ttl, row.TTL)
    const name = dnsName(row.name)
    if (row.type === 5 && !aliases.has(name)) aliases.set(name, dnsName(row.data))
    else if (row.type === 1 && publicAddress(row.data)) answers.push({ name, address: row.data })
    else throw denied()
  }
  let name = host
  const seen = new Set()
  while (aliases.has(name)) {
    seen.add(name)
    const next = aliases.get(name)
    aliases.delete(name)
    if (!next || seen.has(next)) throw denied()
    name = next
  }
  if (aliases.size || !answers.length || answers.some((r) => r.name !== name)) throw denied()
  return answers.map((r) => ({ address: r.address, ttl }))
}

// Per-runtime resolver. Only the trusted A answer is cached: system policy is rechecked on every connection.
export function createAddressResolver(
  servers = [],
  { system = (host) => lookup(host, { all: true }), trusted, now = () => performance.now(), timeout = 2000 } = {}
) {
  if (
    !Array.isArray(servers) ||
    servers.length > endpoints.size ||
    new Set(servers).size !== servers.length ||
    !Array.from(servers).every((ip) => endpoints.has(ip))
  )
    throw denied()
  const choices = [...servers]
  trusted ??= async (host, signal) => {
    for (const server of choices) {
      signal.throwIfAborted()
      let msg
      try {
        msg = await queryDns(
          server,
          host,
          AbortSignal.any([signal, AbortSignal.timeout(Math.max(1, Math.floor(timeout / choices.length)))])
        )
      } catch {
        continue
      }
      // Never shop another resolver for a more permissive DNS answer.
      return dnsAnswers(msg, host)
    }
    throw denied()
  }
  const cache = new Map()
  let active = 0
  return async (host, onBlocked) => {
    if (active >= 8) throw denied()
    active++
    let timer
    const deadline = new AbortController()
    const blocked = () => {
      if (!deadline.signal.aborted) onBlocked?.(host)
      throw denied()
    }
    const work = (async () => {
      const rows = await system(host)
      if (deadline.signal.aborted || !rows.length) throw denied()
      const first = rows.find((r) => publicAddress(r.address))
      if (first && rows.every((r) => publicAddress(r.address) || publicV6(r.address))) return first.address
      if (!choices.length || !rows.every((r) => fake(r.address))) return blocked()
      const hit = cache.get(host)
      if (hit && hit.until > now()) return hit.ip
      const answers = await trusted(host, deadline.signal)
      if (deadline.signal.aborted || !answers.length || !answers.every((r) => publicAddress(r.address))) return blocked()
      const ttl = Math.min(60, ...answers.map((r) => r.ttl))
      const ip = answers[0].address
      if (ttl > 0) {
        if (cache.size >= 128) cache.delete(cache.keys().next().value)
        cache.set(host, { ip, until: now() + ttl * 1000 })
      }
      return ip
    })().finally(() => active--)
    try {
      return await Promise.race([
        work,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            deadline.abort()
            reject(denied())
          }, timeout)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }
}
const address = createAddressResolver()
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
export async function resourceGateway(secret, onBlocked, resolveAddress = address) {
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
      const host = await resolveAddress(match[1], onBlocked)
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
export async function readAudio(raw, source, caller, resolveAddress = address) {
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
      ...(url.protocol === 'https:' && { servername: url.hostname, rejectUnauthorized: true }),
      lookup: (host, _, cb) => {
        resolveAddress(host).then((ip) => cb(null, ip, 4), cb)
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
