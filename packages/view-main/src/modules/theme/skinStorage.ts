export const WEB_SKIN_STORAGE_KEY = 'koda.skin-id'
export const LEGACY_WEB_SKIN_STORAGE_KEY = 'any-listen.skin-id'

export interface SkinStorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const readMigratedWebSkinId = (storage?: SkinStorageLike | null): string | null => {
  if (!storage) return null
  try {
    const current = storage.getItem(WEB_SKIN_STORAGE_KEY)
    if (current) return current
    const legacy = storage.getItem(LEGACY_WEB_SKIN_STORAGE_KEY)
    if (legacy) {
      try {
        storage.setItem(WEB_SKIN_STORAGE_KEY, legacy)
      } catch {}
      return legacy
    }
    return null
  } catch {
    return null
  }
}

export const writeWebSkinId = (storage: SkinStorageLike | null | undefined, skinId: string): void => {
  if (!storage) return
  try {
    storage.setItem(WEB_SKIN_STORAGE_KEY, skinId)
  } catch {}
}
