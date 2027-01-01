import type { ExtensionServiceTypes } from '../worker/utils'
import { initService } from './shared'

export const initResources = (_extensionService: ExtensionServiceTypes) => {
  void initService(_extensionService)
}

export { hotSearch, tipSearch } from './searchMeta'
export { getMusicLyric, getMusicLyricByExtensionSource, getLyric, lyricSearch } from './lyric'
export { getMusicPic, getMusicPicByExtensionSource, musicPicSearch } from './musicPic'
export { getMusicUrl, getMusicUrlByExtensionSource, prepareMusicUrl } from './musicUrl'
export { raceMusicUrls, validateMediaUrl } from './race'
export { writeWinnerToCache } from './winnerCache'
export { createAudioScheduler } from './prepare'
export { preparationSession, sessionMusicUrl, sessionPreparation, setSessionPrefetch } from './prepareHost'
export { findMusic, musicSearch } from './musicSearch'
export { songlist, songlistSearch, songlistDetail, songlistSorts, songlistTags, songlistDetailAll } from './songlist'
export { topSongs, topSongsDate, topSongsDetail, topSongsDetailAll } from './topSongs'
export { musicComment } from './comment'
