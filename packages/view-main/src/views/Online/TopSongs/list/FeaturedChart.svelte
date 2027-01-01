<script lang="ts">
  import { onMount } from 'svelte'
  import { link } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import Image from '@/components/base/Image.svelte'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import type { SourceType } from '../../shared.svelte'
  import { buildTopSongsDetailUrl } from '../shared.svelte'
  import { previewChart } from '@/modules/resource/topSongs/detail/actions'
  import { playOnlineList } from '@/modules/player/store/actions'
  import { showNotify } from '@/components/apis/notify'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { claimTopTracks } from '@/modules/player/preparation'

  let {
    item,
    source,
  }: {
    item: Koda.Resource.TopSongsItem
    source: SourceType
  } = $props()

  let cardEl = $state<HTMLElement | null>(null)
  let fullTracks = $state.raw<Koda.Music.MusicInfoOnline[]>([])
  const tracks = $derived(fullTracks.slice(0, 3))
  let status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle')
  let triggered = false

  const prefetch = useSettingValue('player.audioPrefetch')
  const detailUrl = $derived(buildTopSongsDetailUrl({ id: item.id, sid: source.sId }).url)

  $effect(() => {
    if (!prefetch.val || !tracks.length) return
    return claimTopTracks(`playlist:chart-featured:${encodeURIComponent(item.id)}`, tracks, 3)
  })

  const loadPreview = () => {
    if (triggered) return
    triggered = true
    status = 'loading'
    const extId = source.extensionId
    const sourceId = source.id
    const chartId = item.id
    void previewChart(extId, sourceId, chartId, 1000)
      .then((list) => {
        if (source.extensionId !== extId || source.id !== sourceId || item.id !== chartId) return
        fullTracks = list
        status = 'ready'
      })
      .catch(() => {
        if (source.extensionId !== extId || source.id !== sourceId || item.id !== chartId) return
        fullTracks = []
        status = 'error'
      })
  }

  const handlePlayTrack = async (index: number) => {
    if (!fullTracks.length) return
    try {
      await playOnlineList(
        item.id,
        fullTracks,
        index,
        'topSongs',
        { extensionId: source.extensionId, source: source.id, date: '' },
        true
      )
    } catch {
      showNotify($t('list_error'))
    }
  }

  onMount(() => {
    if (!cardEl) return
    if (typeof IntersectionObserver === 'undefined') {
      loadPreview()
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer.disconnect()
          loadPreview()
        }
      },
      { rootMargin: '80px' }
    )
    observer.observe(cardEl)
    return () => observer.disconnect()
  })
</script>

<article bind:this={cardEl} class="featured-card" data-chart-id={item.id}>
  <div class="card-head">
    <a class="cover" href={detailUrl} {@attach link()} aria-label={item.name}>
      <Image src={item.pic} fallbackSrcs={tracks.map((tr) => tr.meta.picUrl)} alt={item.name} />
    </a>
    <div class="head-meta">
      <a class="chart-title" href={detailUrl} {@attach link()} title={item.name}>
        <h3>{item.name}</h3>
      </a>
      <a class="open-link" href={detailUrl} {@attach link()}>
        {$t('journal.open_chart')} ↗
      </a>
    </div>
  </div>

  <div class="preview-body">
    {#if status === 'loading' || status === 'idle'}
      <ul class="skeleton-list" aria-hidden="true">
        <li class="skeleton-row"></li>
        <li class="skeleton-row"></li>
        <li class="skeleton-row"></li>
      </ul>
    {:else if status === 'ready' && tracks.length}
      <ol class="track-list">
        {#each tracks as track, idx (track.id)}
          <li>
            <button
              type="button"
              class="preview-track"
              aria-label={`${track.name} - ${track.singer}`}
              onclick={() => {
                void handlePlayTrack(idx)
              }}
            >
              <span class="rank">{String(idx + 1).padStart(2, '0')}</span>
              <span class="track-name">{track.name}</span>
              {#if track.singer}
                <span class="track-artist">{track.singer}</span>
              {/if}
              <span class="play-hint" aria-hidden="true"><SvgIcon name="play" /></span>
            </button>
          </li>
        {/each}
      </ol>
    {:else}
      <a class="fallback-link" href={detailUrl} {@attach link()}>
        {$t('journal.preview_unavailable')} ↗
      </a>
    {/if}
  </div>
</article>

<style lang="less">
  .featured-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    padding: 14px;
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-md);
    transition: border-color 0.16s ease;

    &:hover {
      border-color: var(--journal-line-strong);
    }
  }

  .card-head {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .cover {
    flex: none;
    width: 64px;
    height: 64px;
    overflow: hidden;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);

    :global(.pic) {
      border: none;
      border-radius: 0;
    }
  }

  .head-meta {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .chart-title {
    color: var(--journal-ink);
    text-decoration: none;

    h3 {
      margin: 0;
      font-family: var(--journal-serif);
      font-size: 17px;
      font-weight: 700;
      line-height: 1.25;
      .mixin-ellipsis-1();
    }

    &:hover {
      color: var(--journal-accent);
    }
  }

  .open-link {
    align-self: flex-start;
    font-size: 12px;
    color: var(--journal-muted);
    text-decoration: none;

    &:hover {
      color: var(--journal-accent);
      text-decoration: underline;
    }
  }

  .preview-body {
    border-top: 1px solid color-mix(in srgb, var(--journal-line) 70%, transparent);
    padding-top: 8px;
  }

  .track-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .preview-track {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 30px;
    padding: 4px 6px;
    font-size: 13px;
    color: var(--journal-ink);
    text-align: left;
    background: transparent;
    border: none;
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease;

    &:hover {
      background: var(--journal-wash-soft);
      color: var(--journal-accent);

      .play-hint {
        opacity: 1;
      }
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -1px;
    }
  }

  .rank {
    flex: none;
    width: 20px;
    font-size: 11.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--journal-accent);
  }

  .track-name {
    flex: 1 1 auto;
    min-width: 0;
    font-weight: 500;
    .mixin-ellipsis-1();
  }

  .track-artist {
    flex: 0 1 38%;
    min-width: 0;
    font-size: 12px;
    color: var(--journal-muted);
    text-align: right;
    .mixin-ellipsis-1();
  }

  .play-hint {
    flex: none;
    display: inline-flex;
    color: var(--journal-accent);
    opacity: 0;
    transition: opacity 0.14s ease;

    :global(svg) {
      width: 12px;
      height: 12px;
    }
  }

  .skeleton-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: 4px 0;
    padding: 0;
    list-style: none;
  }

  .skeleton-row {
    height: 22px;
    border-radius: var(--journal-radius-xs);
    background: var(--journal-wash-soft);
  }

  .fallback-link {
    display: inline-block;
    padding: 8px 4px;
    font-size: 12.5px;
    color: var(--journal-muted);
    text-decoration: none;

    &:hover {
      color: var(--journal-accent);
      text-decoration: underline;
    }
  }
</style>
