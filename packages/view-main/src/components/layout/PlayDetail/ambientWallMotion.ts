export interface AmbientWallSlot {
  key: string
  comment: AnyListen.Resource.MusicCommentItem
  baseX: number
  baseY: number
}

export interface AmbientWallLayout {
  slots: AmbientWallSlot[]
  fieldW: number
  fieldH: number
  padX: number
  padY: number
}

export interface AmbientWallMotionState {
  offsetX: number
  offsetY: number
  speedFactor: number
}

export interface AmbientWallMotionConfig {
  /** Horizontal drift velocity in px/sec (> 0 moves left -> right). */
  vx: number
  /** Vertical drift velocity in px/sec (< 0 moves bottom -> top). */
  vy: number
  /** Exponential damping rate for smooth stop/resume transitions. */
  damping: number
}

export const DEFAULT_MOTION_CONFIG: AmbientWallMotionConfig = {
  vx: 13.5,
  vy: -7.8,
  damping: 7.5,
}

export const DEFAULT_ENTER_DWELL_MS = 280
export const DEFAULT_LEAVE_GRACE_MS = 160

const COL_STEP = 360
const ROW_STEP = 205
const PAD_X = 270
const PAD_Y = 195

/** Deterministic lightweight pseudo-random offset in [-1, 1] for organic editorial rhythm. */
const jitterUnit = (seed: number): number => {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return (s - Math.floor(s)) * 2 - 1
}

export const buildWallLayout = (
  comments: AnyListen.Resource.MusicCommentItem[],
  width: number,
  height: number
): AmbientWallLayout => {
  if (!comments.length || width <= 0 || height <= 0) {
    return { slots: [], fieldW: 0, fieldH: 0, padX: PAD_X, padY: PAD_Y }
  }

  const usable = comments.slice(0, 50)
  let cols = Math.max(3, Math.ceil((width + PAD_X) / COL_STEP))
  let rows = Math.max(3, Math.ceil((height + PAD_Y) / ROW_STEP))
  while (cols * rows < usable.length) {
    if (cols * COL_STEP <= rows * ROW_STEP) {
      cols++
    } else {
      rows++
    }
  }
  const fieldW = cols * COL_STEP
  const fieldH = rows * ROW_STEP

  const slots: AmbientWallSlot[] = []
  let idx = 0
  for (let row = 0; row < rows; row++) {
    const staggerX = row % 2 === 1 ? COL_STEP * 0.5 : 0
    for (let col = 0; col < cols; col++) {
      const comment = usable[idx % usable.length]
      const jx = jitterUnit(row * 31 + col * 17 + 1) * 26
      const jy = jitterUnit(row * 47 + col * 13 + 7) * 18
      slots.push({
        key: `${row}-${col}-${comment.id}`,
        comment,
        baseX: col * COL_STEP + staggerX + jx,
        baseY: row * ROW_STEP + jy,
      })
      idx++
    }
  }

  return { slots, fieldW, fieldH, padX: PAD_X, padY: PAD_Y }
}

const positiveMod = (value: number, modulus: number): number => {
  if (modulus <= 0) return 0
  return ((value % modulus) + modulus) % modulus
}

export const stepWallMotion = (
  state: AmbientWallMotionState,
  dtSec: number,
  paused: boolean,
  config: AmbientWallMotionConfig = DEFAULT_MOTION_CONFIG
): AmbientWallMotionState => {
  const clampedDt = Math.max(0, Math.min(dtSec, 0.1))
  const targetSpeed = paused ? 0 : 1
  const blend = Math.min(1, clampedDt * config.damping)
  let nextSpeed = state.speedFactor + (targetSpeed - state.speedFactor) * blend
  if (paused && nextSpeed < 0.005) nextSpeed = 0
  if (!paused && nextSpeed > 0.995) nextSpeed = 1

  return {
    offsetX: state.offsetX + config.vx * clampedDt * nextSpeed,
    offsetY: state.offsetY + config.vy * clampedDt * nextSpeed,
    speedFactor: nextSpeed,
  }
}

