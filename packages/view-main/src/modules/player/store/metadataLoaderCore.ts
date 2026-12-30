export function buildPlayerMusicInfo(
  musicInfo: AnyListen.Music.MusicInfo | null
): Partial<AnyListen.Player.MusicInfo> {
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
  setMusicInfo: (info: Partial<AnyListen.Player.MusicInfo>) => void
  setStatusText: (text: string) => void
  onPicUpdated: (pic: string | null) => void
  onLyricUpdated: (lyricInfo: AnyListen.Music.LyricInfo) => void
  fetchMusicPic: (params: {
    musicInfo: AnyListen.Music.MusicInfo
    listId: string
    source: AnyListen.Player.SourceType
    isRefresh?: boolean
  }) => Promise<{ url: string | null }>
  checkPicUrl: (url: string) => Promise<boolean | void>
  fetchMusicLyric: (params: { musicInfo: AnyListen.Music.MusicInfo }) => Promise<AnyListen.IPCMusic.MusicLyricInfo>
  checkCollect: (musicId: string) => Promise<boolean>
  lyricLoadErrorText: () => string
}

export interface MetadataLoader {
  nextGeneration(): number
  currentGeneration(): number
  loadImageUrl(info: AnyListen.Player.PlayMusicInfo, refresh?: boolean, retryCount?: number, gen?: number): Promise<void>
  loadMusicLyric(info: AnyListen.Player.PlayMusicInfo, gen?: number): Promise<void>
  checkAndApplyCollect(musicId: string, gen?: number): Promise<void>
  hydrate(info: AnyListen.Player.PlayMusicInfo): number
}

export function createMetadataLoader(deps: MetadataLoaderDeps): MetadataLoader {
  let generation = 0

  const isCurrent = (musicId: string, targetGen: number) =>
    targetGen === generation && musicId === deps.getCurrentTrackId()

  const nextGeneration = () => ++generation
  const currentGeneration = () => generation

  const loadImageUrl = async (
    info: AnyListen.Player.PlayMusicInfo,
    refresh?: boolean,
    retryCount = 0,
    gen?: number
  ): Promise<void> => {
    const targetGen = gen ?? generation
    try {
      const { url } = await deps.fetchMusicPic({
        musicInfo: info.musicInfo,
        listId: info.listId,
        source: info.source,
        isRefresh: refresh,
      })
      if (!isCurrent(info.musicInfo.id, targetGen)) return
      if (deps.getCurrentPic() == url) return
      deps.setMusicInfo({ pic: url })
      deps.onPicUpdated(url)

      if (!url) return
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
    }
  }

  const loadMusicLyric = async (info: AnyListen.Player.PlayMusicInfo, gen?: number): Promise<void> => {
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

  const hydrate = (info: AnyListen.Player.PlayMusicInfo): number => {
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
