<script lang="ts">
  import { verticalScrollbar } from '@/shared/compositions/verticalScrollbar.svelte'
  import ListItem from './ListItem.svelte'
  import FeaturedChart from './FeaturedChart.svelte'
  import Loading from '@/components/base/Loading.svelte'
  import Empty from '@/components/material/Empty.svelte'
  import { query } from '@/plugins/routes'
  import { t } from '@/plugins/i18n'
  import { catalogScroll } from '../../catalog'
  import type { SourceType } from '../../shared.svelte'
  import { tick } from 'svelte'
  import { useSettingValue } from '@/modules/setting/reactive.svelte'
  import { previewChart } from '@/modules/resource/topSongs/detail/actions'
  import { claimListPreviews } from '@/modules/player/preparation'

  let scroller = $state<HTMLDivElement>()

  let {
    list,
    listInfo,
    source,
    sId,
    onreload,
  }: {
    list: Koda.Resource.TopSongsItem[]
    listInfo: {
      loading: boolean
      error: boolean
    }
    source: SourceType
    sId: string
    onreload?: () => void
  } = $props()

  const featured = $derived(list.slice(0, 4))
  const remaining = $derived(list.slice(4))
  const prefetch = useSettingValue('player.audioPrefetch')

  $effect(() => {
    if (!prefetch.val || listInfo.loading || listInfo.error || !remaining.length) return
    const extId = source.extensionId
    const sourceId = source.id
    return claimListPreviews('playlist:chart-list', remaining, (item) => previewChart(extId, sourceId, item.id))
  })

  $effect(() => {
    if (scroller && list.length && !listInfo.loading) {
      const targetTop = catalogScroll.read($query)
      void tick().then(() => {
        if (scroller) scroller.scrollTop = targetTop
      })
    }
  })
</script>

<div class="songlist-list">
  <div class="list-container">
    <div
      bind:this={scroller}
      class="charts-scroll"
      onclickcapture={() => scroller && catalogScroll.save($query, scroller.scrollTop)}
      {@attach verticalScrollbar({ offset: '4px' })}
    >
      {#if featured.length}
        <section class="chart-section" aria-label={$t('journal.featured_charts')}>
          <h2 class="section-heading">{$t('journal.featured_charts')}</h2>
          <div class="featured-grid">
            {#each featured as item (`${source.sId}:${item.id}`)}
              <FeaturedChart {item} {source} />
            {/each}
          </div>
        </section>
      {/if}

      {#if remaining.length}
        <section class="chart-section" aria-label={$t('journal.more_charts')}>
          <h2 class="section-heading">{$t('journal.more_charts')}</h2>
          <ul class="compact-grid">
            {#each remaining as item (`${source.sId}:${item.id}`)}
              <ListItem {item} {sId} {source} />
            {/each}
          </ul>
        </section>
      {/if}
    </div>
  </div>
  {#if !list.length && !listInfo.loading && !listInfo.error}
    <Empty />
  {/if}
  <Loading loading={listInfo.loading} error={listInfo.error} {onreload} />
</div>

<style lang="less">
  .songlist-list {
    position: relative;
    display: flex;
    flex: auto;
    flex-flow: column nowrap;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .list-container {
    position: relative;
    display: flex;
    flex: auto;
    min-height: 0;
  }

  .charts-scroll {
    flex: 1;
    min-width: 0;
    min-height: 0;
    padding: 16px clamp(14px, 2.5vw, 28px) 28px;
  }

  .chart-section + .chart-section {
    margin-top: 26px;
  }

  .section-heading {
    margin: 0 0 12px;
    padding-bottom: 6px;
    font-family: var(--journal-serif);
    font-size: 16px;
    font-weight: 700;
    color: var(--journal-ink);
    border-bottom: 1px solid var(--journal-line);
  }

  .featured-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(320px, 100%), 1fr));
    gap: 16px;
  }

  .compact-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(136px, 44%), 1fr));
    gap: 18px 14px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
</style>
