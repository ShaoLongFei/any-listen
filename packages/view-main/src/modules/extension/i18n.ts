import SingleEvent from '@koda/web/SimpleSingleEvent'
import { derived, writable } from 'svelte/store'

import { buildCacheKey, createClientResourceCache } from '@/shared/cache/clientResourceCache'

const $messages = writable<Record<string, string>>({})

const EXT_I18N_MAX_ENTRIES = 500

const i18nCache = createClientResourceCache<string>({
  name: 'extension:i18n',
  maxEntries: EXT_I18N_MAX_ENTRIES,
  ttlMs: 0,
  clearOnRelease: true,
  clearOnLangChange: true,
  clearOnExtChange: true,
})

export const extI18n = {
  message: {} as Record<string, string>,
  cache: i18nCache,
  setMessage(messages: Record<string, string>) {
    $messages.set(messages)
    this.message = messages
    this.cache.clear()
    extI18nMessageChangedEvent.emit()
  },
  getMessage(extensionId: string, transKey: string): string {
    const cacheKey = buildCacheKey([extensionId, transKey])
    const cached = this.cache.get(cacheKey)
    if (cached !== undefined) return cached

    let normalizedKey = transKey
    if (normalizedKey.startsWith('t(') && normalizedKey.endsWith(')')) {
      normalizedKey = `{${normalizedKey.substring(2, normalizedKey.length - 1)}}`
    }
    const str = normalizedKey.replace(/{([\w-.]+)}/g, (_, k: string) => {
      const key = `${extensionId}.${k}`
      return this.message[key] ?? k
    })
    this.cache.set(cacheKey, str)
    return str
  },
  t(extensionId: string, key: string): string {
    return this.getMessage(extensionId, key)
  },
}

const buildMessages = (extensions: Koda.Extension.Extension[]) => {
  const messages: Record<string, string> = {}
  for (const ext of extensions) {
    for (const [key, val] of Object.entries(ext.i18nMessages)) {
      messages[`${ext.id}.${key}`] = val
    }
  }
  return messages
}

export const setMessages = (extensions: Koda.Extension.Extension[]) => {
  extI18n.setMessage(buildMessages(extensions))
}

export const extT = derived($messages, () => extI18n.getMessage.bind(extI18n))

export const extI18nMessageChangedEvent = new SingleEvent()
