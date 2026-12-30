export const buildTrackKey = (musicInfo: AnyListen.Music.MusicInfo): string => {
  const source = musicInfo.meta.source
  const musicId = (musicInfo.meta.musicId ?? '').trim() || (musicInfo.id ?? '').trim()
  return `${source}:${musicId}`
}
