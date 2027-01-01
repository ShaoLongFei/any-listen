type ItemLike = Pick<Koda.Player.PlayMusicInfo, 'itemId'>

export type RandomFloat = () => number

const defaultRng: RandomFloat = () => Math.random()

const fisherYatesShuffle = (ids: string[], rng: RandomFloat): string[] => {
  const out = [...ids]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}

/**
 * Build a deterministic Fisher-Yates shuffle order over main queue `items` `itemId`s.
 * If `currentItemId` is present in `items`, it is anchored at index 0 so every remaining
 * track follows it in deterministic order without repeating the active track.
 */
export const buildShuffleOrder = (
  items: readonly ItemLike[],
  currentItemId: string | null = null,
  rng: RandomFloat = defaultRng
): string[] => {
  if (!items.length) return []
  const ids = items.map((item) => item.itemId)
  if (currentItemId && ids.includes(currentItemId)) {
    const rest = fisherYatesShuffle(
      ids.filter((id) => id !== currentItemId),
      rng
    )
    return [currentItemId, ...rest]
  }
  return fisherYatesShuffle(ids, rng)
}

export interface NextShuffleCycleOptions {
  /** Pin the already-chosen wrapped next track at index 0 so the entire new cycle plays without skipping tracks. */
  readonly anchorFirstItemId?: string | null
  /** Avoid placing the just-finished track at index 1 when `items.length > 2` (prevents `D -> A -> D` adjacent repeat). */
  readonly avoidSecondItemId?: string | null
}

/**
 * Build a fresh shuffle cycle after exhausting the previous cycle.
 * - Anchors `anchorFirstItemId` at index `0` so the new cycle matches the already-selected/prewarmed track
 *   and visits every remaining track without skipping or triggering an immediate second wrap.
 * - When `items.length > 2`, prevents `avoidSecondItemId` (the track that just finished) from landing at index `1`.
 */
export const buildNextShuffleCycle = (
  items: readonly ItemLike[],
  options: NextShuffleCycleOptions = {},
  rng: RandomFloat = defaultRng
): string[] => {
  if (!items.length) return []
  const ids = items.map((item) => item.itemId)
  const { anchorFirstItemId = null, avoidSecondItemId = null } = options

  if (anchorFirstItemId && ids.includes(anchorFirstItemId)) {
    const rest = fisherYatesShuffle(
      ids.filter((id) => id !== anchorFirstItemId),
      rng
    )
    if (rest.length > 1 && avoidSecondItemId && rest[0] === avoidSecondItemId) {
      const swapIdx = 1 + Math.floor(rng() * (rest.length - 1))
      const tmp = rest[0]
      rest[0] = rest[swapIdx]
      rest[swapIdx] = tmp
    }
    return [anchorFirstItemId, ...rest]
  }

  const shuffled = fisherYatesShuffle(ids, rng)
  if (shuffled.length > 1 && avoidSecondItemId && shuffled[0] === avoidSecondItemId) {
    const swapIdx = 1 + Math.floor(rng() * (shuffled.length - 1))
    const tmp = shuffled[0]
    shuffled[0] = shuffled[swapIdx]
    shuffled[swapIdx] = tmp
  }
  return shuffled
}

/**
 * Incrementally reconcile an existing `shuffleOrder` against updated `items`:
 * - Keeps surviving IDs in their exact deterministic order (zero prediction churn!).
 * - Splices newly added IDs at random slots strictly AFTER the current item's position.
 */
