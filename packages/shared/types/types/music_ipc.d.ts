declare namespace Koda {
  namespace IPCMusic {
    type AudioResolveStage = 'primary' | 'alternatives' | 'buffering'

    interface GetMusicUrlInfo {
      musicInfo: Music.MusicInfo
      isRefresh?: boolean
      quality?: Music.Quality
      /** 预取/竞速链路追踪标识 */
      traceId?: string
    }
    interface MusicUrlInfo {
      url: string
      quality: Music.Quality
      isFromCache: boolean
      /** 请求链路追踪标识 */
      traceId?: string
    }

    interface GetMusicPicInfo {
      musicInfo: Music.MusicInfo
      isRefresh?: boolean
    }

    interface MusicPicInfo {
      url: string
      isFromCache: boolean
    }

    interface GetMusicLyricInfo {
      musicInfo: Music.MusicInfo
      isRefresh?: boolean
    }

    interface MusicLyricInfo {
      info: Music.LyricInfo
      isFromCache: boolean
    }

    type ServerActions = WrapPromiseRecord<{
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

      /** 获取歌曲封面 */
      getMusicPic: (info: GetMusicPicInfo) => MusicPicInfo

      /** 获取歌词 */
      getMusicLyric: (info: GetMusicLyricInfo) => MusicLyricInfo
      /** 保存歌词 */
      setMusicLyric: (id: string, info: Music.LyricInfo) => void
      /** 删除歌词 */
      removeMusicLyric: (id: string) => void
      /** 获取歌词缓存数量 */
      getMusicLyricCount: () => number
      /** 清理歌词缓存 */
      clearMusicLyric: () => void
    }>
    type ServerIPCActions<Socket = undefined> = IPC.WrapIPCHandlerActions<Socket, ServerActions>
  }
}
