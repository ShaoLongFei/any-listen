declare namespace AnyListen {
  namespace IPCPlayer {
    type ActionPlayer =
      | IPCAction<'prev'>
      | IPCAction<'next'>
      | IPCAction<'pause'>
      | IPCAction<'stop'>
      | IPCAction<'play'>
      | IPCAction<'toggle'>
      | IPCAction<'skip', string>
      | IPCAction<'seek', number>
      | IPCAction<'volume', number>
      | IPCAction<'volumeMute', boolean>
      | IPCAction<'playbackRate', number>
      | IPCAction<'lyricOffset', number>
      | IPCAction<'collectStatus', boolean>
      | IPCAction<'dislike'>

    interface PlayerActionSet {
      listId: string | null
      list: Player.PlayMusicInfo[]
      source: Player.SourceType
      isSync?: boolean
    }
    interface PlayerActionAdd {
      musics: Player.PlayMusicInfo[]
      pos: number
    }
    type PlayerActionUpdate = Player.PlayMusicInfo[]
    type PlayerActionRemove = string[]
    type PlayerActionPlayed = string[]
    type PlayerActionUnplayed = string[]
    interface PlayerActionPosUpdate {
      musics: string[]
      pos: number
    }
    type PlayListAction =
      | IPCAction<'set', PlayerActionSet>
      | IPCAction<'add', PlayerActionAdd>
      | IPCAction<'remove', PlayerActionRemove>
      | IPCAction<'update', PlayerActionUpdate>
      | IPCAction<'played', PlayerActionPlayed>
      | IPCAction<'unplayed', PlayerActionUnplayed>
      | IPCAction<'unplayedAll'>
      | IPCAction<'posUpdate', PlayerActionPosUpdate>

    interface PlayHistoryListItem {
      id: string
      time: number
    }
    type PlayHistoryListActionSet = PlayHistoryListItem[]
    type PlayHistoryListActionAdd = PlayHistoryListItem[]
    type PlayHistoryListActionRemove = number[]
    type PlayHistoryListAction =
      | IPCAction<'setList', PlayHistoryListActionSet>
      | IPCAction<'addList', PlayHistoryListActionAdd>
      | IPCAction<'removeIdx', number[]>

    interface Progress {
      nowPlayTime: number
      maxPlayTime: number
      progress: number
      nowPlayTimeStr: string
      maxPlayTimeStr: string
    }

    type PlayerStatus = 'playing' | 'paused' | 'stopped' | 'loading' | 'buffering' | 'ended' | 'error'

    /** 播放器实时状态 / 用户期望的播放状态 */
    type Status = [PlayerStatus, boolean]
    type PlayerEvent =
      | IPCAction<'musicChanged', { index: number; historyIndex: number; lastTrackId?: string | null }>
      | IPCAction<'musicInfoUpdated', Partial<Player.MusicInfo>>
      | IPCAction<'playInfoUpdated', Partial<Player.PlayInfo>>
      | IPCAction<'progress', Progress>
      | IPCAction<'playbackRate', number>
      | IPCAction<'status', Status>
      | IPCAction<'statusText', string>
      | IPCAction<'lyricText', string>
      | IPCAction<'picUpdated', string | null>
      | IPCAction<'lyricUpdated', Music.LyricInfo>
      | IPCAction<'lyricOffsetUpdated', number>

    interface SavedPlayInfo {
      time: number
      maxTime: number
      index: number
      historyIndex: number
      lastTrackId: string | null
      isLinkedList: boolean
    }
    interface PlayInfo {
      info: SavedPlayInfo
      list: Player.PlayMusicInfo[]
      listId: string | null
      source: Player.SourceType
      historyList: PlayHistoryListItem[]
      isCollect: boolean
    }

    interface MonthlyTrackStat {
      name: string
      singer: string
      count: number
      seconds: number
      musicInfo?: Music.MusicInfo | null
    }
    interface MonthlyArtistStat {
      singer: string
      count: number
      seconds: number
    }
    interface MonthlyReport {
      month: string
      totalPlays: number
      totalSeconds: number
      topTracks: MonthlyTrackStat[]
      topArtists: MonthlyArtistStat[]
    }

    type ServerActions = WarpPromiseRecord<{
      /** 获取播放信息 */
      getPlayInfo: () => PlayInfo
      /** 歌曲播放事件 */
      playerEvent: (event: PlayerEvent) => void
      playListAction: (action: PlayListAction) => void
      playHistoryListAction: (action: PlayHistoryListAction) => void
      /** 记录单次有效播放统计（按月聚合） */
      recordPlayStat: (data: { musicInfo: Music.MusicInfo; seconds: number; month?: string }) => void
      /** 获取月度收听报告 */
      getMonthlyReport: (month?: string) => MonthlyReport
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ServerActions>

    type ClientActions = WarpPromiseRecord<{
      /** 播放器操作 */
      playerAction: (action: ActionPlayer) => void
      playListAction: (action: PlayListAction) => void
      playHistoryListAction: (action: PlayHistoryListAction) => void
    }>
    type ClientIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ClientActions>
  }
}
