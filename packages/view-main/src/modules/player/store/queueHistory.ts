/**
 * Computes the updated `historyIndex` cursor after removing a set of indices from `playHistoryList`.
 * - Works regardless of ordering or duplicates in `removedIndices`.
 * - Returns `-1` if the currently pointed-to history item itself was removed.
 */
export const computeHistoryIndexAfterRemoval = (
  currentHistoryIndex: number,
  removedIndices: readonly number[]
): number => {
  if (currentHistoryIndex < 0 || !removedIndices.length) return currentHistoryIndex

  const uniqueRemoved = new Set<number>()
  for (const idx of removedIndices) {
    if (Number.isInteger(idx) && idx >= 0) {
      uniqueRemoved.add(idx)
    }
  }

  if (uniqueRemoved.has(currentHistoryIndex)) {
    return -1
  }

  let removedBefore = 0
  for (const idx of uniqueRemoved) {
    if (idx < currentHistoryIndex) {
      removedBefore += 1
    }
  }
  return currentHistoryIndex - removedBefore
}
