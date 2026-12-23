const fsPromises = require('fs').promises
const path = require('path')
const { Arch } = require('electron-builder')
const { beforePack, backupBindingGyp, restoreBindingGyp } = require('./deps.cjs')

// const better_sqlite3_fileNameMap = {
//   [Arch.x64]: 'linux-x64',
//   [Arch.arm64]: 'linux-arm64',
//   [Arch.armv7l]: 'linux-arm',
// }

const libFileNameMap = {
  win32: {
    [Arch.x64]: 'win32-x64',
    [Arch.ia32]: 'win32-ia32',
    [Arch.arm64]: 'win32-arm64',
  },
  linux: {
    [Arch.x64]: 'linux-x64',
    [Arch.arm64]: 'linux-arm64',
    [Arch.armv7l]: 'linux-arm',
  },
  darwin: {
    [Arch.x64]: 'darwin-x64',
    [Arch.arm64]: 'darwin-arm64',
  },
}

const replaceSqliteLib = async (platform, arch) => {
  console.log('replace sqlite lib...')
  const targetKey = libFileNameMap[platform]?.[arch]
  const prebuildPath = path.join(__dirname, `../node_modules/better-sqlite3/prebuilds/${targetKey}.node`)
  const legacyPath = path.join(__dirname, `./lib/better_sqlite3_${targetKey}.node`)
  let filePath = legacyPath
  try {
    await fsPromises.access(prebuildPath)
    filePath = prebuildPath
  } catch {}
  console.log(filePath)
  const targetPath = path.join(__dirname, '../node_modules/better-sqlite3/build/Release/better_sqlite3.node')
  const backupPath = `${targetPath}.host-bak`
  await fsPromises.mkdir(path.dirname(targetPath), { recursive: true }).catch((_) => _)
  try {
    await fsPromises.access(backupPath)
  } catch {
    await fsPromises.copyFile(targetPath, backupPath).catch(() => {})
  }
  await fsPromises.copyFile(filePath, targetPath)
}

module.exports = async (context) => {
  await beforePack()
  const { electronPlatformName, arch } = context
  const isCrossBuild = electronPlatformName !== process.platform
  if ((!isCrossBuild && electronPlatformName !== 'linux' && !process.env.BUILD_WIN_LEGACY) || process.env.FORCE) return
  switch (arch) {
    case Arch.x64:
    case Arch.ia32:
    case Arch.arm64:
    case Arch.armv7l:
      await backupBindingGyp()
      await replaceSqliteLib(electronPlatformName, arch)
      break

    default:
      await restoreBindingGyp()
      break
  }
}
