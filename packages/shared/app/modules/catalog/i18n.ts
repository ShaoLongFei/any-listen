export const CATALOG_I18N_MESSAGES = {
  'zh-cn': {
    count_billion: '{num} 亿',
    count_ten_thousand: '{num} 万',
    description: '内置多平台在线曲库、榜单、歌单、封面、歌词与热门评论引擎',
    displayName: '在线歌曲信息',
    'extensionOnlineMetadata.errorVersionTooLow': '当前 Any Listen 版本过低，请更新到最新版本',
    kgName: '酷狗音乐',
    kwName: '酷我音乐',
    mgName: '咪咕音乐',
    'onlineResource.picNotFound': '获取图片失败',
    'songlist.sort.hot': '最热',
    'songlist.sort.hot_collect': '热藏',
    'songlist.sort.new': '最新',
    'songlist.sort.recommend': '推荐',
    'songlist.sort.soaring': '飙升',
    txName: '企鹅音乐',
    wyName: '网易音乐',
  },
  'en-us': {
    count_billion: '{num}B',
    count_ten_thousand: '{num} ten thousand',
    description: 'Built-in multi-platform music catalog, charts, playlists, covers, lyrics, and hot comments',
    displayName: 'Online track metadata',
    'extensionOnlineMetadata.errorVersionTooLow': 'Current Any Listen version is too low',
    kgName: 'KuGou',
    kwName: 'Kuwo',
    mgName: 'Migu',
    'onlineResource.picNotFound': 'Failed to load image',
    'songlist.sort.hot': 'Top',
    'songlist.sort.hot_collect': 'Top saved',
    'songlist.sort.new': 'Latest',
    'songlist.sort.recommend': 'Recommended',
    'songlist.sort.soaring': 'Rising',
    txName: 'Tencent',
    wyName: 'NetEase',
  },
} as const

export type CatalogLocale = keyof typeof CATALOG_I18N_MESSAGES

export const getCatalogI18nMessages = (locale?: string): Record<string, string> => {
  const key = (locale?.toLowerCase() ?? 'zh-cn') as CatalogLocale
  return { ...(CATALOG_I18N_MESSAGES[key] ?? CATALOG_I18N_MESSAGES['zh-cn']) }
}

export const formatCatalogMessage = (
  locale: string | undefined,
  key: string,
  params?: Record<string, string | number>
): string => {
  const dict = getCatalogI18nMessages(locale)
  let text = dict[key] ?? key
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v))
    }
  }
  return text
}
