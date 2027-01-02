export function buildPlayerMusicInfo(
  musicInfo: Koda.Music.MusicInfo | null
): Partial<Koda.Player.MusicInfo> {
  if (musicInfo) {
    return {
      id: musicInfo.id,
      pic: musicInfo.meta.picUrl,
      name: musicInfo.name,
      singer: musicInfo.singer,
      album: musicInfo.meta.albumName ?? '',
      lrc: null,
      tlrc: null,
      rlrc: null,
      awlrc: null,
      rawlrc: null,
      // Reset collect flag before async lookup so track switches never flash the previous track's state.
      collect: false,
    }
  }
  return {
    id: null,
    pic: null,
    lrc: null,
    tlrc: null,
    rlrc: null,
    awlrc: null,
    rawlrc: null,
    name: '',
    singer: '',
    album: '',
    collect: false,
  }
}

export interface MetadataLoaderDeps {
  getCurrentTrackId: () => string | null
  getCurrentPic: () => string | null | undefined
  setMusicInfo: (info: Partial<Koda.Player.MusicInfo>) => void
  setStatusText: (text: string) => void
  onPicUpdated: (pic: string | null) => void
  onLyricUpdated: (lyricInfo: Koda.Music.LyricInfo) => void
  fetchMusicPic: (params: {
    musicInfo: Koda.Music.MusicInfo
    listId: string
    source: Koda.Player.SourceType
    isRefresh?: boolean
  }) => Promise<{ url: string | null }>
  checkPicUrl: (url: string) => Promise<boolean | void>
  fetchMusicLyric: (params: { musicInfo: Koda.Music.MusicInfo }) => Promise<Koda.IPCMusic.MusicLyricInfo>
  checkCollect: (musicId: string) => Promise<boolean>
  lyricLoadErrorText: () => string
}

export interface MetadataLoader {
  nextGeneration(): number
  currentGeneration(): number
  loadImageUrl(info: Koda.Player.PlayMusicInfo, refresh?: boolean, retryCount?: number, gen?: number): Promise<void>
  loadMusicLyric(info: Koda.Player.PlayMusicInfo, gen?: number): Promise<void>
  checkAndApplyCollect(musicId: string, gen?: number): Promise<void>
  hydrate(info: Koda.Player.PlayMusicInfo): number
}

export function createMetadataLoader(deps: MetadataLoaderDeps): MetadataLoader {
  let generation = 0
  const inFlightRefreshKeys = new Set<string>()

  const isCurrent = (musicId: string, targetGen: number) =>
    targetGen === generation && musicId === deps.getCurrentTrackId()

  const nextGeneration = () => ++generation
  const currentGeneration = () => generation

  const loadImageUrl = async (
    info: Koda.Player.PlayMusicInfo,
    refresh?: boolean,
    retryCount = 0,
    gen?: number
  ): Promise<void> => {
    const targetGen = gen ?? generation
    const refreshKey =
      refresh && retryCount === 0 ? `${targetGen}:${info.musicInfo.id}:${deps.getCurrentPic() ?? ''}` : null
    if (refreshKey) {
      if (inFlightRefreshKeys.has(refreshKey)) return
      inFlightRefreshKeys.add(refreshKey)
    }

    try {
      const { url } = await deps.fetchMusicPic({
        musicInfo: info.musicInfo,
        listId: info.listId,
        source: info.source,
        isRefresh: refresh,
      })
      if (!isCurrent(info.musicInfo.id, targetGen)) return
      const sameAsCurrent = deps.getCurrentPic() == url
      if (!sameAsCurrent) {
        deps.setMusicInfo({ pic: url })
        deps.onPicUpdated(url)
      }

      if (!url) return
      // On an explicit refresh that returned the exact same URL, avoid re-probing in a loop.
      // On initial load (`!refresh`), still run `checkPicUrl` even when `url` matches the
      // pre-populated `meta.picUrl` so dead `https://` covers trigger cross-platform recovery.
      if (sameAsCurrent && refresh) return
      const retryPic = () => {
        if (!isCurrent(info.musicInfo.id, targetGen)) return
        if (retryCount >= 2) return
        void loadImageUrl(info, true, retryCount + 1, targetGen)
      }
      void deps.checkPicUrl(url).then((ok) => {
        if (ok === false) retryPic()
      }, retryPic)
    } catch {
      if (!isCurrent(info.musicInfo.id, targetGen)) return
      if (deps.getCurrentPic() == null) return
      deps.setMusicInfo({ pic: null })
      deps.onPicUpdated(null)
    } finally {
      if (refreshKey) inFlightRefreshKeys.delete(refreshKey)
    }
  }

  const loadMusicLyric = async (info: Koda.Player.PlayMusicInfo, gen?: number): Promise<void> => {
    const targetGen = gen ?? generation
    try {
      const lyricInfo = await deps.fetchMusicLyric({ musicInfo: info.musicInfo })
      if (!isCurrent(info.musicInfo.id, targetGen)) return
      deps.setMusicInfo({
        lrc: lyricInfo.info.lyric,
        tlrc: lyricInfo.info.tlyric,
        awlrc: lyricInfo.info.awlyric,
        rlrc: lyricInfo.info.rlyric,
        rawlrc: lyricInfo.info.rawlrcInfo?.lyric ?? lyricInfo.info.lyric,
      })
      deps.onLyricUpdated(lyricInfo.info)
    } catch {
      if (!isCurrent(info.musicInfo.id, targetGen)) return
      deps.setStatusText(deps.lyricLoadErrorText())
    }
  }

  const checkAndApplyCollect = async (musicId: string, gen?: number): Promise<void> => {
    const targetGen = gen ?? generation
    try {
      const isCollect = await deps.checkCollect(musicId)
      if (!isCurrent(musicId, targetGen)) return
      deps.setMusicInfo({ collect: isCollect })
    } catch {
      // Ignore collection lookup errors so fire-and-forget hydration never causes unhandled rejections.
    }
  }

  const hydrate = (info: Koda.Player.PlayMusicInfo): number => {
    const gen = nextGeneration()
    void checkAndApplyCollect(info.musicInfo.id, gen)
    void loadImageUrl(info, undefined, 0, gen)
    void loadMusicLyric(info, gen)
    return gen
  }

  return {
    nextGeneration,
    currentGeneration,
    loadImageUrl,
    loadMusicLyric,
    checkAndApplyCollect,
    hydrate,
  }
}
