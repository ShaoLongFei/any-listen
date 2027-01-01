import {
  generateRebalancedPositions,
  SPARSE_POSITION_REBALANCE_THRESHOLD,
  SPARSE_POSITION_STEP,
} from '@koda/domain/playlist'

export { generateRebalancedPositions, SPARSE_POSITION_REBALANCE_THRESHOLD, SPARSE_POSITION_STEP }

export interface BatchInsertPositionsResult {
  readonly positions: number[]
  readonly needsRebalance: boolean
}

/**
 * Computes sparse REAL positions for inserting `count` items between `prev` and `next`.
 * Flags `needsRebalance = true` whenever the available interval is smaller than
 * `SPARSE_POSITION_REBALANCE_THRESHOLD` (`1e-6`) or IEEE-754 precision collapses adjacent keys.
 */
export const computeBatchInsertPositions = (
  prev: number | null | undefined,
  next: number | null | undefined,
  count: number
): BatchInsertPositionsResult => {
  if (count <= 0) return { positions: [], needsRebalance: false }

  // Empty list
  if (prev == null && next == null) {
    return {
      positions: generateRebalancedPositions(count, SPARSE_POSITION_STEP),
      needsRebalance: false,
    }
  }

  // Append at end
  if (prev != null && next == null) {
    const positions: number[] = []
    for (let i = 1; i <= count; i++) {
      positions.push(prev + i * SPARSE_POSITION_STEP)
    }
    return { positions, needsRebalance: false }
  }

  // Prepend before `next` (use negative steps below 0? No, divide (0, next) so positions stay strictly positive,
  // or rebalance cleanly when next / (count + 1) approaches 1e-6).
  if (prev == null && next != null) {
    if (next <= 0 || next < SPARSE_POSITION_REBALANCE_THRESHOLD * (count + 1)) {
      return { positions: [], needsRebalance: true }
    }
    const step = next / (count + 1)
    if (!Number.isFinite(step) || step < SPARSE_POSITION_REBALANCE_THRESHOLD) {
      return { positions: [], needsRebalance: true }
    }
    const positions: number[] = []
    let prevVal = 0
    for (let i = 1; i <= count; i++) {
      const val = step * i
      if (val <= prevVal || val >= next || Math.abs(val - prevVal) < SPARSE_POSITION_REBALANCE_THRESHOLD) {
        return { positions: [], needsRebalance: true }
      }
      positions.push(val)
      prevVal = val
    }
    if (Math.abs(next - prevVal) < SPARSE_POSITION_REBALANCE_THRESHOLD) {
      return { positions: [], needsRebalance: true }
    }
    return { positions, needsRebalance: false }
  }

  // Insert strictly between `prev` and `next`
  const lower = prev!
  const upper = next!
  const gap = upper - lower
  if (!Number.isFinite(gap) || gap < SPARSE_POSITION_REBALANCE_THRESHOLD) {
    return { positions: [], needsRebalance: true }
  }
  const step = gap / (count + 1)
  if (!Number.isFinite(step) || step < SPARSE_POSITION_REBALANCE_THRESHOLD) {
    return { positions: [], needsRebalance: true }
  }
  const positions: number[] = []
  let prevVal = lower
  for (let i = 1; i <= count; i++) {
    const val = lower + step * i
    if (
      val <= prevVal ||
      val >= upper ||
      Math.abs(val - prevVal) < SPARSE_POSITION_REBALANCE_THRESHOLD
    ) {
      return { positions: [], needsRebalance: true }
    }
    positions.push(val)
    prevVal = val
  }
  if (Math.abs(upper - prevVal) < SPARSE_POSITION_REBALANCE_THRESHOLD) {
    return { positions: [], needsRebalance: true }
  }
  return { positions, needsRebalance: false }
}
