<script lang="ts">
  import { onMount } from 'svelte'
  import { t } from '@/plugins/i18n'
  import { getMonthlyReport } from '@/shared/ipc/player'
  import { playList } from '@/modules/player/store/actions'
  import SvgIcon from '@/components/base/SvgIcon.svelte'

  let report = $state<AnyListen.IPCPlayer.MonthlyReport | null>(null)
  let loading = $state(true)
  let playing = $state(false)

  const playableTracks = $derived(
    (report?.topTracks ?? [])
      .map((item) => item.musicInfo)
      .filter((m): m is AnyListen.Music.MusicInfo => Boolean(m && m.id))
  )

  const formatDuration = (seconds: number) => {
    if (!seconds || seconds < 60) return `${Math.max(0, Math.round(seconds))}s`
    const mins = Math.round(seconds / 60)
    if (mins < 60) return `${mins}m`
    const hours = Math.floor(mins / 60)
    const rem = mins % 60
    return rem ? `${hours}h ${rem}m` : `${hours}h`
  }

  const refreshReport = async () => {
    try {
      report = await getMonthlyReport()
    } catch {
      report = null
    } finally {
      loading = false
    }
  }

  const playTopList = async (startIndex = 0) => {
    if (playing || !playableTracks.length) return
    playing = true
    try {
      await playList(`monthly-report:${report?.month ?? 'current'}`, playableTracks, startIndex, true)
    } finally {
      playing = false
    }
  }

  onMount(() => {
    void refreshReport()
    const onUpdated = () => {
      void refreshReport()
    }
    window.addEventListener('anylisten:monthly-report-updated', onUpdated)
    return () => {
      window.removeEventListener('anylisten:monthly-report-updated', onUpdated)
    }
  })
</script>

{#if !loading && report}
  <section class="monthly-column">
    <header class="section-head">
      <div class="title-group">
        <span class="kicker">{$t('journal.monthly_kicker')}</span>
        <h2>{$t('journal.monthly_title', { month: report.month })}</h2>
      </div>
      {#if playableTracks.length > 0}
        <button type="button" class="play-all-btn" disabled={playing} onclick={() => void playTopList(0)}>
          <SvgIcon name="play" />
          <span>{$t('journal.monthly_play_all')}</span>
        </button>
      {/if}
    </header>

    {#if report.totalPlays > 0}
      <div class="kpi-strip">
        <div class="kpi">
          <span class="kpi-label">{$t('journal.monthly_listen_time')}</span>
          <strong class="kpi-val">{formatDuration(report.totalSeconds)}</strong>
        </div>
        <div class="kpi">
          <span class="kpi-label">{$t('journal.monthly_play_count')}</span>
          <strong class="kpi-val">{report.totalPlays}</strong>
        </div>
        {#if report.topArtists.length > 0}
          <div class="kpi kpi-artists">
            <span class="kpi-label">{$t('journal.monthly_top_artists')}</span>
            <strong class="kpi-val artists-text">
              {report.topArtists
                .slice(0, 3)
                .map((a) => a.singer)
                .join(' · ')}
            </strong>
          </div>
        {/if}
      </div>

      <ol class="top-tracks">
        {#each report.topTracks as item, idx (`${item.name}-${item.singer}`)}
          {@const playableIdx = item.musicInfo ? playableTracks.findIndex((m) => m.id === item.musicInfo?.id) : -1}
          <li class="track-row">
            <button
              type="button"
              class="track-btn"
              disabled={playableIdx < 0 || playing}
              onclick={() => playableIdx >= 0 && void playTopList(playableIdx)}
            >
              <span class="rank">{String(idx + 1).padStart(2, '0')}</span>
              <div class="track-meta">
                <span class="track-name">{item.name}</span>
                <span class="track-singer">{item.singer}</span>
              </div>
              <span class="track-count">{$t('journal.monthly_times', { count: item.count })}</span>
            </button>
          </li>
        {/each}
      </ol>
    {:else}
      <p class="empty-note">{$t('journal.monthly_empty')}</p>
    {/if}
  </section>
{/if}

<style lang="less">
  .monthly-column {
    display: flex;
    flex-flow: column nowrap;
    gap: 14px;
    padding: 18px 20px;
    background-color: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-lg);
  }

  .section-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--journal-line);
  }

  .title-group {
    display: flex;
    flex-flow: column nowrap;
    gap: 2px;
  }

  .kicker {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.08em;
    color: var(--journal-accent);
  }

  h2 {
    margin: 0;
    font-family: var(--journal-serif);
    font-size: 20px;
    font-weight: 700;
    color: var(--journal-ink);
  }

  .play-all-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    font-size: 12.5px;
    font-weight: 600;
    color: var(--journal-paper);
    background-color: var(--journal-accent);
    border: 1px solid var(--journal-accent);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;

    :global(svg) {
      width: 12px;
      height: 12px;
    }

    &:hover:not(:disabled) {
      opacity: 0.92;
    }

    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
  }

  .kpi-strip {
    display: flex;
    flex-flow: row wrap;
    gap: 12px 24px;
    padding: 8px 12px;
    background-color: var(--journal-paper);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
  }

  .kpi {
    display: flex;
    flex-flow: column nowrap;
    gap: 2px;
  }

  .kpi-artists {
    flex: 1 1 180px;
    min-width: 0;
  }

  .kpi-label {
    font-size: 11px;
    color: var(--journal-muted);
  }

  .kpi-val {
    font-size: 15px;
    font-weight: 700;
    color: var(--journal-ink);
    font-variant-numeric: tabular-nums;
  }

  .artists-text {
    font-family: var(--journal-serif);
    font-size: 14px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .top-tracks {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px 16px;
  }

  .track-row {
    min-width: 0;
  }

  .track-btn {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    text-align: left;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;

    &:hover:not(:disabled) {
      background-color: var(--journal-paper);
      border-color: var(--journal-line);
    }

    &:disabled {
      cursor: default;
      opacity: 0.75;
    }
  }

  .rank {
    flex: none;
    font-family: var(--journal-serif);
    font-size: 13px;
    font-weight: 700;
    color: var(--journal-accent);
    font-variant-numeric: tabular-nums;
  }

  .track-meta {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-flow: column nowrap;
  }

  .track-name {
    font-size: 13px;
    font-weight: 600;
    color: var(--journal-ink);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .track-singer {
    font-size: 11.5px;
    color: var(--journal-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .track-count {
    flex: none;
    font-size: 11.5px;
    color: var(--journal-muted);
    font-variant-numeric: tabular-nums;
  }

  .empty-note {
    margin: 2px 0;
    font-size: 13px;
    color: var(--journal-muted);
    font-family: var(--journal-serif);
  }

  @media (max-width: 760px) {
    .top-tracks {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
