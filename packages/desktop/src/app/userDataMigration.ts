import { cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'

export const LEGACY_DESKTOP_USER_DATA_DIR_NAME = 'any-listen'
export const DESKTOP_DATA_SUBDIR_NAME = 'AnyListenDatas'

export interface DesktopUserDataMigrationOptions {
  appDataDir: string
  currentUserDataDir: string
  legacyDirName?: string
  dataDirName?: string
  isPortable?: boolean
  renameFn?: (from: string, to: string) => void
}

export type DesktopUserDataMigrationResult =
  | { migrated: true; method: 'rename' | 'copy'; from: string; to: string }
  | { migrated: false; reason: 'portable_mode' | 'same_dir' | 'no_legacy_data' | 'target_exists' }

const hasNonEmptyDir = (dirPath: string): boolean => {
  if (!existsSync(dirPath)) return false
  try {
    return readdirSync(dirPath).length > 0
  } catch {
    return false
  }
}

/**
 * One-time automatic migration when Electron productName changes from `any-listen` to `Koda`.
 * Moves (or recursively copies on EXDEV) `<appData>/any-listen/AnyListenDatas` into `<userData>/AnyListenDatas`
 * only if target does not yet contain data. Never overwrites existing Koda data.
 */
export const migrateLegacyDesktopUserData = (
  opts: DesktopUserDataMigrationOptions
): DesktopUserDataMigrationResult => {
  if (opts.isPortable) return { migrated: false, reason: 'portable_mode' }

  const legacyDirName = opts.legacyDirName ?? LEGACY_DESKTOP_USER_DATA_DIR_NAME
  const dataDirName = opts.dataDirName ?? DESKTOP_DATA_SUBDIR_NAME
  const legacyUserDataDir = path.resolve(opts.appDataDir, legacyDirName)
  const currentUserDataDir = path.resolve(opts.currentUserDataDir)

  if (legacyUserDataDir === currentUserDataDir) {
    return { migrated: false, reason: 'same_dir' }
  }

  const legacyDataDir = path.join(legacyUserDataDir, dataDirName)
  const targetDataDir = path.join(currentUserDataDir, dataDirName)

  if (!hasNonEmptyDir(legacyDataDir)) {
    return { migrated: false, reason: 'no_legacy_data' }
  }
  if (hasNonEmptyDir(targetDataDir)) {
    return { migrated: false, reason: 'target_exists' }
  }

  mkdirSync(currentUserDataDir, { recursive: true })
  if (existsSync(targetDataDir)) {
    // Target directory exists but is empty (e.g. pre-created before migration); remove so rename can succeed.
    rmSync(targetDataDir, { recursive: true, force: true })
  }

  const doRename = opts.renameFn ?? renameSync
  try {
    doRename(legacyDataDir, targetDataDir)
    return { migrated: true, method: 'rename', from: legacyDataDir, to: targetDataDir }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code
    if (code !== 'EXDEV') throw err
    cpSync(legacyDataDir, targetDataDir, { recursive: true })
    return { migrated: true, method: 'copy', from: legacyDataDir, to: targetDataDir }
  }
}
