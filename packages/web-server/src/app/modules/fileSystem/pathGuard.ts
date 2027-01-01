import fs from 'node:fs/promises'
import path from 'node:path'

import { normalizePath } from '@koda/nodejs'

export const checkAllowPath = (filePath: string, allowedDirs: readonly string[]) => {
  if (!filePath.length || filePath.length > 1024) return false
  filePath = normalizePath(filePath)
  if (!filePath.endsWith(path.sep)) filePath += path.sep
  return allowedDirs.some((rawDir) => {
    if (!rawDir) return false
    let dir = normalizePath(rawDir)
    if (!dir.endsWith(path.sep)) dir += path.sep
    return filePath.startsWith(dir)
  })
}

const resolveNearestRealPath = async (targetPath: string): Promise<string> => {
  let current = path.resolve(normalizePath(targetPath))
  const suffixParts: string[] = []
  while (true) {
    try {
      const real = await fs.realpath(current)
      return suffixParts.length ? path.join(real, ...suffixParts.reverse()) : real
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
      const parent = path.dirname(current)
      if (parent === current) return current
      suffixParts.push(path.basename(current))
      current = parent
    }
  }
}

export const checkAllowPathReal = async (filePath: string, allowedDirs: readonly string[]): Promise<boolean> => {
  if (!checkAllowPath(filePath, allowedDirs)) return false
  let resolvedTarget: string
  try {
    resolvedTarget = await resolveNearestRealPath(filePath)
  } catch {
    return false
  }
  if (!resolvedTarget.endsWith(path.sep)) resolvedTarget += path.sep
  for (const rawDir of allowedDirs) {
    if (!rawDir) continue
    try {
      let resolvedDir = await fs.realpath(normalizePath(rawDir))
      if (!resolvedDir.endsWith(path.sep)) resolvedDir += path.sep
      if (resolvedTarget.startsWith(resolvedDir)) return true
    } catch {
      // Ignore inaccessible or non-existent allowDir entries
    }
  }
  return false
}
