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
  const manifestKey = `${cleanPrefix}/latest.json`
  const baseUrl = `https://${bucket}.${region}.aliyuncs.com`
  const apkUrl = `${baseUrl}/${apkKey}`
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

  if (dryRun) {
    return {
      dryRun: true,
      apkKey,
      apkUrl,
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

  // Step 2: Verify anonymous HEAD reachability & size before touching latest.json
  const headRes = await fetchImpl(apkUrl, { method: 'HEAD' })
  const headLength = Number.parseInt(headRes.headers.get('content-length') || '0', 10)
  if (!headRes.ok || headLength !== sizeBytes) {
    throw new Error(
      `APK anonymous HEAD verification failed (HTTP ${headRes.status}, content-length=${headLength}, expected=${sizeBytes})`,
    )
  }

  // Step 3: Atomically update latest.json only after APK is verified live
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

  // Step 4: Verify anonymous GET on latest.json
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
    build: false,
    dryRun: false,
    envFile: path.join(ROOT_DIR, '.env.oss.local'),
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--build') args.build = true
    else if (token === '--dry-run') args.dryRun = true
    else if (token === '--apk' && argv[i + 1]) args.apk = argv[++i]
    else if (token === '--notes' && argv[i + 1]) args.notes = argv[++i]
    else if (token === '--env-file' && argv[i + 1]) args.envFile = argv[++i]
  }
  return args
}

async function runCli() {
  const args = parseCliArgs(process.argv.slice(2))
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
  const apkPath =
    args.apk || path.join(ROOT_DIR, 'build', `koda-v${versionName}-android-arm64.apk`)

  const result = await publishAndroidRelease({
    apkPath,
    versionName,
    versionCode,
    releaseNotes: args.notes || `Koda Android v${versionName} 更新`,
    bucket: mergedEnv.OSS_BUCKET || 'shaolongfei',
    region: mergedEnv.OSS_REGION || 'oss-cn-beijing',
    prefix: mergedEnv.OSS_PREFIX || 'koda-releases/android',
    accessKeyId: mergedEnv.OSS_ACCESS_KEY_ID || '',
    accessKeySecret: mergedEnv.OSS_ACCESS_KEY_SECRET || '',
    dryRun: args.dryRun,
  })

  console.log(result.dryRun ? '==> Dry-run summary:' : '==> Published to Aliyun OSS:')
  console.log(`    APK URL:      ${result.apkUrl}`)
  console.log(`    Manifest URL: ${result.manifestUrl}`)
  console.log(`    Version:      v${versionName}+${versionCode}`)
  console.log(`    Size:         ${(result.sizeBytes / (1024 * 1024)).toFixed(2)} MB (${result.sizeBytes} bytes)`)
  console.log(`    SHA-256:      ${result.sha256}`)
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
