import { playerState } from '@/modules/player/store/state'
import { switchCurrentTrackSource } from '@/modules/player/store/actions'
import {
  clearTrackSourcePreference,
  listTrackSourceCandidates,
} from '@/shared/ipc/music'

export const QUALITY_DISPLAY_MAP: Record<string, string> = {
  '128k': '128k',
  '192k': '192k',
  '320k': '320k',
  wav: 'WAV',
  flac: 'FLAC',
  flac24bit: 'Hi-Res',
  dolby: 'Dolby',
  master: 'Master',
}

export const formatQualityShort = (quality?: string | null): string => {
  if (!quality) return ''
  return QUALITY_DISPLAY_MAP[quality] ?? quality.toUpperCase()
}

export type PlatformI18nKey =
  | 'source_switcher.platform_wy'
  | 'source_switcher.platform_tx'
  | 'source_switcher.platform_kg'
  | 'source_switcher.platform_kw'
  | 'source_switcher.platform_mg'

export const getPlatformI18nKey = (platform: string): PlatformI18nKey | null => {
  switch (platform) {
    case 'wy':
      return 'source_switcher.platform_wy'
    case 'tx':
      return 'source_switcher.platform_tx'
    case 'kg':
      return 'source_switcher.platform_kg'
    case 'kw':
      return 'source_switcher.platform_kw'
    case 'mg':
      return 'source_switcher.platform_mg'
    default:
      return null
  }
}

class SourceSwitcherState {
  visible = $state(false)
  loading = $state(false)
  switchingKey = $state<string | null>(null)
  error = $state<string | null>(null)
  rememberPreference = $state(true)
  track = $state<AnyListen.Music.MusicInfoOnline | null>(null)
  candidates = $state<AnyListen.IPCMusic.TrackSourceCandidate[]>([])
  preference = $state<AnyListen.IPCMusic.TrackSourcePreference | null>(null)

  private scanSeq = 0

  async open(targetTrack?: AnyListen.Music.MusicInfoOnline | null): Promise<void> {
    const resolvedTrack = targetTrack ?? playerState.playMusicInfo?.musicInfo ?? null
    if (!resolvedTrack) return
    this.track = resolvedTrack
    this.visible = true
    await this.scan(resolvedTrack)
  }

  close(): void {
    this.visible = false
    this.switchingKey = null
  }

  async refresh(): Promise<void> {
    const current = playerState.playMusicInfo?.musicInfo ?? this.track
    if (!current) return
    this.track = current
    await this.scan(current)
  }

  private async scan(targetTrack: AnyListen.Music.MusicInfoOnline): Promise<void> {
    const seq = ++this.scanSeq
    this.loading = true
    this.error = null
    try {
      const result = await listTrackSourceCandidates(targetTrack)
      if (seq !== this.scanSeq) return
      this.candidates = result.candidates
      this.preference = result.preference
    } catch (err) {
      if (seq !== this.scanSeq) return
      this.error = err instanceof Error ? err.message : String(err)
    } finally {
      if (seq === this.scanSeq) {
        this.loading = false
      }
    }
  }

  async selectCandidate(candidate: AnyListen.IPCMusic.TrackSourceCandidate): Promise<void> {
    if (candidate.status === 'unavailable' || candidate.isCurrent) return
    const key = `${candidate.platform}:${candidate.musicId}`
    this.switchingKey = key
    try {
      await switchCurrentTrackSource(candidate.musicInfo, {
        rememberPreference: this.rememberPreference,
      })
      this.track = candidate.musicInfo
      this.visible = false
    } finally {
      this.switchingKey = null
    }
  }

  async clearSavedPreference(): Promise<void> {
    const current = this.track ?? playerState.playMusicInfo?.musicInfo
    if (!current) return
    const cleared = await clearTrackSourcePreference({
      name: current.name,
      singer: current.singer,
    }).catch(() => false)
    if (cleared) {
      this.preference = null
      this.candidates = this.candidates.map((c) => ({ ...c, isPreferred: false }))
    }
  }
}

export const sourceSwitcher = new SourceSwitcherState()
