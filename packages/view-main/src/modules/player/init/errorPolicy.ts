export type ErrorDecision = 'refresh' | 'skip-delay' | 'none'

type ErrorInput = { trackId: string; code?: number; playing: boolean; autoSkip: boolean }

export const createPlayerErrorPolicy = (maxRefreshes = 2) => {
  let trackId: string | undefined
  let refreshes = 0
  return {
    trackChanged(next: string) { trackId = next; refreshes = 0 },
    onError(input: ErrorInput): ErrorDecision {
      if (!input.playing || input.code === 1) return 'none'
      if (trackId !== input.trackId) { trackId = input.trackId; refreshes = 0 }
      if (refreshes < maxRefreshes) { refreshes++; return 'refresh' }
      return input.autoSkip ? 'skip-delay' : 'none'
    },
    acceptDelayedSkip(id: string) { return id === trackId },
  }
}
