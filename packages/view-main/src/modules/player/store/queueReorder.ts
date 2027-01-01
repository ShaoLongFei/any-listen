/**
 * Pure helper fixing the P0 batch-move order reversal bug:
 * extracts items matching `ids` in their original list order (preserving relative batch order)
 * and inserts them at clamped `position`.
 */
export const reorderQueueItems = <T extends Pick<Koda.Player.PlayMusicInfo, 'itemId'>>(
  list: readonly T[],
  position: number,
  ids: readonly string[]
): T[] => {
  if (!list.length || !ids.length) return [...list]
  const idSet = new Set(ids)
  const moving: T[] = []
  const remaining: T[] = []

  // Forward pass preserves the exact original relative order of moved items (never reverses!).
  for (const item of list) {
    if (idSet.has(item.itemId)) {
      moving.push(item)
    } else {
      remaining.push(item)
    }
  }
  if (!moving.length) return [...list]

  const clampedPos = Math.max(0, Math.min(remaining.length, position))
  remaining.splice(clampedPos, 0, ...moving)
  return remaining
}
