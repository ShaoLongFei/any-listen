export interface CommentState {
  isLoading: boolean
  isLoadError: boolean
  page: number
  total: number
  maxPage: number
  nextPage: number
  limit: number
  key: string
  list: Koda.Resource.MusicCommentItem[]
  musicInfo: Koda.Music.MusicInfoOnline | null
  source: Koda.IPCResource.SourceItem | null
}

export interface CommentCommonState {
  loading: boolean
  error: boolean
}

export const createCommentState = (
  musicInfo: Koda.Music.MusicInfoOnline | null = null,
  source: Koda.IPCResource.SourceItem | null = null
): CommentState => ({
  isLoading: false,
  isLoadError: false,
  page: 1,
  total: 0,
  maxPage: 1,
  nextPage: 1,
  limit: 20,
  list: [],
  key: '',
  musicInfo,
  source,
})

export interface CommentModalControllerDeps {
  resolveSearchExtensionId: (source: Koda.IPCResource.SourceItem) => string | null
  findMusic: (params: {
    extensionId: string
    source: string
    name: string
    artist: string
    albumName: string
    interval: string | null
    strict: boolean
  }) => Promise<Koda.Music.MusicInfoOnline | null>
  fetchComment: (params: {
    extensionId: string
    source: string
    musicInfo: Koda.Music.MusicInfoOnline
    page: number
    limit: number
    type: 'hot' | 'new'
  }) => Promise<Koda.IPCResource.MusicCommentResult>
  onHotStateChange: (state: CommentState) => void
  onNewStateChange: (state: CommentState) => void
  onCommonStateChange: (state: CommentCommonState) => void
  onCurrentMusicInfoChange: (musicInfo: Koda.Music.MusicInfoOnline | null) => void
  onAvailableChange: (available: boolean) => void
  onPageLoaded?: (type: 'hot' | 'new') => void
  onTabOffsetUpdate?: () => void
}

