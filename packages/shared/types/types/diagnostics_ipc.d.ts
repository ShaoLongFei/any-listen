declare namespace Koda.IPCDiagnostics {
  interface SourceStat {
    sourceId: string
    attempts: number
    winners: number
  }
  interface Snapshot {
    interruptions: number
    sources: SourceStat[]
    cache: { hits: number; misses: number; requests: number; cold: number; warm: number; partial: number; predicted: number }
    firstByte: { samples: number; totalMs: number; p50Ms?: number; p95Ms?: number }
  }
  type ServerActions = { getSourceDiagnostics: () => Promise<Snapshot> }
}
