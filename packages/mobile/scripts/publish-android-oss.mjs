#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const MOBILE_DIR = path.resolve(__dirname, '..')
const ROOT_DIR = path.resolve(MOBILE_DIR, '..', '..')
const DEFAULT_RELEASES_DIR = path.join(MOBILE_DIR, 'releases')
const DEFAULT_BUNDLED_CHANGELOG_PATH = path.join(MOBILE_DIR, 'assets', 'releases', 'changelog.json')

const RELEASE_FILE_RE = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.md$/

function stripQuotes(value) {
  const trimmed = String(value ?? '').trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

export function compareSemverDesc(a, b) {
  const parse = (ver) => {
    const clean = String(ver ?? '').trim().replace(/^v/i, '')
    const [core, pre = ''] = clean.split('-', 2)
    const parts = core.split('.').map((n) => Number.parseInt(n, 10))
    return {
      major: Number.isFinite(parts[0]) ? parts[0] : 0,
      minor: Number.isFinite(parts[1]) ? parts[1] : 0,
      patch: Number.isFinite(parts[2]) ? parts[2] : 0,
      pre,
    }
  }
  const pa = parse(a)
  const pb = parse(b)
  if (pa.major !== pb.major) return pb.major - pa.major
  if (pa.minor !== pb.minor) return pb.minor - pa.minor
  if (pa.patch !== pb.patch) return pb.patch - pa.patch
  // Stable release ranks above prerelease of same major.minor.patch
  if (!pa.pre && pb.pre) return -1
  if (pa.pre && !pb.pre) return 1
  return pb.pre.localeCompare(pa.pre)
}

export function parseReleaseMarkdown(rawText, fallbackVersion = '') {
  const normalized = String(rawText ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
  let frontmatterBlock = ''
  let body = normalized.trim()
  let hasFrontmatter = false

  const openMatch = normalized.match(/^---[ \t]*\n/)
  if (openMatch) {
    const rest = normalized.slice(openMatch[0].length)
    const closeMatch = rest.match(/\n---[ \t]*(?=\n|$)/)
    if (closeMatch && closeMatch.index !== undefined) {
      hasFrontmatter = true
      frontmatterBlock = rest.slice(0, closeMatch.index)
      body = rest.slice(closeMatch.index + closeMatch[0].length).replace(/^\n+/, '').trim()
    }
  }

  let version = String(fallbackVersion ?? '').trim().replace(/^v/i, '')
  let date = ''
  let summary = ''
  const highlights = []

  if (hasFrontmatter) {
    let inHighlights = false
    for (const rawLine of frontmatterBlock.split('\n')) {
      const trimmed = rawLine.trim()
      if (!trimmed || trimmed.startsWith('#')) continue

      if (inHighlights) {
        const listMatch = rawLine.match(/^\s*-\s+(.+)$/)
        if (listMatch) {
          const item = stripQuotes(listMatch[1])
          if (item) highlights.push(item)
          continue
        }
        inHighlights = false
      }

      const kvMatch = rawLine.match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/)
      if (!kvMatch) continue
      const key = kvMatch[1].trim()
      const val = stripQuotes(kvMatch[2])

      if (key === 'version' && val) version = val.replace(/^v/i, '')
      else if (key === 'date') date = val
      else if (key === 'summary') summary = val
      else if (key === 'highlights') {
        inHighlights = true
        if (val.startsWith('[') && val.endsWith(']')) {
          inHighlights = false
          const inner = val.slice(1, -1).trim()
          if (inner) {
            for (const item of inner.split(',')) {
              const cleaned = stripQuotes(item)
              if (cleaned) highlights.push(cleaned)
            }
          }
        }
      }
    }
  }

  return {
    version,
    date,
    summary,
    highlights,
    body,
    hasFrontmatter,
  }
}

export function formatMobileReleaseNotes({ summary = '', highlights = [] }) {
  const cleanSummary = String(summary ?? '').trim()
  const cleanHighlights = (Array.isArray(highlights) ? highlights : [])
    .map((item) => String(item ?? '').trim())
    .filter(Boolean)

  const parts = []
  if (cleanSummary) {
    parts.push(cleanSummary)
  }
  if (cleanHighlights.length > 0) {
    parts.push(cleanHighlights.map((item) => `- ${item}`).join('\n'))
  }
  return parts.join('\n\n').trim()
}

export function buildChangelogIndex(releasesDir = DEFAULT_RELEASES_DIR) {
  if (!fs.existsSync(releasesDir)) {
    return { schemaVersion: 1, entries: [] }
  }

  const entries = []
  for (const fileName of fs.readdirSync(releasesDir)) {
    const match = fileName.match(RELEASE_FILE_RE)
    if (!match) continue
    const fallbackVersion = match[1]
    const filePath = path.join(releasesDir, fileName)
    if (!fs.statSync(filePath).isFile()) continue
    const raw = fs.readFileSync(filePath, 'utf8')
    const parsed = parseReleaseMarkdown(raw, fallbackVersion)
    if (!parsed.hasFrontmatter || (!parsed.summary && parsed.highlights.length === 0)) {
      throw new Error(
        `Invalid release frontmatter in ${fileName}: expected YAML frontmatter with summary/highlights (see TEMPLATE.md)`,
      )
    }
    if (!parsed.version) continue
    entries.push({
      version: parsed.version,
      date: parsed.date,
      summary: parsed.summary,
      highlights: parsed.highlights,
    })
  }

  entries.sort((a, b) => compareSemverDesc(a.version, b.version))
  return {
    schemaVersion: 1,
    entries,
  }
}

export function syncBundledChangelog({
  releasesDir = DEFAULT_RELEASES_DIR,
  outPath = DEFAULT_BUNDLED_CHANGELOG_PATH,
} = {}) {
  const index = buildChangelogIndex(releasesDir)
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
  return index
}

export function resolveReleaseNotesForVersion({
  versionName,
  notes = '',
  notesFile = '',
  releasesDir = DEFAULT_RELEASES_DIR,
}) {
  if (String(notes ?? '').trim()) {
    return String(notes).trim()
  }

  const targetFile = notesFile
    ? path.resolve(notesFile)
    : path.join(releasesDir, `v${String(versionName).trim()}.md`)

  if (!fs.existsSync(targetFile)) {
    throw new Error(
      `Release notes file not found: ${targetFile} (create releases/v${versionName}.md from TEMPLATE.md or pass --notes / --notes-file)`,
    )
  }

  const raw = fs.readFileSync(targetFile, 'utf8')
  const parsed = parseReleaseMarkdown(raw, versionName)

  if (parsed.hasFrontmatter) {
    const mobileNotes = formatMobileReleaseNotes(parsed)
    if (!mobileNotes) {
      throw new Error(
        `Release frontmatter in ${targetFile} must define summary or highlights for mobile display`,
      )
    }
    return mobileNotes
  }

  // Explicit --notes-file override may supply plain concise Markdown without frontmatter;
  // standard releases/v<ver>.md must carry frontmatter so detailed archive bodies never leak to mobile.
  if (notesFile) {
    const plain = raw.replace(/^\uFEFF/, '').trim()
    if (!plain) {
      throw new Error(`Release notes file is empty: ${targetFile}`)
    }
    return plain
  }

  throw new Error(
    `Missing YAML frontmatter in ${targetFile}: add summary/highlights frontmatter (see TEMPLATE.md) so detailed body text is not shipped to mobile`,
  )
}

export function parseEnvContent(text) {
  const result = {}
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eqIdx = line.indexOf('=')
    if (eqIdx <= 0) continue
    const key = line.slice(0, eqIdx).trim()
    let value = line.slice(eqIdx + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    result[key] = value
  }
  return result
}

export function buildOssV1Authorization({
  method,
  contentMd5 = '',
  contentType = '',
  date,
  canonicalResource,
  accessKeyId,
  accessKeySecret,
}) {
  const canonicalString = `${method.toUpperCase()}\n${contentMd5}\n${contentType}\n${date}\n${canonicalResource}`
  const signature = crypto
    .createHmac('sha1', accessKeySecret)
    .update(canonicalString)
    .digest('base64')
  return `OSS ${accessKeyId}:${signature}`
}

export function buildLatestManifest({
  versionName,
  versionCode,
  releaseNotes,
  publishedAt,
  apkUrl,
  sha256,
  sizeBytes,
}) {
  return {
    schemaVersion: 1,
    versionName: String(versionName).trim(),
    versionCode: Number(versionCode),
    releaseNotes: String(releaseNotes ?? '').trim(),
    publishedAt: publishedAt || new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    apk: {
      url: String(apkUrl).trim(),
      sha256: String(sha256).trim().toLowerCase(),
      sizeBytes: Number(sizeBytes),
    },
  }
}

export function readPubspecVersion(pubspecPath = path.join(MOBILE_DIR, 'pubspec.yaml')) {
  const raw = fs.readFileSync(pubspecPath, 'utf8')
  const match = raw.match(/^version:\s*([^\s+]+)(?:\+(\d+))?/m)
  if (!match) {
    throw new Error(`Unable to parse version from ${pubspecPath}`)
  }
  return {
    versionName: match[1].trim(),
    versionCode: Number.parseInt(match[2] || '1', 10),
  }
}

function normalizePrefix(prefix) {
  return String(prefix || 'koda-releases/android')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '')
}