export const createCommentModalController = (deps: CommentModalControllerDeps) => {
  let infoRequestSeq = 0
  let hotRequestSeq = 0
  let newRequestSeq = 0

  let currentMusicInfo: Koda.Music.MusicInfoOnline | null = null
  let currentSource: Koda.IPCResource.SourceItem | null = null
  let lastInfo: {
    musicInfo: Koda.Music.MusicInfo
    source: Koda.IPCResource.SourceItem
  } | null = null

  let hotComment = createCommentState()
  let newComment = createCommentState()
  let commonState: CommentCommonState = { loading: false, error: false }

  const setHotState = (next: CommentState) => {
    hotComment = next
    deps.onHotStateChange(next)
  }

  const setNewState = (next: CommentState) => {
    newComment = next
    deps.onNewStateChange(next)
  }

  const setCommonState = (next: CommentCommonState) => {
    commonState = next
    deps.onCommonStateChange(next)
  }

  const setCurrentMusicInfo = (next: Koda.Music.MusicInfoOnline | null) => {
    currentMusicInfo = next
    deps.onCurrentMusicInfoChange(next)
  }

  const setAvailable = (next: boolean) => {
    deps.onAvailableChange(next)
  }

  const resetCommentLists = () => {
    setHotState(createCommentState(currentMusicInfo, currentSource))
    setNewState(createCommentState(currentMusicInfo, currentSource))
  }

  const loadCommentList = async (type: 'hot' | 'new', page: number, limit: number): Promise<void> => {
    const targetMusic = currentMusicInfo
    const targetSource = currentSource
    if (!targetMusic || !targetSource) return

    const getState = () => (type === 'hot' ? hotComment : newComment)
    const setState = (next: CommentState) => (type === 'hot' ? setHotState(next) : setNewState(next))

    const prevState = getState()
    const rawPage = Math.trunc(page) || 1
    const safePage = prevState.total > 0 ? Math.max(1, Math.min(rawPage, prevState.maxPage)) : Math.max(1, rawPage)
    const reqSeq = type === 'hot' ? ++hotRequestSeq : ++newRequestSeq
    const isLatest = () => (type === 'hot' ? hotRequestSeq : newRequestSeq) === reqSeq
    const key = `${targetSource.id}-${targetMusic.id}-${type}-${safePage}-${reqSeq}`

    setState({
      ...prevState,
      isLoadError: false,
      isLoading: true,
      nextPage: safePage,
      key,
    })

    try {
      const result = await deps.fetchComment({
        extensionId: targetSource.extensionId,
        source: targetSource.id,
        musicInfo: targetMusic,
        page: safePage,
        limit,
        type,
      })
      if (!isLatest()) return

      const currentState = getState()
      const safeLimit = result.limit > 0 ? result.limit : limit > 0 ? limit : 20
      const safeTotal =
        typeof result.total === 'number' && Number.isFinite(result.total) && result.total >= 0
          ? result.total
          : result.list.length
      const resolvedPage = result.page > 0 ? result.page : safePage

      setState({
        ...currentState,
        isLoading: false,
        isLoadError: false,
        total: safeTotal,
        maxPage: Math.max(1, Math.ceil(safeTotal / safeLimit)),
        page: resolvedPage,
        nextPage: resolvedPage,
        limit: safeLimit,
        list: result.list,
      })
      deps.onPageLoaded?.(type)
    } catch {
      if (!isLatest()) return
      const currentState = getState()
      setState({
        ...currentState,
        isLoadError: true,
        isLoading: false,
      })
    }
  }

  const loadComment = async (): Promise<void> => {
    if (!currentMusicInfo || !currentSource) return
    resetCommentLists()
    void loadCommentList('hot', hotComment.page, hotComment.limit)
    void loadCommentList('new', newComment.page, newComment.limit)
  }

  const setInfo = async (
    musicInfo: Koda.Music.MusicInfo,
    source: Koda.IPCResource.SourceItem | null
  ): Promise<void> => {
    const seq = ++infoRequestSeq
    hotRequestSeq += 1
    newRequestSeq += 1
    setCommonState({ loading: false, error: false })

    if (!source) {
      lastInfo = null
      currentSource = null
      setCurrentMusicInfo(null)
      setAvailable(false)
      resetCommentLists()
      return
    }

    setAvailable(true)
    lastInfo = { musicInfo, source }
    let resolvedMusicInfo: Koda.Music.MusicInfoOnline | null

    if (musicInfo.meta.source !== source.id) {
      currentSource = null
      setCurrentMusicInfo(null)
      resetCommentLists()

      const searchExtensionId = deps.resolveSearchExtensionId(source)
      if (!searchExtensionId) {
        setAvailable(false)
        return
      }

      setCommonState({ loading: true, error: false })
      try {
        resolvedMusicInfo = await deps.findMusic({
          extensionId: searchExtensionId,
          source: source.id,
          name: musicInfo.name,
          artist: musicInfo.singer,
          albumName: musicInfo.meta.albumName,
          interval: musicInfo.interval,
          strict: false,
        })
      } catch {
        if (seq !== infoRequestSeq) return
        setCommonState({ loading: false, error: true })
        return
      }

      if (seq !== infoRequestSeq) return
      setCommonState({ loading: false, error: false })
      deps.onTabOffsetUpdate?.()
    } else {
      resolvedMusicInfo = musicInfo
    }

    if (seq !== infoRequestSeq) return
    currentSource = source
    setCurrentMusicInfo(resolvedMusicInfo)

    if (!resolvedMusicInfo) {
      setAvailable(false)
      resetCommentLists()
      return
    }
    await loadComment()
  }

  const refresh = async (): Promise<void> => {
    if (!lastInfo) return
    await setInfo(lastInfo.musicInfo, lastInfo.source)
  }

  const togglePage = (type: 'hot' | 'new', page: number): void => {
    const state = type === 'hot' ? hotComment : newComment
    void loadCommentList(type, page, state.limit)
  }

  const retry = (type: 'hot' | 'new'): void => {
    if (!currentMusicInfo) return
    const state = type === 'hot' ? hotComment : newComment
    void loadCommentList(type, state.nextPage, state.limit)
  }

  const dispose = (): void => {
    infoRequestSeq += 1
    hotRequestSeq += 1
    newRequestSeq += 1
  }

  return {
    setInfo,
    refresh,
    loadCommentList,
    togglePage,
    retry,
    dispose,
    getState: () => ({
      hotComment,
      newComment,
      commonState,
      currentMusicInfo,
      currentSource,
    }),
  }
}
