<script lang="ts">
  import { playbackTrace } from '@/modules/player/trace'
  import { t } from '@/plugins/i18n'
  import { ipc } from '@/shared/ipc/ipc'
  import Btn from '@/components/base/Btn.svelte'
  import TitleContent from '../components/TitleContent.svelte'

  let diagnostics = $state<AnyListen.IPCDiagnostics.Snapshot | null>(null)
  let loading = $state(false)
  let failed = $state(false)
  let winners = $derived(diagnostics?.sources.reduce((total, row) => total + row.winners, 0) ?? 0)
  const percent = (part: number, total: number) => (total ? `${Math.round((part / total) * 100)}%` : '—')
  async function refresh() {
    loading = true
    failed = false
    try {
      diagnostics = await ipc.getSourceDiagnostics()
    } catch {
      diagnostics = null
      failed = true
    } finally {
      loading = false
    }
  }
</script>

<TitleContent name={$t('settings.player.playback_diagnostics')}>
  <div class="diag-box">
    <div class="diag-actions">
      <Btn min disabled={loading} onclick={refresh}>{$t('settings.player.diagnostics_read')}</Btn>
      {#if failed}
        <span class="diag-error" role="status">{$t('settings.player.diagnostics_unavailable')}</span>
      {/if}
    </div>
    {#if diagnostics}
      <div class="diag-card">
        <p>{$t('settings.player.diagnostics_cache')}: <span class="num">{diagnostics.cache.cold} / {diagnostics.cache.partial} / {diagnostics.cache.warm}</span></p>
        <p>{$t('settings.player.diagnostics_prediction')}: <span class="num">{percent(diagnostics.cache.predicted, diagnostics.cache.requests)} ({diagnostics.cache.predicted}/{diagnostics.cache.requests})</span></p>
        <p>{$t('settings.player.diagnostics_first_byte')}: <span class="num">{diagnostics.firstByte.p50Ms ?? '—'} / {diagnostics.firstByte.p95Ms ?? '—'} ms · n={diagnostics.firstByte.samples}</span></p>
        <p>{$t('settings.player.diagnostics_interrupted')}: <span class="num">{diagnostics.interruptions}</span></p>
        <p>{$t('settings.player.diagnostics_winner')}:</p>
        <ol class="diag-list">
          {#each diagnostics.sources as row}
            <li class="num">{percent(row.winners, winners)} ({row.winners}/{winners})</li>
          {:else}
            <li>—</li>
          {/each}
        </ol>
      </div>
    {/if}
    {#if $playbackTrace}
      <details class="trace-box">
        <summary>{$t('settings.player.playback_trace')} · {$playbackTrace.id}</summary>
        {#if $playbackTrace.gapMs !== null}
          <p class="small">{$t('settings.player.event_gap')} · {$playbackTrace.gapMs} ms</p>
        {/if}
        <ol class="diag-list">
          {#each $playbackTrace.stages as event}
            <li class="num">{event.stage} · {event.ms} ms</li>
          {/each}
        </ol>
      </details>
    {:else}
      <p class="small">{$t('settings.player.playback_trace_empty')}</p>
    {/if}
  </div>
</TitleContent>

<style lang="less">
  .diag-box {
    display: flex;
    flex-flow: column nowrap;
    gap: 10px;
  }

  .diag-actions {
    display: flex;
    flex-flow: row wrap;
    align-items: center;
    gap: 10px;
  }

  .diag-error {
    font-size: 12.5px;
    color: var(--journal-danger);
  }

  .diag-card,
  .trace-box {
    padding: 12px 14px;
    font-size: 12.5px;
    line-height: 1.6;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);

    p {
      margin: 0;
    }

    summary {
      cursor: pointer;
      font-weight: 500;
      color: var(--journal-ink);
    }
  }

  .diag-list {
    margin: 4px 0 0;
    padding-left: 18px;
    color: var(--journal-muted);
  }

  .num {
    font-variant-numeric: tabular-nums;
  }
</style>
