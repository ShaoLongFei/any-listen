import type { QueueOrigin } from './queueOrigin'

export interface PlayerProgressState {
  nowPlayTime: number
  maxPlayTime: number
  progress: number
  nowPlayTimeStr: string
  maxPlayTimeStr: string
}

export interface InitState {
  inited: boolean
  musicInfo: Koda.Player.MusicInfo
  playMusicInfo: Koda.Player.PlayMusicInfo | null
  playInfo: Koda.Player.PlayInfo
  queueOrigin: QueueOrigin | null
  currentItemId: string | null
  lastMainItemId: string | null
  /** Physically separated play-next (FIFO/reorderable) queue bucket. */
  upNext: Koda.Player.PlayMusicInfo[]
  /** Physically separated main queue bucket. */
  items: Koda.Player.PlayMusicInfo[]
  /** Derived combined view `[...upNext, ...items]` for UI lists displaying both buckets. */
  readonly playList: Koda.Player.PlayMusicInfo[]
  /** Deterministic Fisher-Yates order over `items` `itemId`s when shuffle is active. */
  shuffleOrder: string[] | null
  playerPlaying: boolean
  playing: boolean
  statusText: string
  title: string | null
  loadErrorPicUrl: string
  progress: PlayerProgressState
  volume: number
  volumeMute: boolean
  playbackRate: number
  isPlayedStop: boolean
  dislikeIds: Set<string>
  playHistoryList: Koda.IPCPlayer.PlayHistoryListItem[]
}

const progressState: PlayerProgressState = {
  nowPlayTime: 0,
  maxPlayTime: 0,
  progress: 0,
  nowPlayTimeStr: '00:00',
  maxPlayTimeStr: '00:00',
}

let combinedCache: Koda.Player.PlayMusicInfo[] = []
let combinedUpNextRef: Koda.Player.PlayMusicInfo[] | null = null
let combinedItemsRef: Koda.Player.PlayMusicInfo[] | null = null

const createPlayInfoState = (initial?: Partial<Koda.Player.PlayInfo>): Koda.Player.PlayInfo => {
  const info: Omit<Koda.Player.PlayInfo, 'duration'> = {
    index: initial?.index ?? -1,
    listId: initial?.listId ?? '',
    historyIndex: initial?.historyIndex ?? -1,
    lastTrackId: initial?.lastTrackId ?? null,
    source: initial?.source ?? 'local',
    isLinkedList: initial?.isLinkedList ?? false,
  }
  // Single duration source of truth: `playInfo.duration` delegates to `progress.maxPlayTime`.
  return Object.defineProperty(info, 'duration', {
    enumerable: true,
    configurable: true,
    get() {
      return progressState.maxPlayTime
    },
    set(value: number) {
      progressState.maxPlayTime = Number.isFinite(value) ? value : 0
    },
  }) as Koda.Player.PlayInfo
}

export const playerState: InitState = {
  inited: false,
  musicInfo: {
    id: null,
    pic: undefined,
    lrc: null,
    tlrc: null,
    rlrc: null,
    awlrc: null,
    rawlrc: null,
    name: '',
    singer: '',
    album: '',
    collect: false,
  },
  playMusicInfo: null,
  playInfo: createPlayInfoState(),
  queueOrigin: null,
  currentItemId: null,
  lastMainItemId: null,
  upNext: [],
  items: [],
  get playList(): Koda.Player.PlayMusicInfo[] {
    if (combinedUpNextRef !== this.upNext || combinedItemsRef !== this.items) {
      combinedUpNextRef = this.upNext
      combinedItemsRef = this.items
      combinedCache = [...this.upNext, ...this.items]
    }
    return combinedCache
  },
  shuffleOrder: null,
  playerPlaying: false,
  playing: false,
  statusText: '',
  title: null,
  loadErrorPicUrl: '',
  progress: progressState,
  volume: 0,
  volumeMute: false,
  playbackRate: 1,
  isPlayedStop: false,
  dislikeIds: new Set(),
  playHistoryList: [],
}

export const invalidatePlayListCache = (): void => {
  combinedUpNextRef = null
  combinedItemsRef = null
}

export const replacePlayInfoObject = (next: Koda.Player.PlayInfo): void => {
  if (Number.isFinite(next.duration) && next.duration > 0) {
    progressState.maxPlayTime = next.duration
  }
  playerState.playInfo = createPlayInfoState(next)
}
