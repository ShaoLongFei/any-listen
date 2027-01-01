import {
  BROWSER_STORAGE_KEYS,
  readBrowserStorage,
  writeBrowserStorage,
  type StorageLike,
} from '../../shared/storage/browserStorage'

export const WEB_SKIN_STORAGE_KEY = BROWSER_STORAGE_KEYS['skin-id']

export type SkinStorageLike = StorageLike

export const readWebSkinId = (storage?: SkinStorageLike | null): string | null =>
  readBrowserStorage('skin-id', storage)

export const writeWebSkinId = (storage: SkinStorageLike | null | undefined, skinId: string): void => {
  writeBrowserStorage('skin-id', skinId, storage)
}
