import type { HealthCheckResult } from './healthCheck'
import type { PlaybackSloSnapshot } from './playbackSloTracker'

export const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

export interface RuntimeMetricsSnapshot {
  uptimeSec: number
  memoryRssBytes: number
  memoryHeapUsedBytes: number
  memoryHeapTotalBytes: number
  nodeVersion: string
}

export interface MetricsJsonPayload {
  timestamp: string
  runtime: RuntimeMetricsSnapshot
  slo: PlaybackSloSnapshot
  health?: HealthCheckResult
}

export const collectRuntimeMetrics = (getUptimeSec?: () => number): RuntimeMetricsSnapshot => {
  const mem = process.memoryUsage()
  return {
    uptimeSec: Math.max(0, Math.floor(getUptimeSec ? getUptimeSec() : process.uptime())),
    memoryRssBytes: mem.rss,
    memoryHeapUsedBytes: mem.heapUsed,
    memoryHeapTotalBytes: mem.heapTotal,
    nodeVersion: process.version,
  }
}

const escapeLabelValue = (value: string): string =>
  value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"')

const formatLabels = (labels: Record<string, string>): string => {
  const entries = Object.entries(labels)
  if (entries.length === 0) return ''
  return `{${entries.map(([k, v]) => `${k}="${escapeLabelValue(v)}"`).join(',')}}`
}

const formatNumber = (value: number): string => {
  if (!Number.isFinite(value)) return '0'
  return String(value)
}

