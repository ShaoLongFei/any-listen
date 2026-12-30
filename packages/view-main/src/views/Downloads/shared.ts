export const parseTrackJson = (trackJson: string): AnyListen.Music.MusicInfo | null => {
  try {
    const parsed = JSON.parse(trackJson) as AnyListen.Music.MusicInfo | null
    if (!parsed || typeof parsed !== 'object' || !parsed.id || !parsed.meta?.source) return null
    return parsed
  } catch {
    return null
  }
}

export const formatTrackIndex = (index: number): string => String(index + 1).padStart(2, '0')

export const getCollectionBadgeKey = (
  col: Pick<AnyListen.DownloadV2.DownloadCollectionRecord, 'kind' | 'autoSync'>
): 'download.badge.auto_sync' | 'download.badge.chart_snapshot' | 'download.badge.online_snapshot' => {
  if (col.autoSync || col.kind === 'user') return 'download.badge.auto_sync'
  if (col.kind === 'chart') return 'download.badge.chart_snapshot'
  return 'download.badge.online_snapshot'
}

export const isTrackPlaying = (
  playMusicInfo: AnyListen.Player.PlayMusicInfo | null | undefined,
  musicId: string,
  source?: string
): boolean => {
  const current = playMusicInfo?.musicInfo
  if (!current) return false
  const currentMusicId = current.meta.musicId || current.id
  if (current.id !== musicId && currentMusicId !== musicId) return false
  if (source && current.meta.source !== source) return false
  return true
}
