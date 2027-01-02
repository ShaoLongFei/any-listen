import { setTimeout as delay } from 'node:timers/promises'

type Track = Koda.Music.MusicInfo
type Status = 'idle' | 'resolving' | 'buffering' | 'ready' | 'failed'
export type AudioResolveStage = 'primary' | 'alternatives' | 'buffering'

export interface PrepareRequest {
  scope: string
  musicInfo: Track
  quality: string
  signal: AbortSignal
  traceId?: string
  /** True when actively requested by foreground playback (enables urgent hedged quality racing). */
  urgent?: boolean
  /** True when explicitly refreshing playback URL (bypasses cached winner). */
  refresh?: boolean
  onStage?: (stage: AudioResolveStage) => void
  throttle: (bytes: number) => Promise<void>
}
export interface PreparedAudio {
  url: string
  quality: string
  completed: Promise<void>
  isFromCache?: boolean
  isAvailable?: () => boolean
}
type Resolve = (request: PrepareRequest) => Promise<PreparedAudio>
interface Task {
  scope: string
  members: Set<string>
  track: Track
  quality: string
  owners: Map<string, number>
  controller: AbortController
  status: Status
  foreground: Set<string>
  foregroundRefs: number
  retainsGrace?: boolean
  dropTimer?: ReturnType<typeof setTimeout>
  result?: Promise<PreparedAudio>
  media?: PreparedAudio
}
const scopedKey = (scope: string, track: Track, quality: string) =>
  JSON.stringify([scope, track.meta.source, track.meta.musicId, track.id, quality])
const priority = (task: Task) => Math.min(...task.owners.values())
const ownerPriority = (owner: string) => {
  if (owner === 'queue') return 0
  if (owner === 'playlist' || owner.startsWith('playlist:chart-featured:') || owner.startsWith('playlist:discover-hero')) return 1
  if (owner.startsWith('playlist')) return 2
  return 3
}

