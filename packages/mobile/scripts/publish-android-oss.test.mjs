import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  buildChangelogIndex,
  buildLatestManifest,
  buildOssV1Authorization,
  compareSemverDesc,
  formatMobileReleaseNotes,
  parseEnvContent,
  parseReleaseMarkdown,
  publishAndroidRelease,
  resolveReleaseNotesForVersion,
  syncBundledChangelog,
} from './publish-android-oss.mjs'

test('buildOssV1Authorization signs canonical OSS V1 string with HMAC-SHA1', () => {
  const date = 'Fri, 01 Jan 2027 08:00:00 GMT'
  const contentMd5 = crypto.createHash('md5').update('hello').digest('base64')
  const auth = buildOssV1Authorization({
    method: 'PUT',
    contentMd5,
    contentType: 'application/json; charset=utf-8',
    date,
    canonicalResource: '/shaolongfei/koda-releases/android/latest.json',
    accessKeyId: 'AK_TEST',
    accessKeySecret: 'SK_TEST',
  })

  const expectedSig = crypto
    .createHmac('sha1', 'SK_TEST')
    .update(
      `PUT\n${contentMd5}\napplication/json; charset=utf-8\n${date}\n/shaolongfei/koda-releases/android/latest.json`,
    )
    .digest('base64')

  assert.equal(auth, `OSS AK_TEST:${expectedSig}`)
})

test('parseEnvContent parses KEY=VALUE lines and ignores comments/quotes', () => {
  const parsed = parseEnvContent(`
# comment
OSS_BUCKET=shaolongfei
OSS_REGION="oss-cn-beijing"
OSS_PREFIX='koda-releases/android'
`)
  assert.deepEqual(parsed, {
    OSS_BUCKET: 'shaolongfei',
    OSS_REGION: 'oss-cn-beijing',
    OSS_PREFIX: 'koda-releases/android',
  })
})

test('buildLatestManifest emits required schema fields with lowercase sha256', () => {
  const manifest = buildLatestManifest({
    versionName: '1.4.0',
    versionCode: 140,
    releaseNotes: '修复音源搜索',
    publishedAt: '2027-01-01T08:00:00Z',
    apkUrl: 'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda-v1.4.0-b140-arm64.apk',
    sha256: 'A'.repeat(64),
    sizeBytes: 12345,
  })
  assert.deepEqual(manifest, {
    schemaVersion: 1,
    versionName: '1.4.0',
    versionCode: 140,
    releaseNotes: '修复音源搜索',
    publishedAt: '2027-01-01T08:00:00Z',
    apk: {
      url: 'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/koda-v1.4.0-b140-arm64.apk',
      sha256: 'a'.repeat(64),
      sizeBytes: 12345,
    },
  })
})

