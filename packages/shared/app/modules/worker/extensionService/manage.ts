import fs from 'node:fs'
import path from 'node:path'

import { arrUnshift } from '@any-listen/common/utils'
import { checkAndCreateDir, removePath } from '@any-listen/nodejs'

import catalog from '../../../../scripts/sourceCatalog/manifest.json'
import { seedBundled, verifiedSources } from './bundled'
import { isBundledLoader, deriveLoader, forkVersion, loaderId, recognizeBundledLoader } from './bundledLoader'
import { executeCommand } from './vm/hostContext/preloadFuncs'
import { createStore } from './extensionApis/storage'
import { getConfig, saveConfig } from './shared/configStore'
import { extensionEvent } from './event'
import {
  buildExtensionI18nMessage as buildExtensionI18nMessageByInternal,
  getExtensionList as getExtensionListByInternal,
} from './internalExtension'
import {
  backupExtension,
  buildExtensionI18nMessage,
  downloadExtension,
  getCompareVersionMessage,
  getOfficialStatus,
  loadExtension,
  mvExtension,
  parseExtension,
  removeExtensions,
  restoreExtension,
  saveExtensionsSetting,
  stopRunExtension,
  unpackExtension,
  updateTrustInfo,
  updateResourceList,
} from './shared'
import { extensionState } from './state'
import { extensionReady, markExtensionReady, resetExtensionReady } from './readiness'
export { extensionReady } from './readiness'

const findExtension = (id: string) => {
  const extension = extensionState.extensions.find((item) => item.id === id)
  if (!extension) throw new Error(`extension not found: ${id}`)
  return extension
}
/**
 * 加载已安装扩展
 */
const packagedRoots = () => [path.join(__dirname, 'bundled-extensions'), path.join(__dirname, '../public/bundled-extensions'), path.join(__dirname, '../view-main/bundled-extensions')]
export const loadLocalExtensions = () => loadLocalExtensionsFromAssets(packagedRoots())

export const loadLocalExtensionsFromAssets = async (roots: string[], scriptsRoot?: string) => {
  extensionEvent.loadListStart()
  try {
    await checkAndCreateDir(extensionState.extensionDir)
    const [settings, extensions] = await Promise.all([
      fs.promises
        .readFile(extensionState.configFilePath)
        .then((str) => JSON.parse(str.toString('utf-8')) as AnyListen.Extension.Setting[])
        .catch((e: NodeJS.ErrnoException) => {
          if (e.code != 'ENOENT') console.warn('load extension setting failed: ', e)
          return []
        }),
      fs.promises.readdir(extensionState.extensionDir).then(async (fileNames) => {
        const tasks: Array<Promise<AnyListen.Extension.Extension | null>> = []
        for (const name of fileNames) {
          if (name.startsWith('.')) continue
          tasks.push(parseExtension(path.join(extensionState.extensionDir, name)))
        }
        return Promise.all(tasks).then((exts) => exts.filter(Boolean) as AnyListen.Extension.Extension[])
      }),
    ])
    // Seed only fresh profiles. Existing settings (including an empty list after
    // uninstall) are authoritative and must never be repaired by re-enabling an extension.
    const marker = path.join(extensionState.extensionDir, '.bundled-v1')
    const exists = async (file: string) => fs.promises.access(file).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error
      return false
    })
    if (!(await exists(marker)) && !(await exists(extensionState.configFilePath))) {
      const root = roots.find(p => fs.existsSync(p))
      if (root) {
        await checkAndCreateDir(extensionState.tempDir)
        // Repair only the profile-owned bundled fork after a process restart; user-installed same-ID archives stay untouched.
        for (let i = 0; i < extensions.length; i++) {
          const existing = extensions[i]
          if (existing.id !== loaderId) continue
          const receipt = path.join(existing.directory, '.bundled-loader-origin')
          if (!(await exists(receipt))) continue
          await deriveLoader(existing.directory, root)
          extensions[i] = (await parseExtension(existing.directory)) ?? existing
        }
        await seedBundled(root, new Set(extensions.map(ext => ext.id)), async (pin, bytes) => {
          const temp = await fs.promises.mkdtemp(path.join(extensionState.tempDir, 'bundled-'))
          try {
            const archive = path.join(temp, 'release.alix')
            await fs.promises.writeFile(archive, bytes)
            let ext = await parseExtension(await unpackExtension(archive))
            if (!ext?.publicKey || ext.id !== pin.id || ext.version !== pin.version) throw new Error(`Invalid bundled extension: ${pin.id}`)
            const incompatible = ext.target_engine && getCompareVersionMessage(ext.target_engine)
            if (incompatible) throw new Error(incompatible)
            if (pin.id === loaderId) {
              await deriveLoader(ext.directory, root)
              ext = await parseExtension(ext.directory)
              if (!ext || ext.version !== forkVersion || ext.publicKey) throw new Error('Invalid bundled Loader fork')
            }
            if (pin.id === 'lx-api-source-loader' && !(await exists(ext.dataDirectory))) {
              const sources = await verifiedSources(scriptsRoot ?? path.join(root, '../extensions/lxSource/scripts'), catalog.sources)
              const storage = createStore(ext.dataDirectory)
              for (const { id, text } of sources) await storage.writeFile(`scripts/${id}`, text)
              const infos = sources.map(({ id }) => ({ id, name: id, fileName: `${id}.js`, fileDesc: id, version: catalog.commit,
                author: '', description: '', homepage: '', allowShowUpdateAlert: false }))
              await saveConfig(ext, { ...await getConfig(ext), importedScriptSources: infos, enabledScripts: infos.map(info => info.id) })
            }
            const installed = await parseExtension(await mvExtension(ext))
            if (!installed) throw new Error(`Invalid installed extension: ${pin.id}`)
            installed.official = getOfficialStatus(installed)
            if (pin.id === loaderId) await fs.promises.writeFile(path.join(extensionState.extensionDir, '.bundled-loader-origin'), forkVersion)
            extensions.push(installed)
          } finally {
            await fs.promises.rm(temp, { recursive: true, force: true })
          }
        })
        await fs.promises.writeFile(marker, '1')
      }
    }
    const settingMap = new Map(settings.map((ext) => [ext.id, ext]))
    extensionState.extensions = [...(await getExtensionListByInternal())]
    const tempList: AnyListen.Extension.Extension[] = []
    const removedExtension: AnyListen.Extension.Extension[] = []
    for (const ext of extensions) {
      const setting = settingMap.get(ext.id)
      const extension = setting
        ? ({
            ...ext,
            enabled: setting.enabled,
            installedTimestamp: setting.installedTimestamp,
            updatedTimestamp: setting.updatedTimestamp,
            removed: setting.removed,
            official: setting.official,
          } satisfies AnyListen.Extension.Extension)
        : ext

      await recognizeBundledLoader(extension, extensionState.extensionDir)
      if (extension.removed) removedExtension.push(extension)
      else tempList.push(extension)
    }
    for (const s of settings) {
      const idx = tempList.findIndex((ext) => ext.id == s.id)
      if (idx < 0) continue
      extensionState.extensions.push(tempList[idx])
      tempList.splice(idx, 1)
    }
    if (tempList.length) arrUnshift(extensionState.extensions, tempList)
    updateTrustInfo()
    extensionEvent.listSet(extensionState.extensions)

    await saveExtensionsSetting(extensionState.extensions)
    await removeExtensions(removedExtension)
  } finally {
    extensionEvent.loadListEnd()
  }
}

