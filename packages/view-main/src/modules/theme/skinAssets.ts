const fullModules = import.meta.glob<string>(
  ['../../../../shared/theme/skins/assets/*.webp', '!../../../../shared/theme/skins/assets/*.thumb.webp'],
  {
    query: '?url',
    import: 'default',
  }
)

const thumbModules = import.meta.glob<string>('../../../../shared/theme/skins/assets/*.thumb.webp', {
  eager: true,
  query: '?url',
  import: 'default',
})

const navIconModules = import.meta.glob<string>('../../../../shared/theme/skins/assets/nav/*/*.webp', {
  eager: true,
  query: '?url',
  import: 'default',
})

export type SkinNavIconKey = 'discover' | 'charts' | 'songlists' | 'favorites' | 'history' | 'downloads'

const fullLoaderByFile = new Map<string, () => Promise<string>>()
for (const [filePath, loader] of Object.entries(fullModules)) {
  const base = filePath.split('/').pop()
  if (base) fullLoaderByFile.set(base, loader)
}

const thumbUrlByFile = new Map<string, string>()
for (const [filePath, url] of Object.entries(thumbModules)) {
  const base = filePath.split('/').pop()
  if (base) thumbUrlByFile.set(base, url)
}

const navIconUrlByKey = new Map<string, string>()
for (const [filePath, url] of Object.entries(navIconModules)) {
  const parts = filePath.split('/')
  const file = parts.pop()
  const skinId = parts.pop()
  if (skinId && file && file.endsWith('.webp')) {
    const key = file.slice(0, -'.webp'.length)
    navIconUrlByKey.set(`${skinId}/${key}`, url)
  }
}

const backdropUrlCache = new Map<string, string>()

export const getSkinBackdropUrl = async (skinId: string, backdropFile?: string): Promise<string | null> => {
  const file = backdropFile ?? `${skinId}.webp`
  const cached = backdropUrlCache.get(file)
  if (cached) return cached
  const loader = fullLoaderByFile.get(file)
  if (!loader) return null
  const url = await loader()
  backdropUrlCache.set(file, url)
  return url
}

export const getSkinThumbUrl = (skinId: string, thumbFile?: string): string | null => {
  const file = thumbFile ?? `${skinId}.thumb.webp`
  return thumbUrlByFile.get(file) ?? null
}

export const getSkinNavIconUrl = (skinId: string, key: SkinNavIconKey): string | null => {
  return navIconUrlByKey.get(`${skinId}/${key}`) ?? null
}
