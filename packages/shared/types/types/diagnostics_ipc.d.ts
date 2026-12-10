declare namespace AnyListen.IPCDiagnostics {
  interface Snapshot {
    interruptions: number
    sources: Array<{ attempts: number; winners: number }>
    cache: { hits: number; misses: number; requests: number; cold: number; warm: number; partial: number; predicted: number }
    firstByte: { samples: number; totalMs: number; p50Ms?: number; p95Ms?: number }
  }
  type ServerActions = { getSourceDiagnostics: () => Promise<Snapshot> }
}
