import type { PlatformId, TrackId } from './track'

export type SystemPlaylistId = 'default' | 'love' | 'last_played'

export interface PlaylistStats {
  readonly songCount: number
  readonly playCount: number
}

export type OnlinePlaylistSync =
  | {
      readonly sourceKind: 'songlist'
      readonly extensionId: string
      readonly platform: PlatformId
      readonly remoteId: string
      readonly autoSync: boolean
      readonly lastSyncedAt: number
    }
  | {
      readonly sourceKind: 'chart'
      readonly extensionId: string
      readonly platform: PlatformId
      readonly boardId: string
      readonly date?: string
      readonly autoSync: boolean
      readonly lastSyncedAt: number
    }

export interface SystemPlaylist {
  readonly id: SystemPlaylistId
  readonly kind: 'system'
  readonly name: string
  readonly stats: PlaylistStats
}

export interface UserPlaylist {
  readonly id: string
  readonly kind: 'user'
  readonly parentId: string | null
  readonly name: string
  readonly description: string
  readonly coverUrl: string | null
  readonly sortOrder: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly stats: PlaylistStats
}

export interface OnlinePlaylist {
  readonly id: string
  readonly kind: 'online'
  readonly parentId: string | null
  readonly name: string
  readonly description: string
  readonly coverUrl: string | null
  readonly sortOrder: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly stats: PlaylistStats
  readonly sync: OnlinePlaylistSync
}

export type Playlist = SystemPlaylist | UserPlaylist | OnlinePlaylist

export interface PlaylistTrackEntry {
  readonly playlistId: string
  readonly trackId: TrackId
  readonly position: number
  readonly addedAt: number
}

/** Sparse REAL ordering constants per #13 arbitration. */
export const SPARSE_POSITION_STEP = 1024.0
export const SPARSE_POSITION_REBALANCE_THRESHOLD = 1e-6

export const needsPositionRebalance = (prev: number | null | undefined, next: number | null | undefined): boolean => {
  if (prev == null || next == null) return false
  return Math.abs(next - prev) < SPARSE_POSITION_REBALANCE_THRESHOLD
}

export const computeInsertPosition = (
  prev: number | null | undefined,
  next: number | null | undefined
): { readonly position: number; readonly needsRebalance: boolean } => {
  if (prev == null && next == null) {
    return { position: SPARSE_POSITION_STEP, needsRebalance: false }
  }
  if (prev == null && next != null) {
    const candidate = next / 2
    const needsRebalance = !Number.isFinite(candidate) || Math.abs(next - candidate) < SPARSE_POSITION_REBALANCE_THRESHOLD
    return { position: candidate, needsRebalance }
  }
  if (prev != null && next == null) {
    return { position: prev + SPARSE_POSITION_STEP, needsRebalance: false }
  }
  const gap = Math.abs(next! - prev!)
  const mid = prev! + (next! - prev!) / 2
  const needsRebalance =
    gap < SPARSE_POSITION_REBALANCE_THRESHOLD ||
    mid === prev ||
    mid === next ||
    Math.abs(mid - prev!) < SPARSE_POSITION_REBALANCE_THRESHOLD ||
    Math.abs(next! - mid) < SPARSE_POSITION_REBALANCE_THRESHOLD
  return { position: mid, needsRebalance }
}

export const generateRebalancedPositions = (count: number, step: number = SPARSE_POSITION_STEP): number[] => {
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    out.push((i + 1) * step)
  }
  return out
}
