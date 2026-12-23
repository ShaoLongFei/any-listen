export type RoamMode = 'default' | 'familiar' | 'explore' | 'seed'

export type RoamFeedbackType = 'complete' | 'skip_early' | 'skip_mid' | 'like' | 'dislike' | 'play_error'

export type RoamRouteKind = 'cooccur' | 'simi_song' | 'familiar' | 'artist_deep' | 'tag_explore' | 'cold_start'

export interface RoamTrackReason {
  route: RoamRouteKind
  label: string
  detail?: string
  sourcePlaylistId?: string
  tags?: string[]
  cooccurCount?: number
}

export interface RoamTrackItem {
  musicInfo: AnyListen.Music.MusicInfo
  reason: RoamTrackReason
  score: number
}

export interface RoamFeedbackEvent {
  fingerprint: string
  name: string
  singer: string
  musicId: string
  source: string
  event: RoamFeedbackType
  ratio: number
  ts: number
  tags?: string[]
}

export interface RoamTagWeight {
  score: number
  updatedAt: number
}

export interface RoamArtistAffinity {
  score: number
  updatedAt: number
  wyArtistId?: string
}

export interface RoamRecentEntry {
  fingerprint: string
  ts: number
}

export interface RoamProfileData {
  version: 1
  events: RoamFeedbackEvent[]
  tagWeights: Record<string, RoamTagWeight>
  artistAffinity: Record<string, RoamArtistAffinity>
  recentPlayed: RoamRecentEntry[]
  preferredColdTags: string[]
}

export interface RoamDislikeRule {
  name?: string | null
  singer?: string | null
}

export interface RoamPlayCountRow {
  name: string
  singer: string
  count: number
  time: number
  updatedAt?: number
  musicInfo?: AnyListen.Music.MusicInfo | null
}

export interface RoamSeedSnapshot {
  loveTracks: AnyListen.Music.MusicInfo[]
  libraryTracks: AnyListen.Music.MusicInfo[]
  playCounts: RoamPlayCountRow[]
  dislikeRules: RoamDislikeRule[]
  profile: RoamProfileData
}

export interface RoamProfileSummary {
  hasTasteHistory: boolean
  libraryCount: number
  playCountTotal: number
  roamListenCount: number
  topTags: string[]
  topArtists: string[]
  preferredColdTags: string[]
  starterTags: string[]
}

export interface RoamStartRequest {
  mode?: RoamMode
  seedTrack?: AnyListen.Music.MusicInfo | null
  coldStartTags?: string[]
}

export interface RoamBatchResponse {
  sessionId: string
  mode: RoamMode
  tracks: RoamTrackItem[]
  seedSummary: string
  pivoted?: boolean
  degraded?: boolean
}

export interface RoamNextBatchRequest {
  sessionId: string
  excludeFingerprints?: string[]
  batchSize?: number
}

export interface RoamFeedbackRequest {
  sessionId?: string
  musicInfo: AnyListen.Music.MusicInfo
  event: RoamFeedbackType
  listenedSeconds?: number
  durationSeconds?: number
  tags?: string[]
}

export interface RoamFeedbackResponse {
  shouldRefreshUpcoming: boolean
  consecutiveEarlySkips: number
}

export const STARTER_COLD_TAGS = [
  '华语',
  '粤语',
  '民谣',
  '欧美',
  '日语',
  '说唱',
  '摇滚',
  '轻音乐',
  '古风',
  '电子',
] as const

export const emptyRoamProfile = (): RoamProfileData => ({
  version: 1,
  events: [],
  tagWeights: {},
  artistAffinity: {},
  recentPlayed: [],
  preferredColdTags: [],
})
