import { generateId } from '@any-listen/common/common'
import { writable } from 'svelte/store'

interface Trace {
  id: string
  stages: Array<{ stage: string; ms: number }>
  gapMs: number | null
}
export const playbackTrace = writable<Trace | null>(null)
let current: Trace | null = null
let start = 0
let ended: number | null = null
let mediaAttached = false

export function beginTrace() {
  start = performance.now()
  mediaAttached = false
  current = { id: generateId(), stages: [{ stage: 'resolve', ms: 0 }], gapMs: null }
  playbackTrace.set(current)
  return current.id
}
export const isCurrentTrace = (id: string) => current?.id === id

export function markTrace(stage: string, id?: string) {
  if (!current || (id && current.id !== id)) return
  if (stage === 'url') mediaAttached = true
  if (!id && !mediaAttached) return
  const now = performance.now()
  if (stage === 'ended') ended = now
  if (stage === 'playing' && ended !== null) {
    current.gapMs = Math.round(now - ended)
    ended = null
  }
  if (current.stages.length >= 48) current.stages.splice(1, 1)
  current.stages.push({ stage, ms: Math.round(now - start) })
  playbackTrace.set({ ...current, stages: [...current.stages] })
}
export function resetTrace() {
  ended = null
  current = null
  playbackTrace.set(null)
}
