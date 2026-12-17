const SYNCED_TIME_TAG_RE = /\[\d{1,3}:\d{2}(?:\.\d{1,3})?\]/

export const hasSyncedLyric = (lrc?: string | null): boolean =>
  typeof lrc === 'string' && SYNCED_TIME_TAG_RE.test(lrc)

/**
 * Fetches lyrics for a track with cross-platform synced-lyric fallback:
 * 1. Try primary platform first.
 * 2. If primary returns valid synced timestamps (`[mm:ss]`), use it immediately.
 * 3. If primary fails or only returns plain unsynced text, search matching tracks
 *    on other platforms and return the first synced lyric found.
 * 4. If all alternatives also fail, fall back to primary plain text (if any).
 */
export const getMusicLyricWithFallback = async (
  musicInfo: AnyListen.Music.MusicInfo,
  fetchForOnlineTrack: (track: AnyListen.Music.MusicInfoOnline) => Promise<AnyListen.Music.LyricInfo>,
  searchAlternatives: <T>(
    track: AnyListen.Music.MusicInfo,
    handler: (alt: AnyListen.Music.MusicInfoOnline) => Promise<T>
  ) => Promise<T>
): Promise<AnyListen.Music.LyricInfo> => {
  let primaryFallback: AnyListen.Music.LyricInfo | null = null
  if (!musicInfo.isLocal) {
    try {
      const primary = await fetchForOnlineTrack(musicInfo)
      if (hasSyncedLyric(primary.lyric)) {
        return primary
      }
      if (primary.lyric?.trim()) {
        primaryFallback = primary
      }
    } catch {
      // Fall through to cross-platform search.
    }
  }

  try {
    return await searchAlternatives(musicInfo, async (altTrack) => {
      const alt = await fetchForOnlineTrack(altTrack)
      if (!hasSyncedLyric(alt.lyric)) {
        throw new Error('Alternative platform lyric has no synced timestamps')
      }
      return alt
    })
  } catch (err) {
    if (primaryFallback) return primaryFallback
    throw err
  }
}