export const startExtensions = async () => {
  resetExtensionReady()
  extensionEvent.starting()
  for (const ext of extensionState.extensions) {
    try {
      if (ext.enabled) await loadExtension(ext)
    } catch (error) {
      console.error('Extension startup failed:', ext.id, error)
    }
  }
  // Loader initialization must complete before its resources are published.
  try {
    const loader = extensionState.extensions.find(ext => ext.id === loaderId && ext.loaded)
    if (loader && isBundledLoader(loader)) await executeCommand(loader.id, 'ready', [])
    updateResourceList()
  } finally {
    markExtensionReady()
  }
  extensionEvent.started()
}

export const startExtension = async (id: string) => {
  const targetExtension = findExtension(id)
  if (targetExtension.loaded) throw new Error(`extension is running: ${id}`)
  await loadExtension(targetExtension)
}

export const enableExtension = async (id: string) => {
  const targetExtension = findExtension(id)
  const previous = targetExtension.enabled
  targetExtension.enabled = true
  try {
    await saveExtensionsSetting(extensionState.extensions)
  } catch (error) {
    targetExtension.enabled = previous
    throw error
  }
  extensionEvent.enabled(id, true)
  if (targetExtension.loaded) return
  await startExtension(targetExtension.id)
}

export const disableExtension = async (id: string) => {
  const targetExtension = findExtension(id)
  if (targetExtension.internal) throw new Error(`Internal extensions cannot be disabled: ${id}`)
  const previous = [targetExtension.enabled, targetExtension.loadTimestamp] as const
  targetExtension.enabled = false
  targetExtension.loadTimestamp = 0
  if (targetExtension.errorMessage) delete targetExtension.errorMessage
  try {
    await saveExtensionsSetting(extensionState.extensions)
  } catch (error) {
    targetExtension.enabled = previous[0]
    targetExtension.loadTimestamp = previous[1]
    throw error
  }
  extensionEvent.enabled(id, false)
  if (!targetExtension.loaded) return
  delete targetExtension.errorMessage
  await stopRunExtension(targetExtension)
}

export const restartExtension = async (id: string) => {
  const targetExtension = findExtension(id)
  if (targetExtension.internal) throw new Error(`Internal extensions cannot be restarted: ${id}`)
  await stopRunExtension(targetExtension)
  await startExtension(id)
}