async function computeFileDigests(filePath) {
  return new Promise((resolve, reject) => {
    const sha256 = crypto.createHash('sha256')
    const md5 = crypto.createHash('md5')
    let sizeBytes = 0
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => {
      sha256.update(chunk)
      md5.update(chunk)
      sizeBytes += chunk.length
    })
    stream.on('error', reject)
    stream.on('end', () => {
      resolve({
        sha256: sha256.digest('hex'),
        md5Base64: md5.digest('base64'),
        sizeBytes,
      })
    })
  })
}

async function putOssObject({
  fetchImpl,
  bucket,
  region,
  objectKey,
  body,
  contentType,
  cacheControl,
  contentMd5,
  accessKeyId,
  accessKeySecret,
}) {
  const host = `${bucket}.${region}.aliyuncs.com`
  const url = `https://${host}/${objectKey}`
  const date = new Date().toUTCString()
  const canonicalResource = `/${bucket}/${objectKey}`
  const authorization = buildOssV1Authorization({
    method: 'PUT',
    contentMd5,
    contentType,
    date,
    canonicalResource,
    accessKeyId,
    accessKeySecret,
  })
  const res = await fetchImpl(url, {
    method: 'PUT',
    headers: {
      Date: date,
      'Content-Type': contentType,
      'Content-MD5': contentMd5,
      'Cache-Control': cacheControl,
      Authorization: authorization,
    },
    body,
  })
  if (!res.ok) {
    const errText = await res.text().catch(() => '')
    throw new Error(`OSS PUT ${objectKey} failed (HTTP ${res.status}): ${errText.slice(0, 300)}`)
  }
  return url
}

