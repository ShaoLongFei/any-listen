<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { extT } from '@/modules/extension/i18n'
  import { LIST_IDS } from '@koda/common/constants'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { link } from '@/plugins/routes'
  import { setLastHistory } from '@/modules/resource/actions'
  import Image from '@/components/base/Image.svelte'
  import { getSourceId, useResourceList } from '../Online/shared.svelte'
  import { getData as getCharts, resetTopSongs } from '@/modules/resource/topSongs/list/actions'
  import { getData as getLists, resetListInfo } from '@/modules/resource/songlist/list/actions'
  import { getData as getSorts } from '@/modules/resource/songlist/sorts/actions'
  import { buildSonglistDetailUrl } from '../Online/Songlist/shared.svelte'
  import { buildTopSongsDetailUrl } from '../Online/TopSongs/shared.svelte'
  import { previewSonglist } from '@/modules/resource/songlist/detail/actions'
  import { previewChart } from '@/modules/resource/topSongs/detail/actions'
  import { claimListPreviews, claimTopTracks } from '@/modules/player/preparation'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { playOnlineList } from '@/modules/player/store/actions'
  import { showNotify } from '@/components/apis/notify'
  import MonthlyColumn from './MonthlyColumn.svelte'
  import RoamRadio from './RoamRadio.svelte'

  const services = useResourceList('songlist')
  const rankings = useResourceList('topSongs')
  const provider = $derived(services.val.songlist?.[0] || undefined)
  const chartProvider = $derived(rankings.val.topSongs?.[0] || undefined)
  const providerLabel = $derived(provider ? $extT(provider.extensionId, provider.name) : '')
  const chartProviderLabel = $derived(chartProvider ? $extT(chartProvider.extensionId, chartProvider.name) : '')

  $effect(() => {
    setLastHistory('/', {})
  })

  let revision = $state(0)
  let playing = $state(false)
  const prefetch = useSettingValue('player.audioPrefetch')

  const loadLists = async (source: Koda.Extension.ResourceItem, refresh: number) => {
    if (refresh) resetListInfo(source.extensionId, source.id)
    const sorts = await getSorts(source.extensionId, source.id)
    return (await getLists(source.extensionId, source.id, '', sorts[0]?.id || '', 1, 12).promise).list
  }

  const lists = $derived(provider ? loadLists(provider, revision) : undefined)
  const charts = $derived.by(() => {
    if (!chartProvider) return undefined
    if (revision) resetTopSongs(chartProvider.extensionId, chartProvider.id)
    return getCharts(chartProvider.extensionId, chartProvider.id)
  })

  $effect(() => {
    if (!prefetch.val || (!lists && !charts)) return
    let active = true
    const cleanups: Array<() => void> = []

    if (lists && provider) {
      const extId = provider.extensionId
      const sourceId = provider.id
      void lists
        .then(async (items) => {
          if (!active) return
          const hero = items[0]
          if (hero) {
            const heroTracks = await previewSonglist(extId, sourceId, hero.id, 30).catch(() => [])
            if (!active) return
            const relHero = claimTopTracks('playlist:discover-hero', heroTracks, 3)
            if (relHero) cleanups.push(relHero)
          }
          const relShelf = claimListPreviews(
            'playlist:discover-shelf',
            items.slice(1, 7),
            (item) => previewSonglist(extId, sourceId, item.id, 1),
            { concurrency: 3 }
          )
          if (relShelf) cleanups.push(relShelf)
        })
        .catch(() => {})
    }

    if (charts && chartProvider) {
      const extId = chartProvider.extensionId
      const sourceId = chartProvider.id
      void charts
        .then((rows) => {
          if (!active) return
          const relCharts = claimListPreviews(
            'playlist:discover-charts',
            rows.slice(0, 5),
            (row) => previewChart(extId, sourceId, row.id),
            { concurrency: 3 }
          )
          if (relCharts) cleanups.push(relCharts)
        })
        .catch(() => {})
    }

    return () => {
      active = false
      for (const fn of cleanups) fn()
    }
  })

  const listUrl = (id: string) => buildSonglistDetailUrl({ id, sid: getSourceId(provider!) }).url

  const play = async (id: string) => {
    if (!provider || playing) return
    const meta = { extensionId: provider.extensionId, source: provider.id }
    playing = true
    try {
      const list = await previewSonglist(meta.extensionId, meta.source, id, 10000)
      if (!list.length) throw Error()
      await playOnlineList(id, list, 0, 'songlist', meta, true)
    } catch {
      showNotify($t('list_error'))
    } finally {
      playing = false
    }
  }
  const now = new Date()
  const hour = now.getHours()
  const mastheadKey =
    hour >= 5 && hour < 12
      ? 'journal.masthead_morning'
      : hour >= 12 && hour < 18
        ? 'journal.masthead_afternoon'
        : hour >= 18 && hour < 22
          ? 'journal.masthead_evening'
          : 'journal.masthead_night'
  const mastheadDate = `${now.getFullYear()} · ${String(now.getMonth() + 1).padStart(2, '0')} · ${String(now.getDate()).padStart(2, '0')}`
