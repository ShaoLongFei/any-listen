import type {
  ContractLoopMode,
  ContractQueueBucket,
  ContractQueueOriginKind,
} from '@koda/common/generatedConstants'

import type { PlatformId, TrackId } from './track'

export type LoopMode = ContractLoopMode
export type QueueBucket = ContractQueueBucket
export type QueueOriginKind = ContractQueueOriginKind

export type PlaybackPhase = 'idle' | 'loading' | 'buffering' | 'playing' | 'paused' | 'ended' | 'error'

export type QueueOrigin =
  | {
      readonly kind: 'library'
      readonly playlistId: string
    }
  | {
      readonly kind: 'online_playlist'
      readonly platform: PlatformId
      readonly listId: string
      readonly name?: string
    }
  | {
      readonly kind: 'chart'
      readonly platform: PlatformId
      readonly boardId: string
      readonly date?: string
      readonly name?: string
    }
  | {
      readonly kind: 'search'
      readonly query: string
      readonly platform?: PlatformId | 'all'
    }
  | {
      readonly kind: 'roam'
      readonly sessionId: string
      readonly mode?: 'default' | 'familiar' | 'explore' | 'seed'
    }
  | {
      readonly kind: 'download'
      readonly scope: 'singles' | 'collection'
      readonly collectionId?: string | null
    }
  | {
      readonly kind: 'manual'
    }

export interface QueueItem {
  readonly itemId: string
  readonly trackId: TrackId
  readonly bucket: QueueBucket
  readonly position: number
  readonly origin?: QueueOrigin | null
  readonly addedAt: number
}

export interface PlayerStateSnapshot {
  readonly origin: QueueOrigin | null
  readonly currentItemId: string | null
  readonly currentTrackId: TrackId | null
  readonly upNext: readonly QueueItem[]
  readonly items: readonly QueueItem[]
  readonly shuffleOrder: readonly string[]
  readonly phase: PlaybackPhase
  readonly desiredPlaying: boolean
  readonly loopMode: LoopMode
  readonly positionMs: number
  readonly durationMs: number
  readonly playbackRate: number
  readonly lyricOffsetMs: number
  readonly volume: number
  readonly muted: boolean
  readonly isLinkedList: boolean
  readonly historyIndex: number
  readonly lastTrackId: TrackId | null
}
