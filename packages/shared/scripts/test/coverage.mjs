#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { nodeTests, rootDir, tsxBin, tsxTests } from './run-all.mjs'

const NODE_EXCLUDE_PATTERNS = [
  /\/node_modules\//,
  /\/dist\//,
  /\/build\//,
  /^packages\/web-server\/server\//,
  /^packages\/shared\/scripts\/test\//,
  /^packages\/shared\/app\/modules\/catalog\/providerBundle\.js$/,
  /^packages\/shared\/theme\/skins-meta\.js$/,
  /\/__tests__\//,
  /\.test\.[cm]?[jt]s$/,
]

const MOBILE_EXCLUDE_PATTERNS = [
  /\.g\.dart$/,
  /\.freezed\.dart$/,
  /_test\.dart$/,
]

export const normalizeSourcePath = (rawPath, { prefix = '', baseDir = rootDir } = {}) => {
  const cleaned = rawPath.trim().replaceAll('\\', '/')
  if (path.isAbsolute(cleaned)) {
    return path.relative(baseDir, cleaned).replaceAll('\\', '/')
  }
  if (prefix && !cleaned.startsWith(prefix)) {
    return `${prefix}${cleaned}`.replaceAll('//', '/')
  }
  return cleaned
}

export const shouldIncludeFile = (relPath, suite = 'node') => {
  if (suite === 'mobile') {
    if (!relPath.startsWith('packages/mobile/lib/')) return false
    return !MOBILE_EXCLUDE_PATTERNS.some((re) => re.test(relPath))
  }
  if (!relPath.startsWith('packages/')) return false
  return !NODE_EXCLUDE_PATTERNS.some((re) => re.test(relPath))
}

/**
 * Parse LCOV text into a Map<relPath, { lines: Map<number, number>, functions: Map<string, number>, branches: Map<string, number> }>
 */
export const parseLcov = (text, { suite = 'node', prefix = '', baseDir = rootDir } = {}) => {
  const files = new Map()
  let current = null

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (line.startsWith('SF:')) {
      const rel = normalizeSourcePath(line.slice(3), { prefix, baseDir })
      if (shouldIncludeFile(rel, suite)) {
        current = files.get(rel) ?? {
          lines: new Map(),
          functions: new Map(),
          branches: new Map(),
        }
        files.set(rel, current)
      } else {
        current = null
      }
      continue
    }
    if (line === 'end_of_record') {
      current = null
      continue
    }
    if (!current) continue

    if (line.startsWith('DA:')) {
      const [lnStr, hitsStr] = line.slice(3).split(',')
      const ln = Number(lnStr)
      const hits = Number(hitsStr)
      if (Number.isFinite(ln) && Number.isFinite(hits)) {
        current.lines.set(ln, Math.max(current.lines.get(ln) ?? 0, hits))
      }
    } else if (line.startsWith('FNDA:')) {
      const comma = line.indexOf(',', 5)
      if (comma > 5) {
        const hits = Number(line.slice(5, comma))
        const name = line.slice(comma + 1)
        if (Number.isFinite(hits)) {
          current.functions.set(name, Math.max(current.functions.get(name) ?? 0, hits))
        }
      }
    } else if (line.startsWith('FN:')) {
      const comma = line.indexOf(',', 3)
      if (comma > 3) {
        const name = line.slice(comma + 1)
        if (!current.functions.has(name)) current.functions.set(name, 0)
      }
    } else if (line.startsWith('BRDA:')) {
      const parts = line.slice(5).split(',')
      if (parts.length >= 4) {
        const key = `${parts[0]},${parts[1]},${parts[2]}`
        const taken = parts[3] === '-' ? 0 : Number(parts[3])
        if (Number.isFinite(taken)) {
          current.branches.set(key, Math.max(current.branches.get(key) ?? 0, taken))
        }
      }
    }
  }

  return files
}