</script>

{#snippet notice(text: string, retry = false)}
  <div class="notice" role="status">
    <span>{text}</span>
    {#if retry}
      <button type="button" class="retry-btn" onclick={() => revision++}>{$t('list_reload')} ↻</button>
    {/if}
  </div>
{/snippet}

<main class="view-container discover scroll">
  <div class="page">
    <header class="masthead" aria-label={$t('journal.title')}>
      <span class="masthead-note">{$t(mastheadKey)}</span>
      <span class="masthead-date">{mastheadDate}</span>
    </header>
    <section class="feature">
      {#if lists}
        {#await lists}
          {@render notice($t('list_loading'))}
        {:then items}
          {#if items[0]}
            {@const item = items[0]}
            <div class="hero">
              <div class="hero-copy">
                <small class="kicker">
                  <span>{$t('journal.title')}</span>
                  {#if providerLabel}
                    <span class="sep" aria-hidden="true">·</span>
                    <span class="provider-name">{providerLabel}</span>
                  {/if}
                </small>
                <h1 title={item.name}>{item.name}</h1>
                <div class="hero-meta">
                  {#if item.author}
                    <span>{item.author}</span>
                  {/if}
                  {#if item.total != null}
                    <span class="meta-num"><SvgIcon name="music" />{item.total}</span>
                  {/if}
                  {#if item.play_count != null}
                    <span class="meta-num"><SvgIcon name="headphones" />{item.play_count}</span>
                  {/if}
                </div>
                <div class="actions">
                  <button type="button" class="primary" disabled={playing} onclick={() => play(item.id)}>
                    {playing ? $t('loading') : $t('play_all')}
                  </button>
                  <a class="secondary-link" href={listUrl(item.id)} {@attach link()}>
                    {$t('online.songlist.open_list')} ↗
                  </a>
                </div>
              </div>
              <a class="jacket" href={listUrl(item.id)} {@attach link()}>
                <Image src={item.img} alt={item.name} loading="eager" />
              </a>
            </div>
          {:else}
            {@render notice($t('no_item'), true)}
          {/if}
        {:catch}
          {@render notice($t('list_error'), true)}
        {/await}
      {:else}
        <div class="offline-fallback">
          <small class="kicker">{$t('journal.title')}</small>
          <h1>{$t('journal.discover')}</h1>
          {@render notice($t('journal.no_provider'))}
          <div class="actions">
            <a class="primary" href={'/library?id=' + LIST_IDS.LOVE} {@attach link()}>{$t('list_name__love')}</a>
          </div>
        </div>
      {/if}
    </section>

    <RoamRadio />

    <div class="sections">
        <section>
          <div class="heading">
            <div class="heading-title">
              <h2>{$t('journal.selections')}</h2>
              {#if providerLabel}
                <span class="heading-source">{providerLabel}</span>
              {/if}
            </div>
            <a href="/online?t=songlist" {@attach link()}>{$t('online__type_songlist')} ↗</a>
          </div>
          {#if lists}
            {#await lists}
              {@render notice($t('list_loading'))}
            {:then items}
              <div class="shelf">
                {#each items.slice(1, 7) as item (item.id)}
                  <div class="shelf-card-wrap">
                    <a class="shelf-card" href={listUrl(item.id)} {@attach link()}>
                      <span class="cover"><Image src={item.img} alt={item.name} /></span>
                      <strong>{item.name}</strong>
                      <div class="card-meta">
                        {#if item.author}
                          <span class="card-author">{item.author}</span>
                        {/if}
                        {#if item.total != null}
                          <span class="meta-num">{item.total}</span>
                        {:else if item.play_count != null}
                          <span class="meta-num">{item.play_count}</span>
                        {/if}
                      </div>
                    </a>
                    <button
                      type="button"
                      class="shelf-play-btn"
                      disabled={playing}
                      aria-label={`${$t('play_all')} ${item.name}`}
                      title={$t('play_all')}
                      onclick={() => void play(item.id)}
                    >
                      <SvgIcon name="play" />
                    </button>
                  </div>
                {:else}
                  {@render notice($t('no_item'))}
                {/each}
              </div>
            {:catch}
              {@render notice($t('list_error'), true)}
            {/await}
          {:else}
            {@render notice($t('journal.no_provider'))}
          {/if}
        </section>

        <section>
          <div class="heading">
            <div class="heading-title">
              <h2>{$t('online__type_topSongs')}</h2>
              {#if chartProviderLabel}
                <span class="heading-source">{chartProviderLabel}</span>
              {/if}
            </div>
            <a href="/online?t=topSongs" {@attach link()}>{$t('online__type_topSongs')} ↗</a>
          </div>
          {#if charts && chartProvider}
            {#await charts}
              {@render notice($t('list_loading'))}
            {:then rows}
              <div class="chart-list">
                {#each rows.slice(0, 5) as row, i (row.id)}
                  <a
                    class="chart"
                    href={buildTopSongsDetailUrl({ id: row.id, sid: getSourceId(chartProvider) }).url}
                    {@attach link()}
                  >
                    <small class="rank">{String(i + 1).padStart(2, '0')}</small>
                    <span class="thumb"><Image src={row.pic} alt={row.name} /></span>
                    <strong>{row.name}</strong>
                  </a>
                {:else}
                  {@render notice($t('no_item'), true)}
                {/each}
              </div>
            {:catch}
              {@render notice($t('list_error'), true)}
            {/await}
          {:else}
            {@render notice($t('journal.no_provider'))}
          {/if}
        </section>
      </div>
      <div class="monthly-wrap">
        <MonthlyColumn />
      </div>
  </div>
</main>

<style lang="less">
  .discover {
    overflow: auto;
    overscroll-behavior: contain;
    background: transparent;
    color: var(--journal-ink);
  }

  .page {
    max-width: 1440px;
    margin: auto;
    padding: 18px clamp(18px, 3vw, 48px) 36px;
  }

  .monthly-wrap {
    margin-top: 28px;
  }

  h1,
  h2 {
    margin: 0;
    font-family: var(--journal-serif);
    line-height: 1.2;
  }

  h1 {
    font-size: clamp(24px, 3vw, 44px);
    font-weight: 700;
    letter-spacing: -0.02em;
    margin: 6px 0 8px;
    text-wrap: balance;
    word-break: keep-all;
    overflow-wrap: break-word;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  h2 {
    font-size: 20px;
    font-weight: 700;
  }

  a {
    color: inherit;
    text-decoration: none;
  }

  .masthead {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 10px;
    margin-bottom: 18px;
    border-bottom: 1px solid var(--journal-line);
  }

  .masthead-note {
    font-family: var(--journal-serif);
    font-size: 13.5px;
    letter-spacing: 0.03em;
    color: var(--journal-muted);
  }

  .masthead-date {
    flex-shrink: 0;
    font-family: var(--journal-sans);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    letter-spacing: 0.08em;
    color: var(--journal-subtle);
  }

  .feature {
    padding-bottom: 20px;
    margin-bottom: 20px;
    border-bottom: 1px solid var(--journal-line);
  }

  .hero {
    display: grid;
    grid-template-columns: minmax(0, 1.35fr) minmax(180px, 0.85fr);
    align-items: center;
    gap: clamp(16px, 3vw, 36px);
  }

  .hero-copy {
    min-width: 0;
  }

  .kicker {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    font-weight: 650;
    letter-spacing: 0.04em;
    color: var(--journal-accent);
  }

  .sep {
    opacity: 0.5;
  }

  .hero-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
    margin-top: 6px;
    font-size: 13px;
    color: var(--journal-muted);
  }

  .meta-num {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-variant-numeric: tabular-nums;
    :global(svg) {
      width: 12px;
      height: 12px;
    }
  }

  .jacket {
    display: block;
    width: 100%;
    max-width: 340px;
    justify-self: end;
    height: clamp(150px, 18vw, 224px);
    padding: 0;
    background: var(--journal-surface);
    border: 6px solid var(--journal-surface);
    outline: 1px solid var(--journal-line);
    box-shadow: var(--journal-shadow-sm);
    overflow: hidden;
    cursor: pointer;
  }

  .jacket :global(.pic),
  .cover :global(.pic) {
    border-radius: 0;
    border: none;
  }

  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    margin-top: 14px;
    font-size: 13.5px;
  }

  .primary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 36px;
    padding: 7px 18px;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--journal-accent-ink);
    background: var(--journal-accent-gradient);
    border: 1px solid transparent;
    border-radius: var(--journal-radius-sm);
    box-shadow: var(--journal-accent-glow);
    cursor: pointer;
    transition:
      transform 0.16s cubic-bezier(0.22, 1, 0.36, 1),
      box-shadow 0.16s ease,
      filter 0.16s ease;

    &:hover:not(:disabled) {
      background: var(--journal-accent-gradient-hover);
      color: var(--journal-accent-ink);
      transform: translateY(-1px);
    }

    &:active:not(:disabled) {
      transform: scale(0.98);
    }

    &:disabled {
      opacity: 0.5;
      cursor: not-allowed;
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .secondary-link {
    display: inline-flex;
    align-items: center;
    min-height: 36px;
    padding: 0 6px;
    color: var(--journal-ink);
    font-weight: 500;
    border-radius: var(--journal-radius-sm);

    &:hover {
      color: var(--journal-accent);
      text-decoration: underline;
      text-underline-offset: 3px;
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
    }
  }

  .sections {
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(0, 1fr);
    gap: 28px;
    align-items: start;
  }

  .heading {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    padding-bottom: 8px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--journal-line);

    a {
      flex: none;
      font-size: 12.5px;
      color: var(--journal-muted);
      &:hover {
        color: var(--journal-accent);
      }
    }
  }

  .heading-title {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-width: 0;
  }

  .heading-source {
    font-size: 12px;
    color: var(--journal-muted);
    .mixin-ellipsis-1();
  }

  .shelf {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
  }

  .shelf-card-wrap {
    position: relative;
    min-width: 0;

    &:hover .shelf-play-btn,
    &:focus-within .shelf-play-btn {
      opacity: 1;
      transform: translateY(0);
    }
  }

  .shelf-play-btn {
    position: absolute;
    right: 8px;
    top: 8px;
    z-index: 2;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--journal-line-strong);
    border-radius: 50%;
    background: var(--journal-paper);
    color: var(--journal-ink);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.14);
    cursor: pointer;
    opacity: 0;
    transform: translateY(2px);
    transition: opacity 0.16s ease, transform 0.16s ease, background-color 0.16s ease, color 0.16s ease;

    &:hover:not(:disabled) {
      background: var(--journal-accent);
      border-color: var(--journal-accent);
      color: var(--journal-accent-ink);
    }

    &:disabled {
      opacity: 0.6;
      cursor: wait;
    }

    :global(svg) {
      width: 13px;
      height: 13px;
      margin-left: 1px;
    }
  }

  .shelf-card {
    display: flex;
    flex-direction: column;
    min-width: 0;

    &:hover strong {
      color: var(--journal-accent);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: 2px;
      border-radius: var(--journal-radius-sm);
    }

    strong {
      font-size: 13.5px;
      font-weight: 600;
      line-height: 1.38;
      color: var(--journal-ink);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      transition: color 0.16s ease;
    }
  }

  .cover {
    display: block;
    aspect-ratio: 1;
    overflow: hidden;
    margin-bottom: 7px;
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    box-shadow: var(--journal-shadow-sm);
    transition:
      transform 0.2s cubic-bezier(0.22, 1, 0.36, 1),
      border-color 0.16s ease,
      box-shadow 0.2s ease;
  }

  .shelf-card:hover .cover {
    transform: translateY(-2px);
    border-color: var(--journal-line-strong);
    box-shadow: var(--journal-shadow-md);
  }

  .card-meta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 3px;
    font-size: 12px;
    color: var(--journal-muted);

    > span:last-child {
      flex: none;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }
  }

  .card-author {
    flex: 1 1 auto;
    min-width: 0;
    .mixin-ellipsis-1();
  }

  .chart-list {
    display: flex;
    flex-direction: column;
  }

  .chart {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 9px 4px;
    border-bottom: 1px solid var(--journal-line);
    transition: background-color 0.14s ease, color 0.14s ease;

    &:hover {
      background: var(--journal-wash-soft);
      color: var(--journal-accent);
    }

    &:focus-visible {
      outline: 2px solid var(--journal-focus);
      outline-offset: -2px;
    }

    strong {
      flex: 1;
      min-width: 0;
      font-size: 13.5px;
      font-weight: 600;
      .mixin-ellipsis-1();
    }
  }

  .rank {
    flex: none;
    width: 22px;
    font-size: 12.5px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--journal-accent);
  }

  .thumb {
    display: block;
    flex: none;
    width: 40px;
    height: 40px;
    border-radius: var(--journal-radius-sm);
    overflow: hidden;
  }

  .notice {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 16px 0;
    font-size: 13.5px;
    color: var(--journal-muted);
  }

  .retry-btn {
    padding: 4px 10px;
    font-size: 12.5px;
    color: var(--journal-accent);
    background: var(--journal-surface);
    border: 1px solid var(--journal-line);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;

    &:hover {
      background: var(--journal-wash-soft);
    }
  }

  @media (max-width: 768px) {
    .page {
      padding: 14px 16px 28px;
    }
    .hero {
      grid-template-columns: minmax(0, 1fr) 36%;
      gap: 12px;
    }
    .jacket {
      height: 128px;
      border-width: 4px;
    }
    h1 {
      font-size: 24px;
    }
    .sections {
      grid-template-columns: 1fr;
      gap: 22px;
    }
    .shelf {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 12px;
    }
  }

  @media (max-width: 480px) {
    .page {
      padding: 12px 12px 24px;
    }
    .hero {
      grid-template-columns: 1fr;
      gap: 14px;
    }
    .jacket {
      max-width: 100%;
      justify-self: stretch;
      height: 168px;
    }
    .actions {
      gap: 10px;
    }
  }
</style>