export async function publishAndroidRelease(options, deps = {}) {
  const fetchImpl = deps.fetchImpl || globalThis.fetch
  const {
    apkPath,
    versionName,
    versionCode,
    releaseNotes = '',
    publishedAt,
    changelogIndex = null,
    bucket,
    region,
    prefix = 'koda-releases/android',
    accessKeyId,
    accessKeySecret,
    dryRun = false,
  } = options

  if (!apkPath || !fs.existsSync(apkPath)) {
    throw new Error(`APK file not found: ${apkPath || '(empty)'}`)
  }
  if (!versionName || !Number.isInteger(Number(versionCode)) || Number(versionCode) <= 0) {
    throw new Error(`Invalid version metadata: versionName=${versionName}, versionCode=${versionCode}`)
  }
  if (!bucket || !region) {
    throw new Error('Missing OSS_BUCKET or OSS_REGION')
  }
  if (!dryRun && (!accessKeyId || !accessKeySecret)) {
    throw new Error('Missing OSS_ACCESS_KEY_ID or OSS_ACCESS_KEY_SECRET (configure in .env.oss.local or env)')
  }

  const cleanPrefix = normalizePrefix(prefix)
  const apkFileName = `koda-v${versionName}-b${versionCode}-arm64.apk`
  const apkKey = `${cleanPrefix}/${apkFileName}`
  const changelogKey = `${cleanPrefix}/changelog.json`
  const manifestKey = `${cleanPrefix}/latest.json`
  const baseUrl = `https://${bucket}.${region}.aliyuncs.com`
  const apkUrl = `${baseUrl}/${apkKey}`
  const changelogUrl = `${baseUrl}/${changelogKey}`
  const manifestUrl = `${baseUrl}/${manifestKey}`

  const { sha256, md5Base64, sizeBytes } = await computeFileDigests(apkPath)
  if (sizeBytes <= 0) {
    throw new Error(`APK file is empty: ${apkPath}`)
  }

  const manifest = buildLatestManifest({
    versionName,
    versionCode: Number(versionCode),
    releaseNotes,
    publishedAt,
    apkUrl,
    sha256,
    sizeBytes,
  })
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  const manifestMd5Base64 = crypto.createHash('md5').update(manifestBytes).digest('base64')

  const hasChangelog = changelogIndex && Array.isArray(changelogIndex.entries)
  const changelogBytes = hasChangelog
    ? Buffer.from(`${JSON.stringify(changelogIndex, null, 2)}\n`, 'utf8')
    : null
  const changelogMd5Base64 = changelogBytes
    ? crypto.createHash('md5').update(changelogBytes).digest('base64')
    : ''

  if (dryRun) {
    return {
      dryRun: true,
      apkKey,
      apkUrl,
      changelogKey: hasChangelog ? changelogKey : null,
      changelogUrl: hasChangelog ? changelogUrl : null,
      changelogIndex: hasChangelog ? changelogIndex : null,
      manifestKey,
      manifestUrl,
      sha256,
      sizeBytes,
      manifest,
    }
  }

  const apkBuffer = fs.readFileSync(apkPath)

  // Step 1: Upload APK first
  await putOssObject({
    fetchImpl,
    bucket,
    region,
    objectKey: apkKey,
    body: apkBuffer,
    contentType: 'application/vnd.android.package-archive',
    cacheControl: 'public, max-age=31536000, immutable',
    contentMd5: md5Base64,
    accessKeyId,
    accessKeySecret,
  })

  // Step 2: Verify anonymous HEAD reachability & size before touching JSON metadata
  const headRes = await fetchImpl(apkUrl, { method: 'HEAD' })
  const headLength = Number.parseInt(headRes.headers.get('content-length') || '0', 10)
  if (!headRes.ok || headLength !== sizeBytes) {
    throw new Error(
      `APK anonymous HEAD verification failed (HTTP ${headRes.status}, content-length=${headLength}, expected=${sizeBytes})`,
    )
  }

  // Step 3 (optional): Upload & verify concise changelog.json before latest.json
  if (hasChangelog && changelogBytes) {
    await putOssObject({
      fetchImpl,
      bucket,
      region,
      objectKey: changelogKey,
      body: changelogBytes,
      contentType: 'application/json; charset=utf-8',
      cacheControl: 'no-cache, max-age=300',
      contentMd5: changelogMd5Base64,
      accessKeyId,
      accessKeySecret,
    })

    const changelogGetRes = await fetchImpl(changelogUrl, {
      method: 'GET',
      headers: { 'Cache-Control': 'no-cache' },
    })
    if (!changelogGetRes.ok) {
      throw new Error(`Changelog anonymous GET verification failed (HTTP ${changelogGetRes.status})`)
    }
    const remoteChangelog = JSON.parse(await changelogGetRes.text())
    if (
      remoteChangelog.schemaVersion !== 1 ||
      !Array.isArray(remoteChangelog.entries) ||
      remoteChangelog.entries.length !== changelogIndex.entries.length
    ) {
      throw new Error('Changelog anonymous GET verification mismatch')
    }
  }

  // Step 4: Atomically update latest.json only after APK (& changelog) are verified live
  await putOssObject({
    fetchImpl,
    bucket,
    region,
    objectKey: manifestKey,
    body: manifestBytes,
    contentType: 'application/json; charset=utf-8',
    cacheControl: 'no-cache, max-age=60',
    contentMd5: manifestMd5Base64,
    accessKeyId,
    accessKeySecret,
  })

  // Step 5: Verify anonymous GET on latest.json
  const getRes = await fetchImpl(manifestUrl, {
    method: 'GET',
    headers: { 'Cache-Control': 'no-cache' },
  })
  if (!getRes.ok) {
    throw new Error(`Manifest anonymous GET verification failed (HTTP ${getRes.status})`)
  }
  const remoteManifest = JSON.parse(await getRes.text())
  if (
    remoteManifest.versionCode !== Number(versionCode) ||
    remoteManifest.apk?.sha256 !== sha256
  ) {
    throw new Error('Manifest anonymous GET verification mismatch')
  }

  return {
    dryRun: false,
    apkKey,
    apkUrl,
    changelogKey: hasChangelog ? changelogKey : null,
    changelogUrl: hasChangelog ? changelogUrl : null,
    changelogIndex: hasChangelog ? changelogIndex : null,
    manifestKey,
    manifestUrl,
    sha256,
    sizeBytes,
    manifest,
  }
}