export const mergeCoverageMaps = (...maps) => {
  const merged = new Map()
  for (const map of maps) {
    for (const [file, rec] of map.entries()) {
      let target = merged.get(file)
      if (!target) {
        target = { lines: new Map(), functions: new Map(), branches: new Map() }
        merged.set(file, target)
      }
      for (const [ln, hits] of rec.lines.entries()) {
        target.lines.set(ln, Math.max(target.lines.get(ln) ?? 0, hits))
      }
      for (const [fn, hits] of rec.functions.entries()) {
        target.functions.set(fn, Math.max(target.functions.get(fn) ?? 0, hits))
      }
      for (const [br, hits] of rec.branches.entries()) {
        target.branches.set(br, Math.max(target.branches.get(br) ?? 0, hits))
      }
    }
  }
  return merged
}

export const serializeLcov = (coverageMap) => {
  const chunks = []
  for (const file of [...coverageMap.keys()].sort()) {
    const rec = coverageMap.get(file)
    chunks.push('TN:')
    chunks.push(`SF:${file}`)
    let fnFound = 0
    let fnHit = 0
    for (const [name, hits] of rec.functions.entries()) {
      fnFound++
      if (hits > 0) fnHit++
      chunks.push(`FNDA:${hits},${name}`)
    }
    chunks.push(`FNF:${fnFound}`)
    chunks.push(`FNH:${fnHit}`)

    let brFound = 0
    let brHit = 0
    for (const [key, hits] of rec.branches.entries()) {
      brFound++
      if (hits > 0) brHit++
      chunks.push(`BRDA:${key},${hits}`)
    }
    chunks.push(`BRF:${brFound}`)
    chunks.push(`BRH:${brHit}`)

    let lf = 0
    let lh = 0
    for (const [ln, hits] of [...rec.lines.entries()].sort((a, b) => a[0] - b[0])) {
      lf++
      if (hits > 0) lh++
      chunks.push(`DA:${ln},${hits}`)
    }
    chunks.push(`LF:${lf}`)
    chunks.push(`LH:${lh}`)
    chunks.push('end_of_record')
  }
  return `${chunks.join('\n')}\n`
}

const calcMetric = (hit, found) => ({
  hit,
  found,
  pct: found > 0 ? Number(((hit / found) * 100).toFixed(2)) : 0,
})

const packageBucketFor = (relPath) => {
  const parts = relPath.split('/')
  if (parts[0] === 'packages' && parts[1] === 'shared' && parts[2]) {
    return `packages/shared/${parts[2]}`
  }
  if (parts[0] === 'packages' && parts[1]) {
    return `packages/${parts[1]}`
  }
  return parts[0] || 'other'
}

export const summarizeCoverage = (coverageMap) => {
  let lf = 0
  let lh = 0
  let fnf = 0
  let fnh = 0
  let brf = 0
  let brh = 0
  const packages = new Map()

  for (const [file, rec] of coverageMap.entries()) {
    const bucket = packageBucketFor(file)
    let pkg = packages.get(bucket)
    if (!pkg) {
      pkg = { files: 0, lf: 0, lh: 0 }
      packages.set(bucket, pkg)
    }
    pkg.files++
    for (const hits of rec.lines.values()) {
      lf++
      pkg.lf++
      if (hits > 0) {
        lh++
        pkg.lh++
      }
    }
    for (const hits of rec.functions.values()) {
      fnf++
      if (hits > 0) fnh++
    }
    for (const hits of rec.branches.values()) {
      brf++
      if (hits > 0) brh++
    }
  }

  const byPackage = Object.fromEntries(
    [...packages.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, p]) => [name, { files: p.files, lines: calcMetric(p.lh, p.lf) }])
  )

  return {
    files: coverageMap.size,
    lines: calcMetric(lh, lf),
    functions: calcMetric(fnh, fnf),
    branches: calcMetric(brh, brf),
    packages: byPackage,
  }
}

export const badgeColorForPct = (pct) => {
  if (pct >= 80) return 'brightgreen'
  if (pct >= 70) return 'green'
  if (pct >= 60) return 'yellowgreen'
  if (pct >= 50) return 'yellow'
  if (pct >= 40) return 'orange'
  return 'red'
}

