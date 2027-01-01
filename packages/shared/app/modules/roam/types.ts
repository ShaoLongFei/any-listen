export type RoamMode = Koda.IPCPlayer.RoamMode

export type RoamFeedbackType = Koda.IPCPlayer.RoamFeedbackType

export type RoamRouteKind = Koda.IPCPlayer.RoamRouteKind

export type RoamTrackReason = Koda.IPCPlayer.RoamTrackReason

export type RoamTrackItem = Koda.IPCPlayer.RoamTrackItem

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
  musicInfo?: Koda.Music.MusicInfo | null
}

export interface RoamSeedSnapshot {
  loveTracks: Koda.Music.MusicInfo[]
  libraryTracks: Koda.Music.MusicInfo[]
  playCounts: RoamPlayCountRow[]
  dislikeRules: RoamDislikeRule[]
  profile: RoamProfileData
}

export type RoamProfileSummary = Koda.IPCPlayer.RoamProfileSummary

export type RoamStartRequest = Koda.IPCPlayer.RoamStartRequest

export type RoamBatchResponse = Koda.IPCPlayer.RoamBatchResponse

export type RoamNextBatchRequest = Koda.IPCPlayer.RoamNextBatchRequest

export type RoamFeedbackRequest = Koda.IPCPlayer.RoamFeedbackRequest

export type RoamFeedbackResponse = Koda.IPCPlayer.RoamFeedbackResponse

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
