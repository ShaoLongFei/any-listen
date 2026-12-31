import fs from 'node:fs/promises'
import path from 'node:path'

import { PIC_FILE_TYPES } from '@koda/common/constants'
import { buildVirtualPublicPath } from '@koda/common/tools'
import { extname, fileSha256, joinPath, normalizePath } from '@koda/nodejs'

import { filterFileName } from '@/app/shared/utils'
import { PUBLIC_RESOURCE_PATH } from '@/shared/constants'

// const devHost = 'http://localhost:9500'

export const checkAllowPath = (filePath: string, allowedDirs = global.anylisten.config.allowPublicDir) => {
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
export const checkAllowPathError = (filePath: string) => {
  if (checkAllowPath(filePath)) return
  throw new Error(`Not allow path: ${filePath}`)
}

export const createExtensionIconPublicPath = async (extDir: string, filePath: string) => {
  if (!checkAllowPath(filePath, [extDir])) {
    throw new Error(`Not allow path: ${filePath}`)
  }
  const extName = extname(filePath).substring(1)
  if (!PIC_FILE_TYPES.includes(extName.toLowerCase() as (typeof PIC_FILE_TYPES)[number])) {
    throw new Error(`Not allow file type: ${extName}`)
  }
  const fileName = `${await fileSha256(filePath)}.${extName}`
  global.anylisten.publicStaticPaths.set(fileName, filePath)
  // if (import.meta.env.DEV) return `${devHost}${PUBLIC_RESOURCE_PATH}/${fileName}`
  return buildVirtualPublicPath(PUBLIC_RESOURCE_PATH, fileName)
}
export const removeExtensionIconPublicPath = async (filePath: string) => {
  const extName = extname(filePath).substring(1)
  const fileName = `${await fileSha256(filePath)}.${extName}`
  global.anylisten.publicStaticPaths.delete(fileName)
}

const readRootDir = async () => {
  return global.anylisten.config.allowPublicDir.map((p) => ({
    name: p.length == 1 ? p : p.substring(0, p.length - 1),
    isFile: false,
  }))
}
const readDir = async (filePath: string, isDirOnly = false, fileFilter: string[] = []): Promise<Koda.FileSystem.File[]> => {
  checkAllowPathError(filePath)
  return fs.readdir(filePath, { withFileTypes: true }).then((files) => {
    let result = files.map((file) => {
      return {
        name: file.name,
        isFile: file.isFile(),
      }
    })
    if (isDirOnly) result = result.filter((file) => !file.isFile)
    else if (fileFilter.length) {
      fileFilter = fileFilter.filter((n) => n.trim())
      result = result.filter((file) => !file.isFile || fileFilter.includes(extname(file.name).substring(1)))
    }
    return result
  })
}

const rename = async (filePath: string, newPath: string) => {
  checkAllowPathError(filePath)
  checkAllowPathError(newPath)
  await fs.rename(filePath, newPath)
}

const createDir = async (filePath: string, name: string) => {
  name = filterFileName(name)
  if (!name) throw new Error('Invalid folder name')
  const newPath = joinPath(filePath, name)
  checkAllowPathError(newPath)
  await fs.mkdir(newPath)
  return newPath
}

export const fileSystemAction = async <T extends keyof Koda.FileSystem.Actions>(
  action: Koda.FileSystem.Actions[T][0]
): Promise<Koda.FileSystem.Actions[T][1]> => {
  switch (action.action) {
    case 'read_root_dir':
      return readRootDir()
    case 'read_dir':
      return readDir(action.data.path, action.data.isDirOnly, action.data.fileFilter)
    case 'rename':
      await rename(action.data.path, action.data.newPath)
      break
    case 'create_dir':
      checkAllowPathError(action.data.path)
      return createDir(action.data.path, action.data.name)
    // default:
    //   break
  }
}
