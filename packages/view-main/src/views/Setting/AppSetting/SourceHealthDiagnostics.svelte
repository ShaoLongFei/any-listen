<script lang="ts">
  import { onMount } from 'svelte'

  import Btn from '@/components/base/Btn.svelte'
  import { appState } from '@/modules/app/store/state'
  import { playbackTrace } from '@/modules/player/trace'
  import { t } from '@/plugins/i18n'
  import { sizeFormate } from '@/shared'
  import { ipc } from '@/shared/ipc/ipc'

  import TitleContent from '../components/TitleContent.svelte'

  type HealthStatus = 'ok' | 'degraded'

  interface HealthCheckDetail {
    status: HealthStatus
    latencyMs: number
    message?: string
    details?: Record<string, string | number | boolean | null>
  }

  interface HealthResponse {
    status: HealthStatus
    uptimeSec: number
    timestamp: string
    checks: {
      sqlite: HealthCheckDetail
      audioCache: HealthCheckDetail
      workers: HealthCheckDetail
    }
  }

  interface SourceSloRow {
    sourceId: string
    attempts: number
    hits: number
    errors: number
    previewInterceptions: number
    hitRate: number | null
    errorRate: number | null
    previewInterceptionRate: number | null
  }

  interface SloPayload {
    timestamp: string
    runtime: {
      uptimeSec: number
      memoryRssBytes: number
      memoryHeapUsedBytes: number
    }
    slo: {
      ttfa: {
        samples: number
        totalSamples: number
        p50Ms: number | null
        p95Ms: number | null
        p99Ms: number | null
      }
      firstPlay: {
        attempts: number
        succeeded: number
        failed: number
        successRate: number | null
      }
      cache: {
        hits: number
        misses: number
        total: number
        hitRate: number | null
      }
      websocket: {
        activeConnections: number
        totalConnections: number
        reconnects: number
        disconnects: number
        reconnectRate: number | null
        reconnectsPerMinute: number
      }
      sources: SourceSloRow[]
    }
  }

  const isWeb = Boolean(import.meta.env.VITE_IS_WEB)

  let loading = $state(false)
  let sloData = $state<SloPayload | null>(null)
  let healthData = $state<HealthResponse | null>(null)
  let localDiag = $state<AnyListen.IPCDiagnostics.Snapshot | null>(null)
  let httpFallbackWarning = $state(false)
  let lastUpdatedAt = $state<string | null>(null)

  const getServerOrigin = (): string => {
    if (appState.proxyServerHost) return appState.proxyServerHost.replace(/\/$/, '')
    if (import.meta.env.DEV) return 'http://localhost:9500'
    return ''
  }

  const fetchJsonWithTimeout = async <T,>(url: string, allow503 = false): Promise<T | null> => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    try {
      const resp = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      if (!resp.ok && !(allow503 && resp.status === 503)) return null
      return (await resp.json()) as T
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  const formatRate = (rate: number | null | undefined): string => {
    if (rate == null || !Number.isFinite(rate)) return '—'
    return `${(rate * 100).toFixed(1)}%`
  }

  const formatMs = (ms: number | null | undefined): string => {
    if (ms == null || !Number.isFinite(ms)) return '—'
    return `${Math.round(ms)} ms`
  }

  const formatUptime = (sec: number): string => {
    const s = Math.max(0, Math.floor(sec))
    const d = Math.floor(s / 86400)
    const h = Math.floor((s % 86400) / 3600)
    const m = Math.floor((s % 3600) / 60)
    const rem = s % 60
    if (d > 0) return `${d}d ${h}h ${m}m`
    if (h > 0) return `${h}h ${m}m`
    if (m > 0) return `${m}m ${rem}s`
    return `${rem}s`
  }

  const formatClock = (date: Date): string => {
    const pad = (n: number) => String(n).padStart(2, '0')
    return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  }

  const effectiveTtfa = $derived.by(() => {
    if (sloData) {
      return {
        p50: sloData.slo.ttfa.p50Ms,
        p95: sloData.slo.ttfa.p95Ms,
        p99: sloData.slo.ttfa.p99Ms,
        samples: sloData.slo.ttfa.samples,
      }
    }
    if (localDiag) {
      return {
        p50: localDiag.firstByte.p50Ms ?? null,
        p95: localDiag.firstByte.p95Ms ?? null,
        p99: null,
        samples: localDiag.firstByte.samples,
      }
    }
    return { p50: null, p95: null, p99: null, samples: 0 }
  })

  const effectiveCache = $derived.by(() => {
    if (sloData) return sloData.slo.cache
    if (localDiag) {
      const total = localDiag.cache.requests
      return {
        hits: localDiag.cache.hits,
        misses: localDiag.cache.misses,
        total,
        hitRate: total > 0 ? localDiag.cache.hits / total : null,
      }
    }
    return { hits: 0, misses: 0, total: 0, hitRate: null }
  })

  const effectiveSources = $derived.by((): SourceSloRow[] => {
    if (sloData) return sloData.slo.sources
    if (localDiag) {
      return localDiag.sources.map((row, idx) => ({
        sourceId: `#${idx + 1}`,
        attempts: row.attempts,
        hits: row.winners,
        errors: Math.max(0, row.attempts - row.winners),
        previewInterceptions: 0,
        hitRate: row.attempts > 0 ? row.winners / row.attempts : null,
        errorRate: row.attempts > 0 ? Math.max(0, row.attempts - row.winners) / row.attempts : null,
        previewInterceptionRate: null,
      }))
    }
    return []
  })

  const overallBadge = $derived.by((): 'ok' | 'degraded' | 'local' => {
    if (!isWeb) return 'local'
    if (healthData?.status === 'ok') return 'ok'
    if (healthData?.status === 'degraded') return 'degraded'
    return sloData ? 'ok' : 'degraded'
  })

  const cacheUsageText = $derived.by(() => {
    const details = healthData?.checks.audioCache.details
    if (!details) return ''
    const totalBytes = typeof details.totalBytes === 'number' ? details.totalBytes : null
    const entries = typeof details.entries === 'number' ? details.entries : null
    if (totalBytes === null && entries === null) return ''
    const parts: string[] = []
    if (entries !== null) parts.push($t('settings.source_health.cache_entries', { count: entries }))
    if (totalBytes !== null) parts.push(sizeFormate(totalBytes))
    return parts.join(' · ')
  })

  const workerSourcesCount = $derived.by(() => {
    const details = healthData?.checks.workers.details
    return typeof details?.resourceSourceCount === 'number' ? details.resourceSourceCount : null
  })

  async function refresh() {
    loading = true
    httpFallbackWarning = false
    try {
      if (isWeb) {
        const origin = getServerOrigin()
        const [sloResp, healthResp] = await Promise.all([
          fetchJsonWithTimeout<SloPayload>(`${origin}/api/diagnostics/slo`),
          fetchJsonWithTimeout<HealthResponse>(`${origin}/healthz`, true),
        ])
        sloData = sloResp
        healthData = healthResp
        if (!sloResp) {
          httpFallbackWarning = true
          localDiag = await ipc.getSourceDiagnostics().catch(() => null)
        } else {
          localDiag = null
        }
      } else {
        sloData = null
        healthData = null
        localDiag = await ipc.getSourceDiagnostics().catch(() => null)
      }
      lastUpdatedAt = formatClock(new Date())
    } finally {
      loading = false
    }
  }

  onMount(() => {
    void refresh()
  })
</script>

<TitleContent name={$t('settings.source_health')} desc={$t('settings.source_health.desc')}>
  <div class="health-panel">
    <div class="health-toolbar">
      <div class="status-group">
        <span class="status-pill" class:is-ok={overallBadge === 'ok'} class:is-degraded={overallBadge === 'degraded'} class:is-local={overallBadge === 'local'}>
          <span class="status-dot" aria-hidden="true"></span>
          {#if overallBadge === 'local'}
            {$t('settings.source_health.local_mode')}
          {:else if overallBadge === 'ok'}
            {$t('settings.source_health.status_ok')}
          {:else}
            {$t('settings.source_health.status_degraded')}
          {/if}
        </span>
        {#if healthData}
          <span class="meta-chip num">{$t('settings.source_health.uptime', { value: formatUptime(healthData.uptimeSec) })}</span>
        {:else if sloData}
          <span class="meta-chip num">{$t('settings.source_health.uptime', { value: formatUptime(sloData.runtime.uptimeSec) })}</span>
        {/if}
        {#if lastUpdatedAt}
          <span class="meta-chip num">{$t('settings.source_health.last_updated', { time: lastUpdatedAt })}</span>
        {/if}
      </div>
      <Btn min disabled={loading} onclick={() => void refresh()}>
        {loading ? $t('settings.source_health.refreshing') : $t('settings.source_health.refresh')}
      </Btn>
    </div>

    {#if !isWeb}
      <div class="info-banner">{$t('settings.source_health.desktop_notice')}</div>
    {:else if httpFallbackWarning}
      <div class="warn-banner" role="status">{$t('settings.source_health.fetch_failed')}</div>
    {/if}

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">{$t('settings.source_health.ttfa')}</div>
        <div class="kpi-quantiles num">
          <div class="q-item">
            <span class="q-tag">P50</span>
            <strong>{formatMs(effectiveTtfa.p50)}</strong>
          </div>
          <div class="q-item">
            <span class="q-tag">P95</span>
            <strong class:warn-text={effectiveTtfa.p95 !== null && effectiveTtfa.p95 > 1500}>{formatMs(effectiveTtfa.p95)}</strong>
          </div>
          <div class="q-item">
            <span class="q-tag">P99</span>
            <strong class:warn-text={effectiveTtfa.p99 !== null && effectiveTtfa.p99 > 3000}>{formatMs(effectiveTtfa.p99)}</strong>
          </div>
        </div>
        <div class="kpi-sub num">{$t('settings.source_health.samples', { count: effectiveTtfa.samples })}</div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">{$t('settings.source_health.first_play_rate')}</div>
        <div class="kpi-primary num">
          {sloData ? formatRate(sloData.slo.firstPlay.successRate) : '—'}
        </div>
        {#if sloData && sloData.slo.firstPlay.successRate !== null}
          <div class="meter-track" aria-hidden="true">
            <div class="meter-fill" style:width={`${Math.round(sloData.slo.firstPlay.successRate * 100)}%`}></div>
          </div>
        {/if}
        <div class="kpi-sub num">
          {#if sloData}
            {$t('settings.source_health.first_play_summary', {
              succeeded: sloData.slo.firstPlay.succeeded,
              attempts: sloData.slo.firstPlay.attempts,
            })}
          {:else}
            —
          {/if}
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-label">{$t('settings.source_health.cache_hit_rate')}</div>
        <div class="kpi-primary num">{formatRate(effectiveCache.hitRate)}</div>
        {#if effectiveCache.hitRate !== null}
          <div class="meter-track" aria-hidden="true">
            <div class="meter-fill" style:width={`${Math.round(effectiveCache.hitRate * 100)}%`}></div>
          </div>
        {/if}
        <div class="kpi-sub num">
          {$t('settings.source_health.cache_summary', {
            hits: effectiveCache.hits,
            total: effectiveCache.total,
          })}
        </div>
      </div>

      <div class="kpi-card">
        {#if isWeb && sloData}
          <div class="kpi-label">{$t('settings.source_health.ws_status')}</div>
          <div class="kpi-primary num">
            {sloData.slo.websocket.activeConnections}
            <span class="kpi-unit">{$t('settings.source_health.ws_conn_unit')}</span>
          </div>
          <div class="kpi-sub num">
            {$t('settings.source_health.ws_active', {
              active: sloData.slo.websocket.activeConnections,
              reconnects: sloData.slo.websocket.reconnects,
            })}
          </div>
          <div class="kpi-sub num">
            {$t('settings.source_health.ws_rate', {
              rate: formatRate(sloData.slo.websocket.reconnectRate),
              rpm: sloData.slo.websocket.reconnectsPerMinute,
            })}
          </div>
        {:else}
          <div class="kpi-label">{$t('settings.source_health.host_channel')}</div>
          <div class="kpi-primary kpi-primary-sm">{$t('settings.source_health.host_channel_ready')}</div>
          <div class="kpi-sub num">
            {#if localDiag}
              {$t('settings.player.diagnostics_interrupted')}: {localDiag.interruptions}
            {:else}
              —
            {/if}
          </div>
        {/if}
      </div>
    </div>

    {#if isWeb && healthData}
      <div class="section-block">
        <div class="section-heading">{$t('settings.source_health.components_title')}</div>
        <div class="component-grid">
          <div class="component-card">
            <div class="component-top">
              <span class="component-name">{$t('settings.source_health.sqlite')}</span>
              <span class="badge" class:badge-ok={healthData.checks.sqlite.status === 'ok'} class:badge-degraded={healthData.checks.sqlite.status !== 'ok'}>
                {healthData.checks.sqlite.status === 'ok' ? $t('settings.source_health.status_ok') : $t('settings.source_health.status_degraded')}
              </span>
            </div>
            <div class="component-meta num">
              <span>{healthData.checks.sqlite.latencyMs} ms</span>
              {#if healthData.checks.sqlite.message}
                <span class="component-msg">{healthData.checks.sqlite.message}</span>
              {/if}
            </div>
          </div>

          <div class="component-card">
            <div class="component-top">
              <span class="component-name">{$t('settings.source_health.audio_cache')}</span>
              <span class="badge" class:badge-ok={healthData.checks.audioCache.status === 'ok'} class:badge-degraded={healthData.checks.audioCache.status !== 'ok'}>
                {healthData.checks.audioCache.status === 'ok' ? $t('settings.source_health.status_ok') : $t('settings.source_health.status_degraded')}
              </span>
            </div>
            <div class="component-meta num">
              <span>{healthData.checks.audioCache.latencyMs} ms</span>
              {#if cacheUsageText}
                <span>· {cacheUsageText}</span>
              {/if}
              {#if healthData.checks.audioCache.message}
                <span class="component-msg">{healthData.checks.audioCache.message}</span>
              {/if}
            </div>
          </div>

          <div class="component-card">
            <div class="component-top">
              <span class="component-name">{$t('settings.source_health.workers')}</span>
              <span class="badge" class:badge-ok={healthData.checks.workers.status === 'ok'} class:badge-degraded={healthData.checks.workers.status !== 'ok'}>
                {healthData.checks.workers.status === 'ok' ? $t('settings.source_health.status_ok') : $t('settings.source_health.status_degraded')}
              </span>
            </div>
            <div class="component-meta num">
              <span>{healthData.checks.workers.latencyMs} ms</span>
              {#if workerSourcesCount !== null}
                <span>· {$t('settings.source_health.workers_sources', { count: workerSourcesCount })}</span>
              {/if}
              {#if healthData.checks.workers.message}
                <span class="component-msg">{healthData.checks.workers.message}</span>
              {/if}
            </div>
          </div>
        </div>
      </div>
    {/if}

    <div class="section-block">
      <div class="section-heading">{$t('settings.source_health.sources_title')}</div>
      {#if effectiveSources.length > 0}
        <div class="table-wrap">
          <table class="source-table">
            <thead>
              <tr>
                <th>{$t('settings.source_health.col_source')}</th>
                <th class="align-right">{$t('settings.source_health.col_attempts')}</th>
                <th class="align-right">{$t('settings.source_health.col_hit_rate')}</th>
                <th class="align-right">{$t('settings.source_health.col_error_rate')}</th>
                <th class="align-right">{$t('settings.source_health.col_preview_rate')}</th>
              </tr>
            </thead>
            <tbody>
              {#each effectiveSources as row (row.sourceId)}
                <tr>
                  <td class="source-id">{row.sourceId}</td>
                  <td class="align-right num">{row.attempts}</td>
                  <td class="align-right num">
                    <span class="rate-pill" class:rate-good={row.hitRate !== null && row.hitRate >= 0.5}>
                      {formatRate(row.hitRate)}
                    </span>
                  </td>
                  <td class="align-right num">
                    <span class="rate-pill" class:rate-bad={row.errorRate !== null && row.errorRate >= 0.3}>
                      {formatRate(row.errorRate)}
                    </span>
                  </td>
                  <td class="align-right num">
                    <span class="rate-pill" class:rate-warn={row.previewInterceptionRate !== null && row.previewInterceptionRate > 0}>
                      {formatRate(row.previewInterceptionRate)}
                    </span>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {:else}
        <div class="empty-state">{$t('settings.source_health.empty_sources')}</div>
      {/if}
    </div>

    {#if $playbackTrace}
      <details class="trace-box">
        <summary>{$t('settings.player.playback_trace')} · {$playbackTrace.id}</summary>
        {#if $playbackTrace.gapMs !== null}
          <p class="small">{$t('settings.player.event_gap')} · {$playbackTrace.gapMs} ms</p>
        {/if}
        <ol class="trace-list">
          {#each $playbackTrace.stages as event}
            <li class="num">{event.stage} · {event.ms} ms</li>
          {/each}
        </ol>
      </details>
    {/if}
  </div>
</TitleContent>

<style lang="less">
  .health-panel {
    display: flex;
    flex-flow: column nowrap;
    gap: 14px;
    width: 100%;
  }

  .health-toolbar {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .status-group {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 8px;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    font-size: 12px;
    font-weight: 600;
    border-radius: 999px;
    border: 1px solid var(--journal-line);
    background-color: var(--journal-paper);
    color: var(--journal-ink);

    &.is-ok {
      color: var(--journal-success);
      background-color: var(--journal-success-wash);
      border-color: color-mix(in srgb, var(--journal-success) 32%, var(--journal-line));
    }

    &.is-degraded {
      color: var(--journal-error);
      background-color: var(--journal-error-wash);
      border-color: color-mix(in srgb, var(--journal-error) 35%, var(--journal-line));
    }

    &.is-local {
      color: var(--journal-accent);
      background-color: var(--journal-wash);
      border-color: color-mix(in srgb, var(--journal-accent) 30%, var(--journal-line));
    }
  }

  .status-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background-color: currentColor;
  }

  .meta-chip {
    font-size: 12px;
    color: var(--journal-muted);
  }

  .info-banner,
  .warn-banner {
    padding: 8px 12px;
    font-size: 12px;
    line-height: 1.5;
    border-radius: var(--journal-radius-sm);
    border: 1px solid var(--journal-line);
  }

  .info-banner {
    color: var(--journal-ink);
    background-color: var(--journal-wash-soft);
    border-color: color-mix(in srgb, var(--journal-accent) 26%, var(--journal-line));
  }

  .warn-banner {
    color: var(--journal-warning);
    background-color: var(--journal-warning-wash);
    border-color: color-mix(in srgb, var(--journal-warning) 35%, var(--journal-line));
  }

  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: 10px;
  }

  .kpi-card {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    padding: 12px 14px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .kpi-label {
    font-size: 11.5px;
    font-weight: 500;
    color: var(--journal-muted);
  }

  .kpi-primary {
    font-size: 20px;
    font-weight: 700;
    line-height: 1.2;
    color: var(--journal-ink);
    letter-spacing: -0.02em;
  }

  .kpi-primary-sm {
    font-size: 15px;
    font-weight: 600;
  }

  .kpi-unit {
    font-size: 12px;
    font-weight: 500;
    color: var(--journal-muted);
  }

  .kpi-quantiles {
    display: flex;
    flex-flow: column nowrap;
    gap: 3px;
  }

  .q-item {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    font-size: 12.5px;
    color: var(--journal-ink);

    strong {
      font-weight: 600;
    }
  }

  .q-tag {
    font-size: 11px;
    font-weight: 600;
    color: var(--journal-muted);
  }

  .warn-text {
    color: var(--journal-warning);
  }

  .meter-track {
    width: 100%;
    height: 4px;
    background-color: var(--journal-wash);
    border-radius: 999px;
    overflow: hidden;
  }

  .meter-fill {
    height: 100%;
    background-color: var(--journal-accent);
    border-radius: 999px;
    transition: width 0.25s ease;
  }

  .kpi-sub {
    font-size: 11.5px;
    color: var(--journal-muted);
    line-height: 1.4;
  }

  .section-block {
    display: flex;
    flex-flow: column nowrap;
    gap: 8px;
  }

  .section-heading {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--journal-ink);
  }

  .component-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
    gap: 8px;
  }

  .component-card {
    display: flex;
    flex-flow: column nowrap;
    gap: 6px;
    padding: 10px 12px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
  }

  .component-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .component-name {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--journal-ink);
  }

  .badge {
    padding: 1px 7px;
    font-size: 11px;
    font-weight: 600;
    border-radius: 999px;
    border: 1px solid var(--journal-line);

    &.badge-ok {
      color: var(--journal-success);
      background-color: var(--journal-success-wash);
      border-color: color-mix(in srgb, var(--journal-success) 32%, var(--journal-line));
    }

    &.badge-degraded {
      color: var(--journal-error);
      background-color: var(--journal-error-wash);
      border-color: color-mix(in srgb, var(--journal-error) 35%, var(--journal-line));
    }
  }

  .component-meta {
    display: flex;
    flex-flow: row wrap;
    gap: 4px;
    font-size: 11.5px;
    color: var(--journal-muted);
  }

  .component-msg {
    width: 100%;
    color: var(--journal-error);
    word-break: break-word;
  }

  .table-wrap {
    overflow-x: auto;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .source-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12.5px;

    th,
    td {
      padding: 8px 12px;
      text-align: left;
      border-bottom: 1px solid var(--journal-line);
    }

    thead th {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--journal-muted);
      background-color: var(--journal-paper);
    }

    tbody tr:last-child td {
      border-bottom: none;
    }

    .align-right {
      text-align: right;
    }
  }

  .source-id {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 12px;
    color: var(--journal-ink);
    max-width: 240px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rate-pill {
    display: inline-block;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--journal-ink);

    &.rate-good {
      color: var(--journal-success);
      background-color: var(--journal-success-wash);
    }

    &.rate-warn {
      color: var(--journal-warning);
      background-color: var(--journal-warning-wash);
    }

    &.rate-bad {
      color: var(--journal-error);
      background-color: var(--journal-error-wash);
    }
  }

  .empty-state {
    padding: 14px;
    font-size: 12.5px;
    color: var(--journal-muted);
    background-color: var(--journal-surface);
    border: 1px dashed var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .trace-box {
    padding: 10px 14px;
    font-size: 12.5px;
    line-height: 1.6;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);

    summary {
      cursor: pointer;
      font-weight: 500;
      color: var(--journal-ink);
    }

    p {
      margin: 6px 0 0;
    }
  }

  .trace-list {
    margin: 4px 0 0;
    padding-left: 18px;
    color: var(--journal-muted);
  }

  .num {
    font-variant-numeric: tabular-nums;
  }
</style>