export const createAudioScheduler = (resolve: Resolve, bytesPerSecond = 32 * 1024 * 1024, keyOf = scopedKey,
  observePlayback?: (cache: 'cold' | 'partial' | 'warm', predicted: boolean, traceId?: string) => void,
  graceMs = 0) => {
  const tasks = new Map<string, Task>()
  let background = 0
  let nextByteAt = 0
  const create = (scope: string, track: Track, quality: string): Task => {
    const task: Task = { scope, track, quality, owners: new Map(), controller: new AbortController(), status: 'idle', members: new Set([scope]), foreground: new Set(), foregroundRefs: 0 }
    tasks.set(keyOf(scope, track, quality), task)
    return task
  }
  const clearDropTimer = (task: Task) => {
    if (!task.dropTimer) return
    clearTimeout(task.dropTimer)
    task.dropTimer = undefined
  }
  const pump = () => {
    while (background < 6) {
      const next = [...tasks.values()].filter((task) => !task.result && task.owners.size).sort((a, b) => priority(a) - priority(b))[0]
      if (!next) break
      void start(next).catch(() => {})
    }
  }
  const start = (task: Task, traceId?: string, refresh = false, onStage?: (stage: AudioResolveStage) => void): Promise<PreparedAudio> => {
    if (task.result) return task.result
    const counted = !task.foreground.size
    if (counted) background++
    task.status = 'resolving'
    const signal = task.controller.signal
    task.result = Promise.resolve().then(() => resolve({ scope: task.scope, musicInfo: task.track, quality: task.quality, signal, traceId, urgent: task.foreground.size > 0, refresh, onStage,
      async throttle(bytes) {
        signal.throwIfAborted()
        if (task.foreground.size || !bytes) return
        const now = Date.now()
        nextByteAt = Math.max(now, nextByteAt) + bytes * 1000 / bytesPerSecond
        await delay(nextByteAt - now, undefined, { signal })
      },
    })).then((media) => {
      task.media = media
      task.status = 'buffering'
      return media
    })
    void task.result.then(async (media) => media.completed).then(() => { task.status = 'ready' }, () => { task.status = 'failed' }).finally(() => {
      if (counted) background--
      pump()
    })
    return task.result
  }
  const drop = (key: string, task: Task) => {
    clearDropTimer(task)
    if (task.status !== 'ready' && task.status !== 'failed') task.controller.abort()
    if (tasks.get(key) === task) tasks.delete(key)
  }
  const tidy = (key: string, task: Task, scope: string, immediate = false) => {
    if (!task.foreground.has(scope) && ![...task.owners.keys()].some(owner => owner.startsWith(`${scope}\0`))) task.members.delete(scope)
    if (task.members.size || task.foregroundRefs) return
    if (!immediate && graceMs > 0 && task.retainsGrace && (task.status === 'buffering' || task.status === 'resolving')) {
      if (!task.dropTimer) {
        task.dropTimer = setTimeout(() => {
          task.dropTimer = undefined
          if (tasks.get(key) === task && !task.members.size && !task.foregroundRefs) drop(key, task)
        }, graceMs)
        task.dropTimer.unref?.()
      }
      return
    }
    drop(key, task)
  }
  return {
    set(scope: string, owner: string, tracks: Track[], quality: string) {
      if (!/^(queue|(?:playlist|chart)(?::.{1,256})?)$/.test(owner)) return
      const selected = new Set<string>()
      for (const [i, track] of tracks.slice(0, 40).entries()) {
        if (!track?.meta) continue
        const key = keyOf(scope, track, quality)
        selected.add(key)
        const task = tasks.get(key) ?? create(scope, track, quality)
        if (owner !== 'queue') task.retainsGrace = true
        clearDropTimer(task)
        task.members.add(scope)
        task.owners.set(`${scope}\0${owner}`, ownerPriority(owner) * 100 + i)
      }
      for (const [key, task] of tasks) {
        if (!task.members.has(scope) || selected.has(key)) continue
        task.owners.delete(`${scope}\0${owner}`)
        // The queue normally advances before the player finishes reading the current song.
        tidy(key, task, scope)
      }
      queueMicrotask(pump)
    },
    status(scope: string, track: Track, quality: string): Status {
      const task = tasks.get(keyOf(scope, track, quality))
      if (!task?.members.has(scope)) return 'idle'
      if (task?.media?.isAvailable && !task.media.isAvailable()) return 'idle'
      return task?.status ?? 'idle'
    },
    peek(scope: string, track: Track, quality: string): string | null {
      const task = tasks.get(keyOf(scope, track, quality))
      if (!task?.members.has(scope)) return null
      if (task.status !== 'ready' && task.status !== 'buffering') return null
      if (task.media?.isAvailable && !task.media.isAvailable()) return null
      if (task.status === 'buffering') {
        // The client has claimed this streaming URL for prewarm/handoff; retain across brief queue shifts.
        task.retainsGrace = true
      }
      return task.media?.url ?? null
    },
    /**
     * Synchronously pin an existing in-progress task while async pre-checks (e.g. local download DB lookup)
     * run before `play()`, preventing a concurrent `set('queue', ...)` from aborting the active stream.
     */
    pin(scope: string, track: Track, quality: string): () => void {
      const key = keyOf(scope, track, quality)
      const task = tasks.get(key)
      if (!task) return () => {}
      clearDropTimer(task)
      task.members.add(scope)
      task.foregroundRefs++
      let released = false
      return () => {
        if (released) return
        released = true
        task.foregroundRefs = Math.max(0, task.foregroundRefs - 1)
        tidy(key, task, scope)
      }
    },
    async play(scope: string, track: Track, quality: string, traceId?: string, refresh = false, onStage?: (stage: AudioResolveStage) => void) {
      const key = keyOf(scope, track, quality)
      let task = tasks.get(key)
      if (task && (refresh || task.status === 'failed' || (task.media?.isAvailable && !task.media.isAvailable()))) {
        drop(key, task)
        task = undefined
      }
      for (const [otherKey, other] of tasks) {
        if (otherKey === key || !other.foreground.delete(scope)) continue
        tidy(otherKey, other, scope)
      }
      task ??= create(scope, track, quality)
      clearDropTimer(task)
      const isFromCache = task.status === 'ready'
      const partial = task.status === 'buffering'
      const predicted = task.owners.size > 0 && (isFromCache || partial)
      task.members.add(scope)
      task.foreground.add(scope)
      task.foregroundRefs++
      try {
        const media = await start(task, traceId, refresh, onStage)
        observePlayback?.(isFromCache || media.isFromCache ? 'warm' : partial ? 'partial' : 'cold', predicted, traceId)
        return { url: media.url, quality: media.quality, isFromCache: isFromCache || media.isFromCache === true, traceId }
      } finally {
        task.foregroundRefs = Math.max(0, task.foregroundRefs - 1)
        tidy(key, task, scope)
      }
    },
    release(scope: string) {
      // Remove prefetch owners; keep an active foreground playback alive until its promise settles.
      for (const [key, task] of tasks) {
        if (!task.members.has(scope)) continue
        for (const owner of task.owners.keys()) if (owner.startsWith(`${scope}\0`)) task.owners.delete(owner)
        task.foreground.delete(scope)
        tidy(key, task, scope, true)
      }
    },
    clear() {
      for (const [key, task] of [...tasks.entries()]) {
        if (task.foregroundRefs > 0) continue
        drop(key, task)
      }
    },
  }
}
