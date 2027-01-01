import { playerEvent } from './event'
import { playerState } from './state'

type PlayerMusicInfoKeys = keyof Koda.Player.MusicInfo
const musicInfoKeys: PlayerMusicInfoKeys[] = Object.keys(playerState.musicInfo) as PlayerMusicInfoKeys[]

export const setMusicInfo = (_musicInfo: Partial<Koda.Player.MusicInfo> | null) => {
  const nextInfo: Partial<Koda.Player.MusicInfo> = _musicInfo ?? {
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
  const changedInfo: Partial<Koda.Player.MusicInfo> = {}
  const target = playerState.musicInfo as unknown as Record<PlayerMusicInfoKeys, unknown>
  const out = changedInfo as unknown as Record<PlayerMusicInfoKeys, unknown>
  for (const key of musicInfoKeys) {
    const val = nextInfo[key]
    if (val !== undefined) {
      target[key] = val
      out[key] = val
    }
  }

  if (Object.keys(changedInfo).length === 0) return
  playerEvent.musicInfoChanged(changedInfo)
}

export const setPlaying = (playing: boolean) => {
  if (playerState.playing == playing) return
  playerState.playing = playing

  playerEvent.playStatusChanged(playing)
}

export const setPlayerPlaying = (playerPlaying: boolean) => {
  if (playerState.playerPlaying == playerPlaying) return
  playerState.playerPlaying = playerPlaying

  playerEvent.playerPlayStatusChanged(playerPlaying)
}

export const setStatusText = (statusText: string) => {
  playerState.statusText = statusText
  playerEvent.statusTextChanged(statusText)
}

export const setProgress = (progress: Koda.IPCPlayer.Progress) => {
  const oldProgress = { ...playerState.progress }

  playerState.progress.nowPlayTime = progress.nowPlayTime
  playerState.progress.nowPlayTimeStr = progress.nowPlayTimeStr
  playerState.progress.maxPlayTime = progress.maxPlayTime
  playerState.progress.maxPlayTimeStr = progress.maxPlayTimeStr
  playerState.progress.progress = progress.progress

  playerEvent.durationChanged({ ...playerState.progress })
  playerEvent.progressChanged({ ...playerState.progress }, oldProgress)
}

export const setLoadErrorPicUrl = (url: string) => {
  playerState.loadErrorPicUrl = url
}

export const setVolume = (volume: number) => {
  playerState.volume = volume
  playerEvent.volumeChanged(volume)
}

export const setVolumeMute = (mute: boolean) => {
  playerState.volumeMute = mute
  playerEvent.volumeMuteChanged(mute)
}

export const setPlaybackRate = (rate: number) => {
  if (playerState.playbackRate == rate) return
  playerState.playbackRate = rate
  playerEvent.playbackRateUpdated(rate)
}