export const formatPrometheusMetrics = (
  slo: PlaybackSloSnapshot,
  runtime: RuntimeMetricsSnapshot,
  health?: HealthCheckResult
): string => {
  const lines: string[] = []

  const pushHeader = (name: string, help: string, type: 'counter' | 'gauge' | 'histogram') => {
    lines.push(`# HELP ${name} ${help}`)
    lines.push(`# TYPE ${name} ${type}`)
  }

  const pushSample = (name: string, value: number, labels?: Record<string, string>) => {
    const labelStr = labels ? formatLabels(labels) : ''
    lines.push(`${name}${labelStr} ${formatNumber(value)}`)
  }

  // Runtime metrics
  pushHeader('anylisten_process_uptime_seconds', 'Process uptime in seconds.', 'gauge')
  pushSample('anylisten_process_uptime_seconds', runtime.uptimeSec)

  pushHeader('anylisten_process_resident_memory_bytes', 'Resident set size in bytes.', 'gauge')
  pushSample('anylisten_process_resident_memory_bytes', runtime.memoryRssBytes)

  pushHeader('anylisten_process_heap_used_bytes', 'V8 heap used size in bytes.', 'gauge')
  pushSample('anylisten_process_heap_used_bytes', runtime.memoryHeapUsedBytes)

  // TTFA histogram
  pushHeader(
    'anylisten_playback_ttfa_milliseconds',
    'Time to first audio distribution in milliseconds.',
    'histogram'
  )
  for (const bucket of slo.ttfa.buckets) {
    pushSample('anylisten_playback_ttfa_milliseconds_bucket', bucket.count, { le: String(bucket.le) })
  }
  pushSample('anylisten_playback_ttfa_milliseconds_bucket', slo.ttfa.totalSamples, { le: '+Inf' })
  pushSample('anylisten_playback_ttfa_milliseconds_sum', slo.ttfa.sumMs)
  pushSample('anylisten_playback_ttfa_milliseconds_count', slo.ttfa.totalSamples)

  // TTFA sliding-window quantiles
  pushHeader(
    'anylisten_playback_ttfa_quantile_milliseconds',
    'Bounded ring-buffer TTFA latency quantiles in milliseconds.',
    'gauge'
  )
  if (slo.ttfa.p50Ms !== null) {
    pushSample('anylisten_playback_ttfa_quantile_milliseconds', slo.ttfa.p50Ms, { quantile: '0.5' })
  }
  if (slo.ttfa.p95Ms !== null) {
    pushSample('anylisten_playback_ttfa_quantile_milliseconds', slo.ttfa.p95Ms, { quantile: '0.95' })
  }
  if (slo.ttfa.p99Ms !== null) {
    pushSample('anylisten_playback_ttfa_quantile_milliseconds', slo.ttfa.p99Ms, { quantile: '0.99' })
  }

  // First-play success rate
  pushHeader(
    'anylisten_playback_first_play_attempts_total',
    'Total foreground first-play attempts by outcome.',
    'counter'
  )
  pushSample('anylisten_playback_first_play_attempts_total', slo.firstPlay.succeeded, { outcome: 'success' })
  pushSample('anylisten_playback_first_play_attempts_total', slo.firstPlay.failed, { outcome: 'failure' })

  pushHeader('anylisten_playback_first_play_success_rate', 'Ratio of succeeded first-play attempts (0..1).', 'gauge')
  pushSample('anylisten_playback_first_play_success_rate', slo.firstPlay.successRate ?? 0)

  // Shared audio cache hit rate
  pushHeader('anylisten_audio_cache_requests_total', 'Shared audio cache lookups by result.', 'counter')
  pushSample('anylisten_audio_cache_requests_total', slo.cache.hits, { result: 'hit' })
  pushSample('anylisten_audio_cache_requests_total', slo.cache.misses, { result: 'miss' })

  pushHeader('anylisten_audio_cache_hit_rate', 'Shared audio cache hit rate (0..1).', 'gauge')
  pushSample('anylisten_audio_cache_hit_rate', slo.cache.hitRate ?? 0)

  // WebSocket metrics
  pushHeader('anylisten_ws_connections_active', 'Current active WebSocket client connections.', 'gauge')
  pushSample('anylisten_ws_connections_active', slo.websocket.activeConnections)

  pushHeader('anylisten_ws_connections_total', 'Total WebSocket connections established.', 'counter')
  pushSample('anylisten_ws_connections_total', slo.websocket.totalConnections)

  pushHeader('anylisten_ws_reconnects_total', 'Total WebSocket client reconnects observed.', 'counter')
  pushSample('anylisten_ws_reconnects_total', slo.websocket.reconnects)

  pushHeader('anylisten_ws_disconnects_total', 'Total WebSocket client disconnects observed.', 'counter')
  pushSample('anylisten_ws_disconnects_total', slo.websocket.disconnects)

  pushHeader('anylisten_ws_reconnect_rate', 'WebSocket reconnect ratio relative to total connections (0..1).', 'gauge')
  pushSample('anylisten_ws_reconnect_rate', slo.websocket.reconnectRate ?? 0)

  pushHeader('anylisten_ws_reconnects_per_minute', 'WebSocket reconnects observed in the last 60 seconds.', 'gauge')
  pushSample('anylisten_ws_reconnects_per_minute', slo.websocket.reconnectsPerMinute)

  // Per-source metrics
  pushHeader('anylisten_source_requests_total', 'Per-source resolution counters by outcome.', 'counter')
  for (const src of slo.sources) {
    pushSample('anylisten_source_requests_total', src.attempts, { source: src.sourceId, outcome: 'attempt' })
    pushSample('anylisten_source_requests_total', src.hits, { source: src.sourceId, outcome: 'hit' })
    pushSample('anylisten_source_requests_total', src.errors, { source: src.sourceId, outcome: 'error' })
    pushSample('anylisten_source_requests_total', src.previewInterceptions, {
      source: src.sourceId,
      outcome: 'preview_intercepted',
    })
  }

  pushHeader('anylisten_source_hit_rate', 'Per-source hit rate (0..1).', 'gauge')
  for (const src of slo.sources) {
    pushSample('anylisten_source_hit_rate', src.hitRate ?? 0, { source: src.sourceId })
  }

  pushHeader('anylisten_source_error_rate', 'Per-source error rate (0..1).', 'gauge')
  for (const src of slo.sources) {
    pushSample('anylisten_source_error_rate', src.errorRate ?? 0, { source: src.sourceId })
  }

  pushHeader(
    'anylisten_source_preview_interception_rate',
    'Per-source preview/trial audio interception rate (0..1).',
    'gauge'
  )
  for (const src of slo.sources) {
    pushSample('anylisten_source_preview_interception_rate', src.previewInterceptionRate ?? 0, {
      source: src.sourceId,
    })
  }

  // Optional health status gauge
  if (health) {
    pushHeader('anylisten_health_status', 'Health status by component (1=ok, 0=degraded).', 'gauge')
    pushSample('anylisten_health_status', health.status === 'ok' ? 1 : 0, { component: 'overall' })
    pushSample('anylisten_health_status', health.checks.sqlite.status === 'ok' ? 1 : 0, { component: 'sqlite' })
    pushSample('anylisten_health_status', health.checks.audioCache.status === 'ok' ? 1 : 0, {
      component: 'audio_cache',
    })
    pushSample('anylisten_health_status', health.checks.workers.status === 'ok' ? 1 : 0, { component: 'workers' })
  }

  return `${lines.join('\n')}\n`
}

export const formatMetricsJson = (
  slo: PlaybackSloSnapshot,
  runtime: RuntimeMetricsSnapshot,
  timestamp: string,
  health?: HealthCheckResult
): MetricsJsonPayload => ({
  timestamp,
  runtime,
  slo,
  ...(health ? { health } : {}),
})