export const reconcileShuffleOrder = (
  currentOrder: readonly string[] | null,
  items: readonly ItemLike[],
  currentItemId: string | null = null,
  rng: RandomFloat = defaultRng
): string[] => {
  if (!items.length) return []
  if (!currentOrder || !currentOrder.length) {
    return buildShuffleOrder(items, currentItemId, rng)
  }

  const validSet = new Set(items.map((item) => item.itemId))
  const nextOrder = currentOrder.filter((id) => validSet.has(id))
  const existingSet = new Set(nextOrder)
  const additions = items.map((item) => item.itemId).filter((id) => !existingSet.has(id))

  if (additions.length === 0) {
    return nextOrder.length ? nextOrder : buildShuffleOrder(items, currentItemId, rng)
  }

  const curIdx = currentItemId ? nextOrder.indexOf(currentItemId) : -1
  const minInsertIdx = curIdx >= 0 ? curIdx + 1 : 0
  for (const addedId of additions) {
    const span = nextOrder.length - minInsertIdx + 1
    const insertAt = minInsertIdx + Math.floor(rng() * Math.max(1, span))
    nextOrder.splice(insertAt, 0, addedId)
  }
  return nextOrder
}

/**
 * Compute deterministic upcoming items along `shuffleOrder` starting strictly after `anchorItemId`,
 * skipping disliked items. Wraps around to index 0 when reaching the end of the cycle.
 */
export const getShuffleSuccessors = <T extends ItemLike>(
  shuffleOrder: readonly string[],
  itemsById: ReadonlyMap<string, T>,
  anchorItemId: string | null,
  dislikeIds: ReadonlySet<string>,
  limit: number
): Array<{ readonly info: T; readonly wrapped: boolean }> => {
  if (limit <= 0 || !shuffleOrder.length) return []
  const anchorIdx = anchorItemId ? shuffleOrder.indexOf(anchorItemId) : -1
  const startIdx = anchorIdx >= 0 ? anchorIdx + 1 : 0

  const result: Array<{ readonly info: T; readonly wrapped: boolean }> = []
  const visited = new Set<string>()
  const len = shuffleOrder.length

  for (let step = 0; step < len && result.length < limit; step++) {
    const rawIdx = startIdx + step
    const wrapped = rawIdx >= len
    const idx = rawIdx % len
    const id = shuffleOrder[idx]
    if (anchorIdx >= 0 && idx === anchorIdx) {
      // Only include anchor itself if it is the sole eligible item in the entire queue
      if (result.length > 0) break
    }
    if (visited.has(id) || dislikeIds.has(id)) continue
    const item = itemsById.get(id)
    if (!item) continue
    visited.add(id)
    result.push({ info: item, wrapped })
  }
  return result
}

/**
 * Compute deterministic previous item along `shuffleOrder` before `anchorItemId`, skipping dislikes.
 */
export const getShufflePredecessor = <T extends ItemLike>(
  shuffleOrder: readonly string[],
  itemsById: ReadonlyMap<string, T>,
  anchorItemId: string | null,
  dislikeIds: ReadonlySet<string>
): T | null => {
  if (!shuffleOrder.length) return null
  const len = shuffleOrder.length
  const anchorIdx = anchorItemId ? shuffleOrder.indexOf(anchorItemId) : 0
  const startIdx = anchorIdx >= 0 ? anchorIdx : 0

  for (let step = 1; step <= len; step++) {
    const idx = (startIdx - step + len) % len
    const id = shuffleOrder[idx]
    if (dislikeIds.has(id)) continue
    const item = itemsById.get(id)
    if (item) return item
  }
  return null
}

/**
 * Count how many unplayed eligible items remain after `currentItemId` in the current shuffle cycle.
 */
export const countRemainingInShuffleOrder = (
  shuffleOrder: readonly string[] | null,
  items: readonly ItemLike[],
  currentItemId: string | null,
  dislikeIds: ReadonlySet<string>
): number => {
  const validSet = new Set(items.map((item) => item.itemId))
  if (!shuffleOrder || !shuffleOrder.length) {
    return items.filter((item) => item.itemId !== currentItemId && !dislikeIds.has(item.itemId)).length
  }
  const curIdx = currentItemId ? shuffleOrder.indexOf(currentItemId) : -1
  let remaining = 0
  for (let i = curIdx + 1; i < shuffleOrder.length; i++) {
    const id = shuffleOrder[i]
    if (validSet.has(id) && !dislikeIds.has(id)) remaining += 1
  }
  return remaining
}
