import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  buildLatestManifest,
  buildOssV1Authorization,
  parseEnvContent,
  publishAndroidRelease,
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
