import { DB_CACHE_TTL_MS } from '../../tables'
import { clearMusicUrl, countMusicUrl, deleteExpiredMusicUrl, deleteMusicUrl, inertMusicUrl, queryMusicUrl } from './dbHelper'
import type { MusicUrlInfo } from './statements'

export const pruneExpiredMusicUrls = () => {
  deleteExpiredMusicUrl(Date.now() - DB_CACHE_TTL_MS)
}

/**
 * 获取歌曲url（超过30天自动视为过期并移除）
 * @param id 歌曲id
 * @returns 歌曲url
 */
export const getMusicUrl = (id: string): string | null => {
  const record = queryMusicUrl(id)
  if (!record) return null
  if (record.time < Date.now() - DB_CACHE_TTL_MS) {
    deleteMusicUrl([id])
    return null
  }
  return record.url
}

/**
 * 保存歌曲url
 * @param urlInfos url信息
 */
export const musicUrlSave = (urlInfos: MusicUrlInfo[]) => {
  inertMusicUrl(urlInfos)
}

/**
 * 删除歌曲url
 * @param ids 歌曲id
 */
export const musicUrlRemove = (ids: string[]) => {
  deleteMusicUrl(ids)
}

/**
 * 清空歌曲url
 */
export const musicUrlClear = () => {
  clearMusicUrl()
}

/**
 * 统计有效歌曲url数量
 */
export const musicUrlCount = () => {
  pruneExpiredMusicUrls()
  return countMusicUrl()
}
