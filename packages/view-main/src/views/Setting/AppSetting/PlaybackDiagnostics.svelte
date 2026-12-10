<script lang="ts">
  import { playbackTrace } from '@/modules/player/trace'
  import { t } from '@/plugins/i18n'
  import { ipc } from '@/shared/ipc/ipc'
  import TitleContent from '../components/TitleContent.svelte'

  let diagnostics = $state<AnyListen.IPCDiagnostics.Snapshot | null>(null)
  let loading = $state(false)
  let failed = $state(false)
  let winners = $derived(diagnostics?.sources.reduce((total, row) => total + row.winners, 0) ?? 0)
  const percent = (part: number, total: number) => total ? `${Math.round(part / total * 100)}%` : '—'
  async function refresh() {
    loading = true
    failed = false
    try { diagnostics = await ipc.getSourceDiagnostics() }
    catch { diagnostics = null; failed = true }
    finally { loading = false }
  }
</script>

<TitleContent name={$t('settings.player.playback_diagnostics')}>
  <div class="settings-item-content">
    <button type="button" disabled={loading} onclick={refresh}>{$t('settings.player.diagnostics_read')}</button>
    {#if failed}<p role="status">{$t('settings.player.diagnostics_unavailable')}</p>{/if}
    {#if diagnostics}
      <p>{$t('settings.player.diagnostics_cache')}: {diagnostics.cache.cold} / {diagnostics.cache.partial} / {diagnostics.cache.warm}</p>
      <p>{$t('settings.player.diagnostics_prediction')}: {percent(diagnostics.cache.predicted, diagnostics.cache.requests)} ({diagnostics.cache.predicted}/{diagnostics.cache.requests})</p>
      <p>{$t('settings.player.diagnostics_first_byte')}: {diagnostics.firstByte.p50Ms ?? '—'} / {diagnostics.firstByte.p95Ms ?? '—'} ms · n={diagnostics.firstByte.samples}</p>
      <p>{$t('settings.player.diagnostics_interrupted')}: {diagnostics.interruptions}</p>
      <p>{$t('settings.player.diagnostics_winner')}:</p>
      <ol>{#each diagnostics.sources as row}<li>{percent(row.winners, winners)} ({row.winners}/{winners})</li>{:else}<li>—</li>{/each}</ol>
    {/if}
    {#if $playbackTrace}
      <details>
        <summary>{$t('settings.player.playback_trace')} · {$playbackTrace.id}</summary>
        {#if $playbackTrace.gapMs !== null}<p>{$t('settings.player.event_gap')} · {$playbackTrace.gapMs} ms</p>{/if}
        <ol>{#each $playbackTrace.stages as event}<li>{event.stage} · {event.ms} ms</li>{/each}</ol>
      </details>
    {:else}<p>{$t('settings.player.playback_trace_empty')}</p>{/if}
  </div>
</TitleContent>