export const downloadAndParseExtension = async (
  url: string,
  manifest?: AnyListen.IPCExtension.RemoteOnlineListItem | AnyListen.IPCExtension.RemoteOnlineDetail
) => {
  const bundlePath = await downloadExtension(url, manifest)

  const extensionPath = await unpackExtension(bundlePath).catch((err: Error) => {
    void removePath(bundlePath)
    throw err
  })
  const extension = await parseExtension(extensionPath).catch((err: Error) => {
    void removePath(bundlePath)
    void removePath(extensionPath)
    throw err
  })
  if (!extension) throw new Error('Invalid Extension')
  void removePath(bundlePath)
  if (manifest && manifest.id != extension.id) {
    void removePath(extensionPath)
    throw new Error('Extension ID not Match')
  }

  return extension
}

export const updateExtension = async (tempExtension: AnyListen.Extension.Extension) => {
  const targetExtensionIndex = extensionState.extensions.findIndex((ext) => ext.id == tempExtension.id)
  if (targetExtensionIndex < 0) {
    void removePath(tempExtension.directory)
    throw new Error(`Will update extension does not exist: ${tempExtension.id}`)
  }
  if (tempExtension.target_engine) {
    const message = getCompareVersionMessage(tempExtension.target_engine)
    if (message) {
      void removePath(tempExtension.directory)
      throw new Error(message)
    }
  }
  const targetExtension = extensionState.extensions[targetExtensionIndex]
  if (targetExtension.internal) throw new Error(`Will update extension does not exist: ${tempExtension.id}`)
  // if (targetExtension.loaded) throw new Error(`Will update extension does running: ${tempExtension.id}`)
  if (targetExtension.publicKey != tempExtension.publicKey) throw new Error('Signature does not match')

  if (targetExtension.loaded) await stopRunExtension(targetExtension)
  const backupPath = await backupExtension(targetExtension.directory)
  try {
    const extensionPath = await mvExtension(tempExtension)
    const extension = await parseExtension(extensionPath)
    if (!extension) {
      void removePath(extensionPath)
      console.error('Extension perse failed: ', extensionPath)
      throw new Error('Extension perse failed')
    }
    extension.enabled = targetExtension.enabled
    extension.installedTimestamp = targetExtension.installedTimestamp
    extension.updatedTimestamp = Date.now()
    extension.official = getOfficialStatus(extension)
    extensionState.extensions.splice(targetExtensionIndex, 1, extension)
    extensionEvent.listUpdate(extension)
    await saveExtensionsSetting(extensionState.extensions)
    if (extension.enabled) await loadExtension(extension)
    return extension
  } catch (err) {
    await restoreExtension(backupPath)
    throw err as Error
  }
}

export const installExtension = async (tempExtension: AnyListen.Extension.Extension) => {
  if (extensionState.extensions.some((ext) => ext.id == tempExtension.id)) {
    void removePath(tempExtension.directory)
    throw new Error(`Repeated expansion: ${tempExtension.id}`)
  }
  if (tempExtension.target_engine) {
    const message = getCompareVersionMessage(tempExtension.target_engine)
    if (message) {
      void removePath(tempExtension.directory)
      throw new Error(message)
    }
  }
  const extensionPath = await mvExtension(tempExtension)
  if (tempExtension.icon) void extensionState.remoteFuncs.removeExtensionIconPublicPath(tempExtension.icon)

  const extension = await parseExtension(extensionPath)
  if (!extension) {
    void removePath(extensionPath)
    console.error('Extension perse failed: ', extensionPath)
    throw new Error('Extension perse failed')
  }

  extension.installedTimestamp = Date.now()
  extension.updatedTimestamp = extension.installedTimestamp
  extension.official = getOfficialStatus(extension)
  extensionState.extensions.unshift(extension)
  extensionEvent.listAdd(extension)

  await saveExtensionsSetting(extensionState.extensions)
  if (extension.enabled) await loadExtension(extension)

  return extension
}

export const uninstallExtension = async (id: string) => {
  const targetExtensionIndex = extensionState.extensions.findIndex((ext) => ext.id == id)
  if (targetExtensionIndex < 0) throw new Error(`extension not found: ${id}`)
  const targetExtension = extensionState.extensions[targetExtensionIndex]
  if (targetExtension.internal) throw new Error(`Internal extensions cannot be uninstalled: ${id}`)
  targetExtension.requiredReload = await stopRunExtension(targetExtension)
  if (!targetExtension.requiredReload) {
    await removeExtensions([targetExtension])
    extensionState.extensions.splice(targetExtensionIndex, 1)
    await saveExtensionsSetting(extensionState.extensions)
    if (targetExtension.icon) await extensionState.remoteFuncs.removeExtensionIconPublicPath(targetExtension.icon)
    extensionEvent.listRemove(id)
  }
}

export const updateExtensionI18nMessages = async () => {
  for (const ext of extensionState.extensions) {
    if (ext.internal) ext.i18nMessages = buildExtensionI18nMessageByInternal(ext.id)
    else ext.i18nMessages = await buildExtensionI18nMessage(ext.directory)
  }
  extensionEvent.listSet(extensionState.extensions)
}

export const updateExtensionList = async () => {
  if (!updateTrustInfo()) return
  void saveExtensionsSetting(extensionState.extensions)
  extensionEvent.listSet(extensionState.extensions)
}
