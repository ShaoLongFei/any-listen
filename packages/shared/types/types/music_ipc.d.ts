declare namespace AnyListen {
  namespace IPCMusic {
    // interface LyricInfoSave {
    //   id: string
    //   lyrics: AnyListen.Music.LyricInfo
    // }

    // interface MusicFileMeta {
    //   title: string
    //   artist: string | null
    //   album: string | null
    //   APIC: string | null
    //   lyrics: string | null
    // }

    // interface MusicUrlInfo {
    //   id: string
    //   url: string
    // }

    // interface MusicInfoOtherSourceSave {
    //   id: string
    //   list: MusicInfoOnline[]
    // }

    interface GetMusicUrlInfo {
      musicInfo: Music.MusicInfo
      isRefresh?: boolean
      quality?: string
      /** 预取/竞速链路追踪标识 */
      traceId?: string
      /** Skip saved per-track source preference for an explicit one-off switch */
      bypassPreference?: boolean
      // toggleSource?: boolean
    }
    interface MusicUrlInfo {
      url: string
      // toggleSource: boolean
      quality: string
      isFromCache: boolean
      /** 请求链路追踪标识 */
      traceId?: string
    }

    type TrackSourceCandidateStatus = 'ready' | 'cached' | 'preview_blocked' | 'unavailable'

    interface TrackSourceCandidate {
      platform: string
      musicId: string
      name: string
      singer: string
      albumName: string
      interval: string | null
      durationSec: number
      qualitys: string[]
      bestQuality: string | null
      latencyMs: number | null
      healthScore: number
      isCurrent: boolean
      isPreferred: boolean
      status: TrackSourceCandidateStatus
      musicInfo: Music.MusicInfoOnline
    }

    interface TrackSourcePreference {
      fingerprint: string
      platform: string
      musicId: string
      name: string
      singer: string
      albumName: string
      interval: string | null
      musicInfo?: Music.MusicInfoOnline
      updatedAt: number
    }

    interface TrackSourceCandidatesResult {
      fingerprint: string
      candidates: TrackSourceCandidate[]
      preference: TrackSourcePreference | null
    }

    interface SaveTrackSourcePreferenceParams {
      /** Original or normalized track info used to derive the track fingerprint */
      track: Pick<Music.MusicInfo, 'name' | 'singer'>
      /** Chosen candidate track to prioritize on future plays */
      candidate: Music.MusicInfoOnline
    }

    interface GetMusicPicInfo {
      musicInfo: Music.MusicInfo
      isRefresh?: boolean
      // toggleSource?: boolean
    }

    interface MusicPicInfo {
      url: string
      // toggleSource: boolean
      isFromCache: boolean
    }

    interface MusicLyricInfo {
      info: Music.LyricInfo
      // toggleSource: boolean
      isFromCache: boolean
    }

    type ServerActions = WarpPromiseRecord<{
      /** 获取歌曲链接 */
      getMusicUrl: (info: GetMusicUrlInfo) => MusicUrlInfo
      /** 获取歌曲链接缓存数量 */
      getMusicUrlCount: () => number
      /** 清理歌曲链接缓存 */
      clearMusicUrl: () => void
      /** 设置共享音频预取队列 */
      setAudioPrefetch: (owner: string, tracks: Music.MusicInfo[]) => Promise<void>
      /** 查询音频准备状态 */
      getAudioPreparation: (musicInfo: Music.MusicInfo) => Promise<'idle' | 'resolving' | 'buffering' | 'ready' | 'failed'>
      /** 获取已准备好的代理音频地址（不干扰当前播放统计） */
      getAudioPreparedUrl: (musicInfo: Music.MusicInfo) => Promise<string | null>
      /** 查询曲目跨平台候选音源列表 */
      listTrackSourceCandidates: (musicInfo: Music.MusicInfo) => TrackSourceCandidatesResult
      /** 查询曲目本地记忆的音源偏好 */
      getTrackSourcePreference: (musicInfo: Pick<Music.MusicInfo, 'name' | 'singer'>) => TrackSourcePreference | null
      /** 保存曲目本地音源偏好 */
      saveTrackSourcePreference: (params: SaveTrackSourcePreferenceParams) => TrackSourcePreference
      /** 清除曲目本地音源偏好 */
      clearTrackSourcePreference: (musicInfo: Pick<Music.MusicInfo, 'name' | 'singer'>) => boolean

      /** 获取歌曲链接 */
      getMusicPic: (info: GetMusicPicInfo) => MusicPicInfo

      /** 获取歌词 */
      getMusicLyric: (info: GetMusicPicInfo) => MusicLyricInfo
      /** 保存歌词 */
      setMusicLyric: (id: string, info: Music.LyricInfo) => void
      /** 删除歌词 */
      removeMusicLyric: (id: string) => void
      /** 获取歌词缓存数量 */
      getMusicLyricCount: () => number
      /** 清理歌词缓存 */
      clearMusicLyric: () => void
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WarpIPCHandlerActions<Socket, ServerActions>
  }
}
