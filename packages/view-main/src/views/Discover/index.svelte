<script lang="ts">
  import { t } from '@/plugins/i18n'
  import { extT } from '@/modules/extension/i18n'
  import { musicInfo } from '@/modules/player/reactive.svelte'
  import { setShowPlayDetail } from '@/modules/playDetail/store/commit'
  import { userListsAll } from '@/modules/musicLibrary/reactive.svelte'
  import { LIST_IDS } from '@any-listen/common/constants'
  import SvgIcon from '@/components/base/SvgIcon.svelte'
  import { link } from '@/plugins/routes'
  import Image from '@/components/base/Image.svelte'
  import { getSourceId, useResourceList } from '../Online/shared.svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { getData as getCharts, resetTopSongs } from '@/modules/resource/topSongs/list/actions'
  import { getData as getLists, resetListInfo } from '@/modules/resource/songlist/list/actions'
  import { getData as getSorts } from '@/modules/resource/songlist/sorts/actions'
  import { buildSonglistDetailUrl } from '../Online/Songlist/shared.svelte'
  import { buildTopSongsDetailUrl } from '../Online/TopSongs/shared.svelte'
  import { songlistDetail } from '@/shared/ipc/resource'
  import { playOnlineList } from '@/modules/player/store/actions'
  import { showNotify } from '@/components/apis/notify'

  const services = useResourceList('songlist')
  const rankings = useResourceList('topSongs')
  const enabled = useSettingValue('onlineResource.enable')
  const provider = $derived((enabled.val && services.val.songlist?.[0]) || undefined)
  const chartProvider = $derived((enabled.val && rankings.val.topSongs?.[0]) || undefined)
  const providerLabel = $derived(provider ? $extT(provider.extensionId, provider.name) : '')
  const chartProviderLabel = $derived(chartProvider ? $extT(chartProvider.extensionId, chartProvider.name) : '')

  let revision = $state(0)
  let playing = $state(false)

  const loadLists = async (source: AnyListen.Extension.ResourceItem, refresh: number) => {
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

  const listUrl = (id: string) => buildSonglistDetailUrl({ id, sid: getSourceId(provider!) }).url

  const play = async (id: string) => {
    if (!provider || playing) return
    const meta = { extensionId: provider.extensionId, source: provider.id }
    playing = true
    try {
      const { list } = await songlistDetail({ ...meta, id, page: 1, limit: 30 })
      if (!list.length) throw Error()
      await playOnlineList(id, list, 0, 'songlist', meta, true)
    } catch {
      showNotify($t('list_error'))
    } finally {
      playing = false
    }
  }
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
    <section class="feature">
      {#if !enabled.val}
        <div class="hero">
          <div class="hero-copy">
            <small class="kicker">{$t('journal.title')}</small>
            <h1>{$musicInfo.name || $t('library__collection')}</h1>
            <p class="subtitle">{$musicInfo.singer || $t('journal.offline')}</p>
            <div class="actions">
              <a class="primary" href={'/library?id=' + LIST_IDS.LOVE} {@attach link()}>{$t('list_name__love')}</a>
              <a class="secondary-link" href="/settings?type=app&id=onlineResource" {@attach link()}>{$t('setting')} ↗</a>
            </div>
          </div>
          {#if $musicInfo.id}
            <button
              type="button"
              class="jacket"
              aria-label={$t('settings.play_detail')}
              onclick={() => setShowPlayDetail(true)}
            >
              <Image src={$musicInfo.pic} alt={$musicInfo.name || ''} />
            </button>
          {:else}
            <div class="record-sleeve" aria-hidden="true"><div class="record"></div></div>
          {/if}
        </div>
      {:else if lists}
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
            <a class="primary" href="/extenstion" {@attach link()}>{$t('extenstion')}</a>
            <a class="secondary-link" href={'/library?id=' + LIST_IDS.LOVE} {@attach link()}>{$t('list_name__love')} ↗</a>
          </div>
        </div>
      {/if}
    </section>

    {#if !enabled.val}
      <section class="library-section">
        <div class="heading">
          <h2>{$t('my_list')}</h2>
        </div>
        <div class="library-grid">
          {#each $userListsAll.slice(0, 8) as row (row.id)}
            <a class="library-row" href={'/library?id=' + encodeURIComponent(row.id)} {@attach link()}>
              <SvgIcon
                name={row.id === LIST_IDS.LOVE
                  ? 'love'
                  : row.id === LIST_IDS.LAST_PLAYED
                    ? 'memories'
                    : 'playlist'}
              />
              <strong>{row.name}</strong>
              {#if 'songCount' in row.meta && row.meta.songCount != null}
                <span class="row-count">{row.meta.songCount}</span>
              {/if}
            </a>
          {/each}
        </div>
      </section>
    {:else}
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
                {:else}
                  {@render notice($t('no_item'))}
                {/each}
              </div>
            {:catch}
              {@render notice($t('list_error'), true)}
            {/await}
          {:else}
            <a class="secondary-link" href="/extenstion" {@attach link()}>{$t('extenstion')} ↗</a>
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
    {/if}
  </div>
</main>

<style lang="less">
  .discover {
    overflow: auto;
    overscroll-behavior: contain;
    background: var(--journal-paper);
    color: var(--journal-ink);
  }

  .page {
    max-width: 1440px;
    margin: auto;
    padding: 18px clamp(18px, 3vw, 48px) 36px;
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

  .subtitle {
    margin: 4px 0 0;
    font-size: 14px;
    line-height: 1.5;
    color: var(--journal-muted);
    max-width: 44ch;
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

  .jacket,
  .record-sleeve {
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

  .record-sleeve {
    display: grid;
    place-items: center;
    background: #d7b8ab;
    cursor: default;
  }

  .record {
    height: 82%;
    aspect-ratio: 1;
    border-radius: 50%;
    background:
      radial-gradient(circle, #e3cdb2 0 2%, var(--journal-accent) 2.5% 28%, #342f2d 29% 30%, transparent 31%),
      repeating-radial-gradient(circle, #383331 0 2px, #2c2826 3px 4px);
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
    padding: 7px 16px;
    font-size: 13.5px;
    font-weight: 500;
    color: var(--journal-accent-ink);
    background: var(--journal-accent);
    border: 1px solid var(--journal-accent);
    border-radius: var(--journal-radius-sm);
    cursor: pointer;
    transition: background-color 0.16s ease;

    &:hover:not(:disabled) {
      background: var(--journal-accent-hover);
      color: var(--journal-accent-ink);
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

  .chart,
  .library-row {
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

  .library-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0 20px;
  }

  .library-row :global(svg) {
    flex: none;
    width: 18px;
    height: 18px;
    color: var(--journal-accent);
  }

  .row-count {
    flex: none;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--journal-muted);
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

  @media (max-width: 760px) {
    .page {
      padding: 14px 16px 28px;
    }
    .hero {
      grid-template-columns: minmax(0, 1fr) 36%;
      gap: 12px;
    }
    .jacket,
    .record-sleeve {
      height: 128px;
      border-width: 4px;
    }
    .record {
      height: auto;
      width: 82%;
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
    .library-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 12px;
    }
  }
</style>
