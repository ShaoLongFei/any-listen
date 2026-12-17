import { writable } from 'svelte/store'

import { onDesconnected, onRelease } from '@/modules/app/shared'
import { settingEvent } from '@/modules/setting/store/event'
import { settingState } from '@/modules/setting/store/state'
import { getAudioPreparation, setAudioPrefetch } from '@/shared/ipc/music'

import { playerEvent } from './store/event'
import { playerState } from './store/state'
import { planSuccessors, type Successor } from './store/successors'

type Track = AnyListen.Music.MusicInfo
type Status = 'idle' | 'resolving' | 'buffering' | 'ready' | 'failed'
export const nextPreparation = writable<{ track: Track | null; status: Status }>({ track: null, status: 'idle' })
export { playbackTrace } from './trace'

// Each owner has ordered replacements; a late release must never cancel a newer page/queue.
const pendingWrites = new Map<string, Promise<void>>()
function publish(owner: string, tracks: Track[]) {
  const write = (pendingWrites.get(owner) ?? Promise.resolve()).then(() => setAudioPrefetch(owner, tracks)).catch(() => {})
  pendingWrites.set(owner, write)
  void write.then(() => {
    if (pendingWrites.get(owner) === write) pendingWrites.delete(owner)
  })
}
export function claimTopTracks(owner: string, tracks: Track[], limit = 3) {
  if (!settingState.setting['player.audioPrefetch']) return
  const targets = tracks.filter((track) => track && !track.isLocal).slice(0, limit)
  if (!targets.length) return
  publish(owner, targets)
  return () => publish(owner, [])
}

export function claimFirstTrack(owner: string, track: Track | undefined) {
  if (!track) return
  return claimTopTracks(owner, [track], 1)
}

export function claimListPreviews<T>(
  owner: string,
  items: T[],
  fetchTracks: (item: T) => Promise<Track[]>,
  options: { limit?: number; concurrency?: number } = {}
) {
  if (!settingState.setting['player.audioPrefetch'] || !items.length) return
  let active = true
  let release: (() => void) | undefined
  const collected: Track[] = []
  const maxTracks = options.limit ?? items.length
  const concurrency = Math.min(options.concurrency ?? 4, items.length)
  let cursor = 0

  const worker = async () => {
    while (active && cursor < items.length) {
      const item = items[cursor++]
      const tracks = await fetchTracks(item).catch(() => [])
      if (!active) return
      const first = tracks[0]
      if (first && !first.isLocal && !collected.some((t) => t.id === first.id)) {
        collected.push(first)
        release = claimTopTracks(owner, collected, maxTracks)
      }
    }
  }

  for (let i = 0; i < concurrency; i++) void worker()

  return () => {
    active = false
    release?.()
  }
}

const QUEUE_PREFETCH_LOOKAHEAD = 15
let reserved: Successor[] = []
let anchor: string | undefined
let mode: AnyListen.AppSetting['player.togglePlayMethod'] | undefined
function plan() {
  const nextMode = settingState.setting['player.togglePlayMethod']
  const current = playerState.playMusicInfo?.itemId
  if (mode !== nextMode || anchor !== current) reserved = []
  mode = nextMode
  anchor = current
  return (reserved = planSuccessors(playerState, nextMode, reserved, QUEUE_PREFETCH_LOOKAHEAD))
}
export function consumeRandomSuccessor() {
  const next = plan().shift()
  if (next) anchor = next.info.itemId
  return next
}

export function initQueuePreparation() {
  let active = false
  let queued = false
  let lastKey = ''
  let pollTimer: number | undefined
  let observed: Track | null = null
  let generation = 0
  function observe(track: Track | null) {
    if (observed?.id === track?.id) return
    observed = track
    const rev = ++generation
    clearTimeout(pollTimer)
    nextPreparation.set({ track, status: 'idle' })
    if (!track || track.isLocal) return
    const poll = async () => {
      const status: Status = await getAudioPreparation(track).catch(() => 'idle' as const)
      if (!active || rev !== generation) return
      nextPreparation.set({ track, status })
      pollTimer = window.setTimeout(
        () => {
          void poll()
        },
        status === 'ready' || status === 'failed' ? 5000 : 1200
      )
    }
    void poll()
  }
  function update() {
    if (queued || !active) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!active) return
      const enabled = settingState.setting['player.audioPrefetch'] && playerState.playing
      const steps = enabled ? plan() : []
      if (!enabled) reserved = []
      const tracks = steps.map((s) => s.info.musicInfo)
      const key = tracks.length ? JSON.stringify([settingState.setting['player.playQuality'], ...tracks.map((t) => t.id)]) : ''
      if (key !== lastKey) {
        lastKey = key
        publish('queue', tracks)
      }
      observe(tracks[0] ?? null)
    })
  }
  playerEvent.on('playListChanged', update)
  playerEvent.on('playStatusChanged', update)
  playerEvent.on('playInfoChanged', update)
  playerEvent.on('preparationChanged', update)
  playerEvent.on('playHistoryListChanged', update)
  settingEvent.on('updated', update)
  settingEvent.on('inited', () => {
    active = true
    update()
  })
  function reset() {
    active = false
    reserved = []
    observe(null)
    if (lastKey) publish('queue', [])
    lastKey = ''
  }
  onRelease(reset)
  onDesconnected(reset)
}