test('publishAndroidRelease uploads APK and verifies HEAD before uploading latest.json and verifying GET', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-oss-test-'))
  try {
    const apkPath = path.join(tmpDir, 'koda-v1.4.0-android-arm64.apk')
    const apkBytes = Buffer.from('FAKE_APK_PAYLOAD_1234567890')
    fs.writeFileSync(apkPath, apkBytes)
    const expectedSha256 = crypto.createHash('sha256').update(apkBytes).digest('hex')
    const expectedMd5 = crypto.createHash('md5').update(apkBytes).digest('base64')

    const calls = []
    let uploadedManifestBody = ''

    const fakeFetch = async (url, init = {}) => {
      const method = init.method || 'GET'
      const headers = init.headers || {}
      calls.push({ url, method, headers })

      if (method === 'PUT' && url.endsWith('.apk')) {
        assert.equal(headers['Content-MD5'], expectedMd5)
        assert.equal(headers['Cache-Control'], 'public, max-age=31536000, immutable')
        assert.match(headers.Authorization, /^OSS AK_TEST:/)
        return new Response('', { status: 200 })
      }
      if (method === 'HEAD' && url.endsWith('.apk')) {
        assert.equal(headers.Authorization, undefined)
        return new Response('', {
          status: 200,
          headers: { 'Content-Length': String(apkBytes.length) },
        })
      }
      if (method === 'PUT' && url.endsWith('/latest.json')) {
        assert.equal(headers['Cache-Control'], 'no-cache, max-age=60')
        assert.match(headers.Authorization, /^OSS AK_TEST:/)
        uploadedManifestBody = Buffer.from(init.body).toString('utf8')
        return new Response('', { status: 200 })
      }
      if (method === 'GET' && url.endsWith('/latest.json')) {
        assert.equal(headers.Authorization, undefined)
        return new Response(uploadedManifestBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        })
      }
      throw new Error(`Unexpected request: ${method} ${url}`)
    }

    const result = await publishAndroidRelease(
      {
        apkPath,
        versionName: '1.4.0',
        versionCode: 140,
        releaseNotes: '稳定性更新',
        bucket: 'shaolongfei',
        region: 'oss-cn-beijing',
        prefix: 'koda-releases/android',
        accessKeyId: 'AK_TEST',
        accessKeySecret: 'SK_TEST',
      },
      { fetchImpl: fakeFetch },
    )

    assert.equal(result.sha256, expectedSha256)
    assert.equal(result.sizeBytes, apkBytes.length)
    assert.deepEqual(
      calls.map((c) => `${c.method} ${new URL(c.url).pathname}`),
      [
        'PUT /koda-releases/android/koda-v1.4.0-b140-arm64.apk',
        'HEAD /koda-releases/android/koda-v1.4.0-b140-arm64.apk',
        'PUT /koda-releases/android/latest.json',
        'GET /koda-releases/android/latest.json',
      ],
    )
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('publishAndroidRelease aborts before uploading latest.json when APK HEAD verification fails', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-oss-fail-'))
  try {
    const apkPath = path.join(tmpDir, 'app.apk')
    fs.writeFileSync(apkPath, Buffer.from('APK_BYTES'))
    const methods = []
    const fakeFetch = async (url, init = {}) => {
      const method = init.method || 'GET'
      methods.push(`${method} ${new URL(url).pathname}`)
      if (method === 'PUT' && url.endsWith('.apk')) return new Response('', { status: 200 })
      if (method === 'HEAD' && url.endsWith('.apk')) return new Response('', { status: 403 })
      throw new Error(`Should not have called ${method} ${url}`)
    }

    await assert.rejects(
      () =>
        publishAndroidRelease(
          {
            apkPath,
            versionName: '1.4.0',
            versionCode: 140,
            releaseNotes: 'test',
            bucket: 'shaolongfei',
            region: 'oss-cn-beijing',
            prefix: 'koda-releases/android',
            accessKeyId: 'AK_TEST',
            accessKeySecret: 'SK_TEST',
          },
          { fetchImpl: fakeFetch },
        ),
      /HEAD verification failed/,
    )

    assert.deepEqual(methods, [
      'PUT /koda-releases/android/koda-v1.4.0-b140-arm64.apk',
      'HEAD /koda-releases/android/koda-v1.4.0-b140-arm64.apk',
    ])
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('publishAndroidRelease rejects missing credentials without leaking secret', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-oss-creds-'))
  try {
    const apkPath = path.join(tmpDir, 'app.apk')
    fs.writeFileSync(apkPath, Buffer.from('APK_BYTES'))
    await assert.rejects(
      () =>
        publishAndroidRelease({
          apkPath,
          versionName: '1.4.0',
          versionCode: 140,
          releaseNotes: 'test',
          bucket: 'shaolongfei',
          region: 'oss-cn-beijing',
          prefix: 'koda-releases/android',
          accessKeyId: '',
          accessKeySecret: 'SUPER_SECRET_VALUE',
        }),
      (err) => {
        assert.match(err.message, /OSS_ACCESS_KEY_ID/)
        assert.doesNotMatch(err.message, /SUPER_SECRET_VALUE/)
        return true
      },
    )
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('parseReleaseMarkdown extracts concise frontmatter and excludes detailed body from mobile notes', () => {
  const raw = [
    '---',
    'version: "1.4.0"',
    'date: 2027-01-02',
    'summary: 品牌焕新 Koda：新增双极光主题与自动更新',
    'highlights:',
    '  - "**极光皮肤**：新增极光夜幕与极光晨曦"',
    '  - **自动更新**：支持后台静默下载与 SHA-256 校验',
    '  - 修复 `QQ` 音源搜索异常',
    '---',
    '',
    '## 详细技术归档',
    '',
    '这里是很长的桌面端、Web Server 与 CI 内部实现细节，绝对不能出现在手机端精简文案里。',
  ].join('\r\n')

  const parsed = parseReleaseMarkdown(raw, '1.4.0')
  assert.equal(parsed.version, '1.4.0')
  assert.equal(parsed.date, '2027-01-02')
  assert.equal(parsed.summary, '品牌焕新 Koda：新增双极光主题与自动更新')
  assert.deepEqual(parsed.highlights, [
    '**极光皮肤**：新增极光夜幕与极光晨曦',
    '**自动更新**：支持后台静默下载与 SHA-256 校验',
    '修复 `QQ` 音源搜索异常',
  ])
  assert.match(parsed.body, /详细技术归档/)

  const mobileNotes = formatMobileReleaseNotes(parsed)
  assert.match(mobileNotes, /品牌焕新 Koda/)
  assert.match(mobileNotes, /- \*\*极光皮肤\*\*/)
  assert.doesNotMatch(mobileNotes, /详细技术归档/)
  assert.doesNotMatch(mobileNotes, /CI 内部实现细节/)
})

test('buildChangelogIndex sorts versions by numeric semver descending, skips TEMPLATE.md, and strips body', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-changelog-'))
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'TEMPLATE.md'),
      '---\nversion: X.Y.Z\ndate: YYYY-MM-DD\nsummary: 模板\nhighlights:\n  - 模板项\n---\n正文\n',
    )
    fs.writeFileSync(
      path.join(tmpDir, 'v1.2.0.md'),
      '---\nversion: 1.2.0\ndate: 2026-12-29\nsummary: 换肤升级\nhighlights:\n  - 17 套皮肤\n---\n非常长的正文 A\n',
    )
    fs.writeFileSync(
      path.join(tmpDir, 'v1.10.0.md'),
      '---\nversion: 1.10.0\ndate: 2027-03-01\nsummary: 第十版\nhighlights:\n  - 新特性\n---\n非常长的正文 B\n',
    )
    fs.writeFileSync(
      path.join(tmpDir, 'v1.3.0.md'),
      '---\nversion: 1.3.0\ndate: 2026-12-31\nsummary: 离线下载\nhighlights:\n  - 离线保存\n---\n非常长的正文 C\n',
    )

    assert.ok(compareSemverDesc('1.10.0', '1.3.0') < 0)

    const index = buildChangelogIndex(tmpDir)
    assert.equal(index.schemaVersion, 1)
    assert.deepEqual(
      index.entries.map((e) => e.version),
      ['1.10.0', '1.3.0', '1.2.0'],
    )
    for (const entry of index.entries) {
      assert.equal('body' in entry, false)
    }

    const outPath = path.join(tmpDir, 'assets', 'changelog.json')
    syncBundledChangelog({ releasesDir: tmpDir, outPath })
    const written = JSON.parse(fs.readFileSync(outPath, 'utf8'))
    assert.deepEqual(written, index)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('resolveReleaseNotesForVersion loads releases/v<ver>.md, supports override, and fails when missing', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-resolve-notes-'))
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'v1.3.0.md'),
      '---\nversion: 1.3.0\ndate: 2026-12-31\nsummary: 离线下载系统\nhighlights:\n  - 支持单曲离线\n---\n## 详版正文\n超长正文\n',
    )

    const fromDir = resolveReleaseNotesForVersion({
      versionName: '1.3.0',
      releasesDir: tmpDir,
    })
    assert.match(fromDir, /离线下载系统/)
    assert.match(fromDir, /- 支持单曲离线/)
    assert.doesNotMatch(fromDir, /超长正文/)

    const overridden = resolveReleaseNotesForVersion({
      versionName: '1.9.9',
      notes: '临时紧急热修',
      releasesDir: tmpDir,
    })
    assert.equal(overridden, '临时紧急热修')

    assert.throws(
      () =>
        resolveReleaseNotesForVersion({
          versionName: '1.4.0',
          releasesDir: tmpDir,
        }),
      /v1\.4\.0\.md/,
    )
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('publishAndroidRelease uploads changelog.json and verifies GET before latest.json when provided', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-oss-changelog-'))
  try {
    const apkPath = path.join(tmpDir, 'app.apk')
    const apkBytes = Buffer.from('APK_PAYLOAD_WITH_CHANGELOG')
    fs.writeFileSync(apkPath, apkBytes)

    const calls = []
    let uploadedChangelog = ''
    let uploadedManifest = ''

    const fakeFetch = async (url, init = {}) => {
      const method = init.method || 'GET'
      const headers = init.headers || {}
      calls.push(`${method} ${new URL(url).pathname}`)

      if (method === 'PUT' && url.endsWith('.apk')) return new Response('', { status: 200 })
      if (method === 'HEAD' && url.endsWith('.apk')) {
        return new Response('', {
          status: 200,
          headers: { 'Content-Length': String(apkBytes.length) },
        })
      }
      if (method === 'PUT' && url.endsWith('/changelog.json')) {
        assert.equal(headers['Cache-Control'], 'no-cache, max-age=300')
        uploadedChangelog = Buffer.from(init.body).toString('utf8')
        return new Response('', { status: 200 })
      }
      if (method === 'GET' && url.endsWith('/changelog.json')) {
        assert.equal(headers.Authorization, undefined)
        return new Response(uploadedChangelog, { status: 200 })
      }
      if (method === 'PUT' && url.endsWith('/latest.json')) {
        uploadedManifest = Buffer.from(init.body).toString('utf8')
        return new Response('', { status: 200 })
      }
      if (method === 'GET' && url.endsWith('/latest.json')) {
        return new Response(uploadedManifest, { status: 200 })
      }
      throw new Error(`Unexpected: ${method} ${url}`)
    }

    const changelogIndex = {
      schemaVersion: 1,
      entries: [
        {
          version: '1.4.0',
          date: '2027-01-02',
          summary: '自动更新上线',
          highlights: ['后台静默更新'],
        },
      ],
    }

    const res = await publishAndroidRelease(
      {
        apkPath,
        versionName: '1.4.0',
        versionCode: 140,
        releaseNotes: '自动更新上线\n- 后台静默更新',
        changelogIndex,
        bucket: 'shaolongfei',
        region: 'oss-cn-beijing',
        prefix: 'koda-releases/android',
        accessKeyId: 'AK_TEST',
        accessKeySecret: 'SK_TEST',
      },
      { fetchImpl: fakeFetch },
    )

    assert.equal(
      res.changelogUrl,
      'https://shaolongfei.oss-cn-beijing.aliyuncs.com/koda-releases/android/changelog.json',
    )
    assert.deepEqual(calls, [
      'PUT /koda-releases/android/koda-v1.4.0-b140-arm64.apk',
      'HEAD /koda-releases/android/koda-v1.4.0-b140-arm64.apk',
      'PUT /koda-releases/android/changelog.json',
      'GET /koda-releases/android/changelog.json',
      'PUT /koda-releases/android/latest.json',
      'GET /koda-releases/android/latest.json',
    ])
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('[Review #1] handles UTF-8 BOM & trailing spaces on frontmatter, and refuses leaking body when frontmatter is missing/empty', () => {
  const withBomAndSpaces = [
    '\uFEFF---   ',
    'version: 1.4.0',
    'date: 2027-01-02',
    'summary: BOM 兼容测试',
    'highlights:',
    '  - 正常解析要点',
    '---  ',
    '',
    '## 详细归档',
    '- 这段详细正文不能泄露到手机端',
  ].join('\n')

  const parsedBom = parseReleaseMarkdown(withBomAndSpaces, '1.4.0')
  assert.equal(parsedBom.hasFrontmatter, true)
  assert.equal(parsedBom.summary, 'BOM 兼容测试')
  assert.deepEqual(parsedBom.highlights, ['正常解析要点'])

  // Frontmatter present with empty highlights must NOT scrape detailed body bullets
  const emptyHighlights = [
    '---',
    'version: 1.4.0',
    'date: 2027-01-02',
    'summary: 仅一句话摘要',
    '---',
    '',
    '- 详细正文里的内部条目不应被抓取',
  ].join('\n')
  const parsedEmpty = parseReleaseMarkdown(emptyHighlights, '1.4.0')
  assert.equal(parsedEmpty.hasFrontmatter, true)
  assert.deepEqual(parsedEmpty.highlights, [])

  // Missing frontmatter in releases/v1.4.0.md must fail loudly rather than leaking raw body
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-missing-fm-'))
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'v1.4.0.md'),
      '## 详细技术正文\n\n| 平台 | 文件 |\n| --- | --- |\n| macOS | dmg |\n',
    )
    assert.throws(
      () => resolveReleaseNotesForVersion({ versionName: '1.4.0', releasesDir: tmpDir }),
      /frontmatter/i,
    )
    assert.throws(() => buildChangelogIndex(tmpDir), /frontmatter/i)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('[Review #2] --dry-run does not mutate bundled changelog.json on disk', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koda-dryrun-nomutate-'))
  try {
    const apkPath = path.join(tmpDir, 'app.apk')
    fs.writeFileSync(apkPath, Buffer.from('APK_BYTES'))
    const releasesDir = path.join(tmpDir, 'releases')
    fs.mkdirSync(releasesDir)
    fs.writeFileSync(
      path.join(releasesDir, 'v1.4.0.md'),
      '---\nversion: 1.4.0\ndate: 2027-01-02\nsummary: 干跑测试\nhighlights:\n  - 不改磁盘\n---\n详细正文\n',
    )
    const outPath = path.join(tmpDir, 'assets', 'changelog.json')
    const { execFileSync } = await import('node:child_process')
    execFileSync(
      process.execPath,
      [
        path.resolve('packages/mobile/scripts/publish-android-oss.mjs'),
        '--dry-run',
        '--apk',
        apkPath,
        '--notes',
        'dry run test',
      ],
      {
        env: {
          ...process.env,
          KODA_RELEASES_DIR: releasesDir,
          KODA_CHANGELOG_OUT: outPath,
        },
        stdio: 'pipe',
      },
    )
    assert.equal(fs.existsSync(outPath), false)
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})