export const makeShieldsBadge = (label, pct) => ({
  schemaVersion: 1,
  label,
  message: `${pct.toFixed(1)}%`,
  color: badgeColorForPct(pct),
})

export const formatMarkdownSummary = ({ total, node, mobile }) => {
  const row = (name, s) =>
    `| ${name} | ${s.files} | ${s.lines.hit} / ${s.lines.found} | **${s.lines.pct.toFixed(2)}%** |`
  const lines = [
    '## Unit Test Coverage Summary',
    '',
    '| Suite | Source Files | Lines Covered | Line Coverage |',
    '| :--- | ---: | ---: | ---: |',
  ]
  if (node) lines.push(row('Node / TypeScript (Backend · Shared · Web/Desktop)', node))
  if (mobile) lines.push(row('Flutter / Dart (Android Mobile)', mobile))
  lines.push(row('**Combined Total**', total))
  lines.push('')
  lines.push('<details>')
  lines.push('<summary>Per-package line coverage</summary>')
  lines.push('')
  lines.push('| Package | Files | Lines Covered | Line Coverage |')
  lines.push('| :--- | ---: | ---: | ---: |')
  for (const [pkg, info] of Object.entries(total.packages)) {
    lines.push(`| \`${pkg}\` | ${info.files} | ${info.lines.hit} / ${info.lines.found} | ${info.lines.pct.toFixed(2)}% |`)
  }
  lines.push('')
  lines.push('</details>')
  lines.push('')
  return lines.join('\n')
}