export const computeWrappedPosition = (
  slot: Pick<AmbientWallSlot, 'baseX' | 'baseY'>,
  offsetX: number,
  offsetY: number,
  fieldW: number,
  fieldH: number,
  padX = PAD_X,
  padY = PAD_Y
): { x: number; y: number } => {
  return {
    x: positiveMod(slot.baseX + offsetX + padX, fieldW) - padX,
    y: positiveMod(slot.baseY + offsetY + padY, fieldH) - padY,
  }
}

export interface DwellControllerOptions {
  enterDelayMs?: number
  leaveDelayMs?: number
  onChange: (activeKey: string | null) => void
  schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  cancel?: (id: ReturnType<typeof setTimeout>) => void
}

export interface DwellController {
  enter: (key: string) => void
  leave: (key: string) => void
  /** Leave whichever card is currently pending or active (honoring leave grace). */
  leaveAll: () => void
  /** Immediately deactivate without waiting for leave grace (e.g. wheel/drag/blur). */
  clear: () => void
  getActiveKey: () => string | null
  destroy: () => void
}

export interface HitRect {
  key: string
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Find the topmost card containing pointer coordinates (x, y).
 * Iterates in reverse DOM order so later-painted cards win ties.
 */
export const findHitCardKey = (rects: readonly HitRect[], x: number, y: number): string | null => {
  for (let i = rects.length - 1; i >= 0; i--) {
    const r = rects[i]
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
      return r.key
    }
  }
  return null
}

/**
 * Hover-intent dwell state machine:
 * - Fast mouse sweeps across a card (< enterDelayMs) never pause or highlight.
 * - Dwelling >= enterDelayMs activates the card and pauses the wall smoothly.
 * - Moving directly from one active card to another keeps the wall paused without jitter.
 * - Leaving waits leaveDelayMs before resuming drift.
 */
export const createDwellController = ({
  enterDelayMs = DEFAULT_ENTER_DWELL_MS,
  leaveDelayMs = DEFAULT_LEAVE_GRACE_MS,
  onChange,
  schedule = (fn, ms) => setTimeout(fn, ms),
  cancel = (id) => clearTimeout(id),
}: DwellControllerOptions): DwellController => {
  let activeKey: string | null = null
  let pendingEnterKey: string | null = null
  let enterTimer: ReturnType<typeof setTimeout> | null = null
  let leaveTimer: ReturnType<typeof setTimeout> | null = null

  const clearEnter = () => {
    if (enterTimer != null) {
      cancel(enterTimer)
      enterTimer = null
    }
    pendingEnterKey = null
  }

  const clearLeave = () => {
    if (leaveTimer != null) {
      cancel(leaveTimer)
      leaveTimer = null
    }
  }

  const setActive = (next: string | null) => {
    if (activeKey === next) return
    activeKey = next
    onChange(activeKey)
  }

  return {
    enter(key: string) {
      clearLeave()
      if (activeKey === key) {
        clearEnter()
        return
      }
      // Already dwelling/paused on another card: hand off seamlessly to the new card
      if (activeKey !== null) {
        clearEnter()
        setActive(key)
        return
      }
      if (pendingEnterKey === key) return
      clearEnter()
      pendingEnterKey = key
      enterTimer = schedule(() => {
        enterTimer = null
        pendingEnterKey = null
        setActive(key)
      }, enterDelayMs)
    },

    leave(key: string) {
      if (pendingEnterKey === key) {
        clearEnter()
      }
      if (activeKey !== key) return
      clearLeave()
      leaveTimer = schedule(() => {
        leaveTimer = null
        if (activeKey === key) {
          setActive(null)
        }
      }, leaveDelayMs)
    },

    leaveAll() {
      clearEnter()
      if (activeKey === null) return
      const leavingKey = activeKey
      clearLeave()
      leaveTimer = schedule(() => {
        leaveTimer = null
        if (activeKey === leavingKey) {
          setActive(null)
        }
      }, leaveDelayMs)
    },

    clear() {
      clearEnter()
      clearLeave()
      setActive(null)
    },

    getActiveKey() {
      return activeKey
    },

    destroy() {
      clearEnter()
      clearLeave()
      activeKey = null
    },
  }
}
