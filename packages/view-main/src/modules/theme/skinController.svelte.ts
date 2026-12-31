import { resolveSkinThemeSetting } from '@any-listen/theme/journal.js'
import { DEFAULT_SKIN_ID, resolveSkinMeta, type SkinMeta } from '@any-listen/theme/skins-meta.js'

import { onSettingChanged } from '@/modules/setting/shared'
import { updateSetting } from '@/modules/setting/store/action'
import { ipc as lyricIpc } from '@/shared/ipcLyric/ipc'

import { getSkinBackdropUrl } from './skinAssets'
import { readMigratedWebSkinId, WEB_SKIN_STORAGE_KEY, writeWebSkinId } from './skinStorage'
import { getThemeSetting } from './store/action'
import { updateTheme } from './store/commit'

export { WEB_SKIN_STORAGE_KEY }

const readInitialDomSkinId = (): string => {
  if (typeof document !== 'undefined' && document.documentElement.dataset.skin) {
    return document.documentElement.dataset.skin
  }
  return DEFAULT_SKIN_ID
}

const initialMeta = resolveSkinMeta(readInitialDomSkinId())

export const skinState = $state<{
  id: string
  meta: SkinMeta
  backdropUrl: string | null
  backdropFailed: boolean
}>({
  id: initialMeta.id,
  meta: initialMeta,
  backdropUrl: null,
  backdropFailed: false,
})

let loadSeq = 0

export const applySkinToDom = (skinId?: string | null): SkinMeta => {
  const meta = resolveSkinMeta(skinId)
  if (typeof window !== 'undefined' && typeof window.applySkin === 'function') {
    window.applySkin(meta.id)
  } else if (typeof document !== 'undefined') {
    document.documentElement.dataset.skin = meta.id
    document.documentElement.dataset.skinKind = meta.group
    document.documentElement.dataset.skinBrightness = meta.isDark ? 'dark' : 'light'
  }
  skinState.id = meta.id
  skinState.meta = meta
  skinState.backdropFailed = false

  const seq = ++loadSeq
  if (!meta.hasBackdrop) {
    skinState.backdropUrl = null
    return meta
  }

  void getSkinBackdropUrl(meta.id, meta.backdropFile)
    .then((url) => {
      if (seq !== loadSeq) return
      skinState.backdropUrl = url
      if (!url) skinState.backdropFailed = true
    })
    .catch(() => {
      if (seq !== loadSeq) return
      skinState.backdropUrl = null
      skinState.backdropFailed = true
    })

  return meta
}

const readWebStoredSkinId = (): string | null =>
  readMigratedWebSkinId(typeof localStorage !== 'undefined' ? localStorage : null)

const writeWebStoredSkinId = (skinId: string) => {
  writeWebSkinId(typeof localStorage !== 'undefined' ? localStorage : null, skinId)
}

let desktopListenerBound = false

export const initSkinRuntime = async () => {
  if (import.meta.env.VITE_IS_WEB) {
    const meta = applySkinToDom(readWebStoredSkinId())
    updateTheme(resolveSkinThemeSetting(meta.id))
    return
  }

  const theme = await getThemeSetting()
  const meta = applySkinToDom(theme?.id)
  const resolvedTheme = resolveSkinThemeSetting(meta.id)
  updateTheme(resolvedTheme)

  if (!desktopListenerBound) {
    desktopListenerBound = true
    onSettingChanged('theme.id', (nextSkinId) => {
      if (nextSkinId && nextSkinId !== skinState.id) {
        const nextMeta = applySkinToDom(nextSkinId)
        const nextTheme = resolveSkinThemeSetting(nextMeta.id)
        updateTheme(nextTheme)
        void lyricIpc.themeChanged(nextTheme)
      }
    })
  }
}

export const selectSkin = async (skinId: string): Promise<void> => {
  const meta = applySkinToDom(skinId)
  const theme = resolveSkinThemeSetting(meta.id)
  updateTheme(theme)

  if (import.meta.env.VITE_IS_WEB) {
    writeWebStoredSkinId(meta.id)
    return
  }

  await updateSetting({ 'theme.id': meta.id })
  void lyricIpc.themeChanged(theme)
}