const runSuiteWithCoverage = (cmd, files, outLcov, label) => {
  console.log(`\n==> Running ${label} with V8 coverage (${files.length} files)`)
  const result = spawnSync(
    cmd,
    [
      '--test',
      '--experimental-test-coverage',
      '--test-reporter=dot',
      '--test-reporter-destination=stdout',
      '--test-reporter=lcov',
      `--test-reporter-destination=${outLcov}`,
      ...files,
    ],
    { cwd: rootDir, stdio: 'inherit' }
  )
  console.log('')
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

const writeJson = (filePath, data) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

const parseArgs = (argv) => {
  const opts = {
    mode: 'node',
    nodeLcov: path.join(rootDir, 'coverage/node.lcov'),
    mobileLcov: path.join(rootDir, 'packages/mobile/coverage/lcov.info'),
    outDir: path.join(rootDir, 'coverage'),
    includeMobile: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--merge') opts.mode = 'merge'
    else if (arg === '--all') opts.mode = 'all'
    else if (arg === '--node') opts.mode = 'node'
    else if (arg === '--node-lcov' && argv[i + 1]) opts.nodeLcov = path.resolve(argv[++i])
    else if (arg === '--mobile-lcov' && argv[i + 1]) opts.mobileLcov = path.resolve(argv[++i])
    else if (arg === '--out-dir' && argv[i + 1]) opts.outDir = path.resolve(argv[++i])
  }
  return opts
}

const collectNodeCoverage = (outDir) => {
  fs.mkdirSync(outDir, { recursive: true })
  const rawTsx = path.join(outDir, '.raw-tsx.lcov')
  const rawNode = path.join(outDir, '.raw-node.lcov')
  runSuiteWithCoverage(tsxBin, tsxTests, rawTsx, 'tsx unit/integration suite')
  runSuiteWithCoverage(process.execPath, nodeTests, rawNode, 'node unit/integration suite')

  const mapTsx = fs.existsSync(rawTsx) ? parseLcov(fs.readFileSync(rawTsx, 'utf8'), { suite: 'node' }) : new Map()
  const mapNode = fs.existsSync(rawNode) ? parseLcov(fs.readFileSync(rawNode, 'utf8'), { suite: 'node' }) : new Map()
  const merged = mergeCoverageMaps(mapTsx, mapNode)

  const nodeLcovPath = path.join(outDir, 'node.lcov')
  fs.writeFileSync(nodeLcovPath, serializeLcov(merged), 'utf8')
  fs.rmSync(rawTsx, { force: true })
  fs.rmSync(rawNode, { force: true })
  return merged
}

const collectMobileCoverage = () => {
  console.log('\n==> Running Flutter unit test suite with coverage')
  const result = spawnSync('flutter', ['test', '--coverage'], {
    cwd: path.join(rootDir, 'packages/mobile'),
    stdio: 'inherit',
  })
  if (result.status !== 0) {
    process.exit(result.status ?? 1)
  }
}

const emitReports = ({ nodeMap, mobileMap, outDir }) => {
  fs.mkdirSync(outDir, { recursive: true })
  const badgeDir = path.join(outDir, 'badges')
  fs.mkdirSync(badgeDir, { recursive: true })

  const nodeSummary = nodeMap ? summarizeCoverage(nodeMap) : null
  const mobileSummary = mobileMap ? summarizeCoverage(mobileMap) : null
  const totalMap = mergeCoverageMaps(...[nodeMap, mobileMap].filter(Boolean))
  const totalSummary = summarizeCoverage(totalMap)

  fs.writeFileSync(path.join(outDir, 'lcov.info'), serializeLcov(totalMap), 'utf8')

  const report = {
    updatedAt: new Date().toISOString(),
    commit: process.env.GITHUB_SHA || null,
    total: totalSummary,
    ...(nodeSummary ? { node: nodeSummary } : {}),
    ...(mobileSummary ? { mobile: mobileSummary } : {}),
  }
  writeJson(path.join(outDir, 'coverage-summary.json'), report)
  writeJson(path.join(badgeDir, 'coverage-total.json'), makeShieldsBadge('coverage', totalSummary.lines.pct))
  if (nodeSummary) {
    writeJson(path.join(outDir, 'node-summary.json'), nodeSummary)
    writeJson(path.join(badgeDir, 'coverage-node.json'), makeShieldsBadge('Node/TS coverage', nodeSummary.lines.pct))
  }
  if (mobileSummary) {
    writeJson(path.join(outDir, 'mobile-summary.json'), mobileSummary)
    writeJson(path.join(badgeDir, 'coverage-mobile.json'), makeShieldsBadge('Flutter coverage', mobileSummary.lines.pct))
  }

  const md = formatMarkdownSummary({ total: totalSummary, node: nodeSummary, mobile: mobileSummary })
  fs.writeFileSync(path.join(outDir, 'summary.md'), md, 'utf8')

  console.log('\n' + md)
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.mode === 'node') {
    const nodeMap = collectNodeCoverage(opts.outDir)
    const mobileMap = fs.existsSync(opts.mobileLcov)
      ? parseLcov(fs.readFileSync(opts.mobileLcov, 'utf8'), { suite: 'mobile', prefix: 'packages/mobile/' })
      : null
    emitReports({ nodeMap, mobileMap, outDir: opts.outDir })
  } else if (opts.mode === 'all') {
    const nodeMap = collectNodeCoverage(opts.outDir)
    collectMobileCoverage()
    const mobileMap = fs.existsSync(opts.mobileLcov)
      ? parseLcov(fs.readFileSync(opts.mobileLcov, 'utf8'), { suite: 'mobile', prefix: 'packages/mobile/' })
      : null
    emitReports({ nodeMap, mobileMap, outDir: opts.outDir })
  } else {
    const nodeMap = fs.existsSync(opts.nodeLcov)
      ? parseLcov(fs.readFileSync(opts.nodeLcov, 'utf8'), { suite: 'node' })
      : null
    const mobileMap = fs.existsSync(opts.mobileLcov)
      ? parseLcov(fs.readFileSync(opts.mobileLcov, 'utf8'), { suite: 'mobile', prefix: 'packages/mobile/' })
      : null
    if (!nodeMap && !mobileMap) {
      console.error('No LCOV files found to merge.')
      process.exit(1)
    }
    emitReports({ nodeMap, mobileMap, outDir: opts.outDir })
  }
}