function parseCliArgs(argv) {
  const args = {
    apk: '',
    notes: '',
    notesFile: '',
    build: false,
    dryRun: false,
    syncChangelog: false,
    envFile: path.join(ROOT_DIR, '.env.oss.local'),
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--build') args.build = true
    else if (token === '--dry-run') args.dryRun = true
    else if (token === '--sync-changelog') args.syncChangelog = true
    else if (token === '--apk' && argv[i + 1]) args.apk = argv[++i]
    else if (token === '--notes' && argv[i + 1]) args.notes = argv[++i]
    else if (token === '--notes-file' && argv[i + 1]) args.notesFile = argv[++i]
    else if (token === '--env-file' && argv[i + 1]) args.envFile = argv[++i]
  }
  return args
}

async function runCli() {
  const args = parseCliArgs(process.argv.slice(2))
  const releasesDir = process.env.KODA_RELEASES_DIR || DEFAULT_RELEASES_DIR
  const changelogOutPath = process.env.KODA_CHANGELOG_OUT || DEFAULT_BUNDLED_CHANGELOG_PATH

  if (args.syncChangelog) {
    const index = syncBundledChangelog({ releasesDir, outPath: changelogOutPath })
    console.log(
      `==> Synced bundled changelog (${index.entries.length} versions) -> ${path.relative(ROOT_DIR, changelogOutPath)}`,
    )
    return
  }

  const fileEnv = fs.existsSync(args.envFile)
    ? parseEnvContent(fs.readFileSync(args.envFile, 'utf8'))
    : {}
  const mergedEnv = { ...fileEnv, ...process.env }

  if (args.build) {
    console.log('==> Building Android Release APK before publishing...')
    execFileSync('bash', [path.join(MOBILE_DIR, 'scripts', 'build-android.sh')], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    })
  }

  const { versionName, versionCode } = readPubspecVersion()
  const releaseNotes = resolveReleaseNotesForVersion({
    versionName,
    notes: args.notes,
    notesFile: args.notesFile,
    releasesDir,
  })
  const apkPath =
    args.apk || path.join(ROOT_DIR, 'build', `koda-v${versionName}-android-arm64.apk`)

  // Never mutate bundled assets during --dry-run
  const changelogIndex = args.dryRun
    ? buildChangelogIndex(releasesDir)
    : syncBundledChangelog({ releasesDir, outPath: changelogOutPath })

  const result = await publishAndroidRelease({
    apkPath,
    versionName,
    versionCode,
    releaseNotes,
    changelogIndex,
    bucket: mergedEnv.OSS_BUCKET || 'shaolongfei',
    region: mergedEnv.OSS_REGION || 'oss-cn-beijing',
    prefix: mergedEnv.OSS_PREFIX || 'koda-releases/android',
    accessKeyId: mergedEnv.OSS_ACCESS_KEY_ID || '',
    accessKeySecret: mergedEnv.OSS_ACCESS_KEY_SECRET || '',
    dryRun: args.dryRun,
  })

  console.log(result.dryRun ? '==> Dry-run summary:' : '==> Published to Aliyun OSS:')
  console.log(`    APK URL:       ${result.apkUrl}`)
  if (result.changelogUrl) {
    console.log(`    Changelog URL: ${result.changelogUrl} (${changelogIndex.entries.length} versions)`)
  }
  console.log(`    Manifest URL:  ${result.manifestUrl}`)
  console.log(`    Version:       v${versionName}+${versionCode}`)
  console.log(`    Size:          ${(result.sizeBytes / (1024 * 1024)).toFixed(2)} MB (${result.sizeBytes} bytes)`)
  console.log(`    SHA-256:       ${result.sha256}`)
  if (result.dryRun) {
    console.log('    Manifest JSON:')
    console.log(JSON.stringify(result.manifest, null, 2))
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli().catch((err) => {
    console.error(`Publish failed: ${err.message}`)
    process.exit(1)
  })
}
