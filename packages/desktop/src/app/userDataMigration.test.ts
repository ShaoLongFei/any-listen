import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { migrateLegacyDesktopUserData } from './userDataMigration'

const makeTmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'koda-userdata-mig-'))

test('returns no_legacy_data on fresh install', () => {
  const root = makeTmpDir()
  try {
    const res = migrateLegacyDesktopUserData({
      appDataDir: root,
      currentUserDataDir: path.join(root, 'Koda'),
    })
    assert.deepEqual(res, { migrated: false, reason: 'no_legacy_data' })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('migrates legacy any-listen/AnyListenDatas into Koda/AnyListenDatas on first launch', () => {
  const root = makeTmpDir()
  try {
    const legacyData = path.join(root, 'any-listen', 'AnyListenDatas')
    fs.mkdirSync(path.join(legacyData, 'cache'), { recursive: true })
    fs.writeFileSync(path.join(legacyData, 'anylisten.data.db'), 'sqlite-bytes')
    fs.writeFileSync(path.join(legacyData, 'setting.json'), '{"theme.id":"midnight_vinyl"}')

    const currentUserDataDir = path.join(root, 'Koda')
    fs.mkdirSync(currentUserDataDir, { recursive: true })

    const res = migrateLegacyDesktopUserData({
      appDataDir: root,
      currentUserDataDir,
    })

    assert.equal(res.migrated, true)
    assert.equal(res.method, 'rename')
    const migratedData = path.join(currentUserDataDir, 'AnyListenDatas')
    assert.equal(fs.readFileSync(path.join(migratedData, 'anylisten.data.db'), 'utf8'), 'sqlite-bytes')
    assert.equal(fs.readFileSync(path.join(migratedData, 'setting.json'), 'utf8'), '{"theme.id":"midnight_vinyl"}')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('does NOT overwrite existing non-empty Koda/AnyListenDatas', () => {
  const root = makeTmpDir()
  try {
    const legacyData = path.join(root, 'any-listen', 'AnyListenDatas')
    fs.mkdirSync(legacyData, { recursive: true })
    fs.writeFileSync(path.join(legacyData, 'setting.json'), '{"old":true}')

    const currentData = path.join(root, 'Koda', 'AnyListenDatas')
    fs.mkdirSync(currentData, { recursive: true })
    fs.writeFileSync(path.join(currentData, 'setting.json'), '{"new":true}')

    const res = migrateLegacyDesktopUserData({
      appDataDir: root,
      currentUserDataDir: path.join(root, 'Koda'),
    })

    assert.deepEqual(res, { migrated: false, reason: 'target_exists' })
    assert.equal(fs.readFileSync(path.join(currentData, 'setting.json'), 'utf8'), '{"new":true}')
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('skips migration in Windows portable mode', () => {
  const root = makeTmpDir()
  try {
    const legacyData = path.join(root, 'any-listen', 'AnyListenDatas')
    fs.mkdirSync(legacyData, { recursive: true })
    fs.writeFileSync(path.join(legacyData, 'setting.json'), '{"old":true}')

    const res = migrateLegacyDesktopUserData({
      appDataDir: root,
      currentUserDataDir: path.join(root, 'portable', 'userData'),
      isPortable: true,
    })

    assert.deepEqual(res, { migrated: false, reason: 'portable_mode' })
    assert.equal(fs.existsSync(path.join(legacyData, 'setting.json')), true)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('skips migration when currentUserDataDir matches legacy directory', () => {
  const root = makeTmpDir()
  try {
    const legacyDir = path.join(root, 'any-listen')
    fs.mkdirSync(path.join(legacyDir, 'AnyListenDatas'), { recursive: true })

    const res = migrateLegacyDesktopUserData({
      appDataDir: root,
      currentUserDataDir: legacyDir,
    })
    assert.deepEqual(res, { migrated: false, reason: 'same_dir' })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('falls back to recursive copy when rename throws EXDEV', () => {
  const root = makeTmpDir()
  try {
    const legacyData = path.join(root, 'any-listen', 'AnyListenDatas')
    fs.mkdirSync(legacyData, { recursive: true })
    fs.writeFileSync(path.join(legacyData, 'anylisten.data.db'), 'cross-device-db')

    const currentUserDataDir = path.join(root, 'Koda')
    const res = migrateLegacyDesktopUserData({
      appDataDir: root,
      currentUserDataDir,
      renameFn: () => {
        const err = new Error('EXDEV: cross-device link not permitted') as NodeJS.ErrnoException
        err.code = 'EXDEV'
        throw err
      },
    })

    assert.equal(res.migrated, true)
    assert.equal(res.method, 'copy')
    assert.equal(
      fs.readFileSync(path.join(currentUserDataDir, 'AnyListenDatas', 'anylisten.data.db'), 'utf8'),
      'cross-device-db'
    )
    // Legacy source preserved untouched on copy fallback
    assert.equal(fs.existsSync(path.join(legacyData, 'anylisten.data.db')), true)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
