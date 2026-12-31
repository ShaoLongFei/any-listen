import { DEFAULT_LANG } from '@koda/common/constants'
import { messages } from '@koda/i18n'
import { joinPath } from '@koda/nodejs'

import * as catalog from '../../../../catalog'
import * as sources from '../../../../sources'
import { formatManifest } from '../../shared'
import { extensionState } from '../../state'
import type { ExtensionContext, ExtensionHostContext } from './type'

export const extensions: Array<{
  setup: (extension: Koda.Extension.Extension, content: ExtensionHostContext) => Promise<ExtensionContext>
  pkg: Koda.Extension.Manifest
  getI18nMessages?: (locale?: string) => Record<string, string>
}> = [catalog, sources]

type Extension = (typeof extensions)[number]

const filterExtI18nMessages = (extId: string, messages: Record<string, string>) => {
  return Object.fromEntries(Object.entries(messages).filter(([key]) => key.startsWith(`exts.${extId.split('.')[1]}`)))
}

export const buildExtensionI18nMessage = (extId: string) => {
  const builtin = extensions.find((item) => item.pkg.id === extId)
  if (builtin?.getI18nMessages) {
    return builtin.getI18nMessages(extensionState.locale)
  }
  const fallbackMessages = messages[DEFAULT_LANG]
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  const targetPath = messages[extensionState.locale as keyof typeof messages] ?? {}
  return filterExtI18nMessages(extId, { ...fallbackMessages, ...targetPath })
}

const parseExtension = (ext: Extension): Koda.Extension.Extension => {
  const manifest = ext.pkg
  formatManifest(manifest)
  return {
    id: manifest.id,
    name: manifest.name,
    description: manifest.description,
    readme: manifest.readme,
    icon: manifest.icon,
    version: manifest.version,
    target_engine: manifest.target_engine,
    author: manifest.author,
    homepage: manifest.homepage,
    license: manifest.license,
    categories: manifest.categories!,
    tags: manifest.tags!,
    grant: manifest.grant!,
    contributes: manifest.contributes!,

    directory: '',
    i18nMessages: buildExtensionI18nMessage(manifest.id),
    dataDirectory: joinPath(extensionState.dataDir, manifest.id),
    enter: '',
    enabled: true,
    installedTimestamp: 0,
    updatedTimestamp: 0,
    loaded: false,
    loadTimestamp: 0,
    removed: false,
    publicKey: '',
    official: true,
    internal: true,
  }
}

export const getExtensionList = async () => {
  return extensions.map(parseExtension)
}
